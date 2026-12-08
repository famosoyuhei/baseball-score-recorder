// 回帰テスト: 打席は選手IDで保存され、選手の成績に加算されること。
// 選手名で保存された過去の打席も集計でき、記録時と再計算で同じ値になること。
// 実行: npm run test:player-stats
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const port = Number(process.env.BASEBALL_APP_PORT || 4191);
// playwright 同梱版のブラウザが無い環境では BASEBALL_CHROMIUM_PATH で指定できる
const executablePath = process.env.BASEBALL_CHROMIUM_PATH || undefined;
const serverScript = fileURLToPath(new URL('./serve-static.mjs', import.meta.url));

const cases = [];
const test = (name, run, options) => cases.push({ name, run, options });

test('画面で単打を記録すると、打者の打数と安打が増える', async (page) => {
    await single(page);
    const actual = await page.evaluate(async () => {
        const player = gameManager.currentGame.players.away[0];
        const [atBat] = await gameManager.getAllAtBats();
        return {
            linked: atBat.playerId === player.id,
            playerName: atBat.playerName,
            atBats: player.stats.atBats,
            hits: player.stats.hits,
            singles: player.stats.singles,
        };
    });
    assert.deepEqual(actual, { linked: true, playerName: '1', atBats: 1, hits: 1, singles: 1 });
});

test('画面で死球を記録すると、死球が増えて打数は増えない', async (page) => {
    await hitByPitch(page);
    const stats = await statsOf(page, 'away', 0);
    assert.deepEqual(pick(stats, ['atBats', 'hitByPitch']), { atBats: 0, hitByPitch: 1 });
});

test('結果ごとの成績が、記録時と再計算で一致する', async (page) => {
    // 1番から順に記録する
    for (const [result, runs] of [
        ['walk'], ['intentional_walk'], ['hit_by_pitch'], ['interference'], ['homerun', 3],
        ['strikeout_looking'], ['sacrifice_bunt'], ['sacrifice_fly', 1],
    ]) {
        await record(page, result, runs);
    }
    const live = await awayStats(page);
    assert.deepEqual(
        live.map((s) => [s.atBats, s.walks, s.hitByPitch, s.strikeouts, s.sacrifices, s.runs, s.rbis]),
        [
            [0, 1, 0, 0, 0, 0, 0],
            [0, 1, 0, 0, 0, 0, 0],
            [0, 0, 1, 0, 0, 0, 0],
            [0, 0, 0, 0, 0, 0, 0],
            [1, 0, 0, 0, 0, 1, 3], // 3ランでも打者の得点は1
            [1, 0, 0, 1, 0, 0, 0], // 見逃し三振も三振に数える
            [0, 0, 0, 0, 1, 0, 0],
            [0, 0, 0, 0, 1, 0, 1],
            [0, 0, 0, 0, 0, 0, 0],
        ],
    );
    await page.evaluate(() => gameManager.recalculateAllStats());
    assert.deepEqual(await awayStats(page), live);
});

test('打者カードの集計が選手成績と一致する', async (page) => {
    for (const result of ['single', 'interference', 'walk']) {
        await record(page, result);
        await page.evaluate(() => { gameManager.currentBattingOrder.away = 1; });
    }
    const actual = await page.evaluate(async () => {
        const batter = gameManager.getCurrentBatter();
        const totals = gameManager.getBatterTotals(await gameManager.getAllAtBats(), batter);
        const { stats } = gameManager.currentGame.players.away[0];
        const keys = ['atBats', 'hits', 'walks'];
        return { card: keys.map((k) => totals[k]), player: keys.map((k) => stats[k]) };
    });
    assert.deepEqual(actual, { card: [1, 1, 1], player: [1, 1, 1] });
});

test('打席の訂正後も、進行中のイニングの成績が残る', async (page) => {
    await record(page, 'single');
    await record(page, 'single');
    await page.evaluate(async () => {
        const [first] = await gameManager.getAllAtBats();
        await gameManager.correctAtBat(first.id, { result: 'groundout' });
    });
    const stats = await awayStats(page);
    assert.deepEqual(stats.slice(0, 2).map((s) => [s.atBats, s.hits]), [[1, 0], [1, 1]]);
});

test('打席を戻すと、その打席の成績だけが消える', async (page) => {
    await single(page);
    await single(page);
    await page.evaluate(() => app.undoLastAtBat());
    await page.waitForTimeout(500);
    const stats = await awayStats(page);
    assert.deepEqual(stats.slice(0, 2).map((s) => [s.atBats, s.hits]), [[1, 1], [0, 0]]);
});

test('球ごと記録: 最後の1球を戻して記録し直しても同じ打者に付く', async (page) => {
    await record(page, 'groundout');
    const actual = await page.evaluate(async () => {
        const batter = gameManager.getCurrentBatter();
        await gameManager.startAtBat(batter.id ?? batter.name, batter.battingOrder);
        await gameManager.recordPitch({ result: 'ball' });
        await gameManager.recordPitch({ result: 'hit' });
        await gameManager.recordAtBatResult('single');
        gameManager.advanceBattingOrder();
        await gameManager.undoCompletedAtBatLastPitch();
        await gameManager.recordAtBatResult('double');
        const player = gameManager.currentGame.players.away[1];
        const atBats = await gameManager.getAllAtBats();
        return {
            linked: atBats.slice(1).map((a) => a.playerId === player.id),
            currentBatter: gameManager.currentGame.currentBatter,
            stats: [player.stats.atBats, player.stats.singles, player.stats.doubles],
        };
    });
    assert.deepEqual(actual, { linked: [true], currentBatter: '2', stats: [1, 0, 1] });
}, { level: 'pitch' });

test('選手名で保存された過去の打席も、再開と保存試合の詳細で集計する', async (page) => {
    await record(page, 'single');
    await record(page, 'double');
    await record(page, 'walk');
    // 1番は名前を後から登録した形、2番は名前のまま、3番は打順番号の打席
    const gameId = await makeLegacy(page, ['1', 'すずき', '3'], { 0: 'いとう', 1: 'すずき', 2: 'たなか' });

    await page.reload();
    await page.waitForFunction(() => window.storage?.db || (typeof storage !== 'undefined' && storage.db));
    const detail = await battingRows(page, gameId);
    assert.deepEqual(detail.slice(0, 3), [['いとう', '1', '1'], ['すずき', '1', '1'], ['たなか', '0', '0']]);
    const stored = await page.evaluate(async (id) => (await storage.loadGame(id)).players.away[0].stats.hits, gameId);
    assert.equal(stored, 0, '詳細表示は保存データを書き換えない');

    const loaded = await page.evaluate(async (id) => {
        await gameManager.loadGame(id);
        const records = [];
        for (const inning of gameManager.currentGame.innings) {
            records.push(...(await storage.getAtBatsByInning(inning.id)).map((a) => a.playerId));
        }
        return {
            stats: gameManager.currentGame.players.away.slice(0, 3).map((p) => [p.stats.atBats, p.stats.hits, p.stats.walks]),
            records,
        };
    }, gameId);
    assert.deepEqual(loaded.stats, [[1, 1, 0], [1, 1, 0], [0, 0, 1]]);
    assert.deepEqual(loaded.records, ['1', 'すずき', '3'], '打席の記録は書き換えない');
});

test('代打は打順番号で保存された前の打者の打席を引き継がない', async (page) => {
    const actual = await page.evaluate(() => {
        const starter = { id: 1, name: '1', battingOrder: 1, isStarter: true, isActive: false };
        const pinch = { id: 'ph_1', name: 'たかはし', battingOrder: 1, position: '打', isActive: true };
        gameManager.currentGame.players.away[0] = starter;
        gameManager.currentGame.players.away.push(pinch);
        return {
            owner: gameManager.findAtBatPlayer(gameManager.currentGame.players.away, { playerId: '1', battingOrder: 1 }).id,
            current: gameManager.getCurrentBatter().id,
        };
    });
    assert.deepEqual(actual, { owner: 1, current: 'ph_1' });
});

test('選手交代の代打は別の選手になり、前の打者の成績を引き継がない', async (page) => {
    await record(page, 'single');
    const actual = await page.evaluate(async () => {
        gameManager.currentBattingOrder.away = 1;
        const modal = document.createElement('div');
        modal.innerHTML = '<input type="checkbox" id="usePinchHitter" checked><input id="pinchHitterName" value="たかはし">';
        await app.executeBattingSubstitution(modal, 'away');
        const batter = gameManager.getCurrentBatter();
        await gameManager.startAtBat(batter.id ?? batter.name, batter.battingOrder);
        await gameManager.recordAtBatResult('groundout');
        const game = gameManager.currentGame;
        await app.showGameDetail(game.id);
        const rows = [...document.querySelector('#gameDetailBody .batting-grid-table').querySelectorAll('tbody tr')]
            .slice(0, 3)
            .map((row) => [1, 2, 3, 8].map((cell) => row.children[cell].textContent.trim()));
        return {
            batter: batter.name,
            rows,
            pending: game.players.away.filter((p) => p.position === '打').map((p) => p.name),
        };
    });
    assert.equal(actual.batter, 'たかはし');
    assert.deepEqual(actual.rows.map((row) => row.slice(0, 3)), [['1', '1', '1'], ['たかはし', '1', '0'], ['2', '0', '0']]);
    assert.notEqual(actual.rows[0][3], actual.rows[1][3], '打席は打った選手の行にだけ出る');
    assert.deepEqual(actual.pending, ['たかはし']);
});

test('代打を守備固めと交代しても、代打の成績が残る', async (page) => {
    const actual = await page.evaluate(async () => {
        const modal = document.createElement('div');
        modal.innerHTML = '<input type="checkbox" id="usePinchHitter" checked><input id="pinchHitterName" value="たかはし">';
        await app.executeBattingSubstitution(modal, 'away');
        const pinch = gameManager.getCurrentBatter();
        await gameManager.startAtBat(pinch.id, pinch.battingOrder);
        await gameManager.recordAtBatResult('single');
        const player = gameManager.currentGame.players.away.find((p) => p.id === pinch.id);
        const screen = document.createElement('div');
        screen.innerHTML = `<input type="radio" name="choice_${pinch.id}" value="replace" checked>
            <input class="replacement-name" data-player-id="${pinch.id}" value="わたなべ">
            <select class="replacement-position" data-player-id="${pinch.id}"><option value="SS" selected></option></select>`;
        await app.processSubstituteDefensivePositions(screen, 'away', [player]);
        const game = gameManager.currentGame;
        gameManager.currentBattingOrder.away = 1;
        return {
            hits: game.players.away.find((p) => p.name === 'たかはし')?.stats.hits,
            current: gameManager.getCurrentBatter().name,
            names: (await gameManager.getAllAtBats()).map((a) => a.playerName),
        };
    });
    assert.deepEqual(actual, { hits: 1, current: 'わたなべ', names: ['たかはし'] });
});

test('試合を再開しても、他の試合の選手は混ざらない', async (page) => {
    await single(page);
    const firstId = await page.evaluate(() => gameManager.currentGame.id);
    await startGame(page);
    const actual = await page.evaluate(async (id) => {
        await gameManager.loadGame(id);
        const { players } = gameManager.currentGame;
        return {
            counts: [players.home.length, players.away.length],
            hits: players.away[0].stats.hits,
        };
    }, firstId);
    assert.deepEqual(actual, { counts: [9, 9], hits: 1 });
});

test('CSVの打席に選手IDと選手名が出る（過去の記録も）', async (page) => {
    await record(page, 'single');
    await record(page, 'double');
    await page.evaluate(async () => {
        const [, second] = await gameManager.getAllAtBats();
        await storage.saveData('atBats', { ...(await storage.getData('atBats', second.id)), playerId: '2' });
    });
    const actual = await page.evaluate(async () => {
        const game = gameManager.currentGame;
        const csv = app.buildSavedGameCsvText(await app.buildSavedGameExportBundle(game.id));
        const lines = csv.split('\r\n');
        const start = lines.indexOf('at_bats') + 1;
        const header = lines[start].replaceAll('"', '').split(',');
        return {
            rows: lines.slice(start + 1, start + 3).map((line) => {
                const cells = line.replaceAll('"', '').split(',');
                return [cells[header.indexOf('playerId')], cells[header.indexOf('playerName')]];
            }),
            ids: game.players.away.slice(0, 2).map((p) => String(p.id)),
        };
    });
    assert.deepEqual(actual.rows, [[actual.ids[0], '1'], [actual.ids[1], '2']]);
});

test('投手表の被安打は、投手自身の打撃安打ではなく打たれた安打', async (page) => {
    await record(page, 'single');
    await record(page, 'single');
    await record(page, 'groundout');
    await record(page, 'groundout');
    await record(page, 'groundout');
    // 裏: ホームの投手（1番）が安打
    await record(page, 'single');
    const actual = await page.evaluate(async () => {
        const game = gameManager.currentGame;
        await app.showGameDetail(game.id);
        const rows = [...document.querySelectorAll('#gameDetailBody .pitcher-table')]
            .map((table) => table.querySelector('tbody tr').children[2].textContent.trim());
        return {
            rows, // [アウェイ投手, ホーム投手]
            recorded: [game.players.away[0].stats.hitsAllowed, game.players.home[0].stats.hitsAllowed],
        };
    });
    assert.deepEqual(actual, { rows: ['1', '2'], recorded: [1, 2] });
}, { level: 'pitch' });

// ---- 実行 ----
const server = spawn(process.execPath, [serverScript, '--port', String(port)], {
    stdio: ['ignore', 'pipe', 'inherit'],
});
await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => { throw new Error(`static server failed on port ${port}`); }),
]);

let browser;
let failed = 0;
try {
    browser = await chromium.launch({ executablePath });
    for (const { name, run, options } of cases) {
        // 毎回まっさらなコンテキスト（利用者の試合データには触れない）
        const context = await browser.newContext({ locale: 'ja-JP', serviceWorkers: 'block' });
        try {
            const page = await context.newPage();
            page.setDefaultTimeout(5000);
            const pageErrors = [];
            page.on('pageerror', (error) => pageErrors.push(error.message));
            page.on('dialog', (dialog) => dialog.accept());
            await startGame(page, options);
            await run(page);
            assert.deepEqual(pageErrors, [], 'ページ内エラー');
            console.log(`PASS ${name}`);
        } catch (error) {
            failed += 1;
            const detail = error.actual === undefined
                ? error.message.split('\n')[0]
                : `actual ${JSON.stringify(error.actual)} expected ${JSON.stringify(error.expected)}`;
            console.log(`FAIL ${name}: ${detail}`);
        } finally {
            await context.close();
        }
    }
} finally {
    await browser?.close();
    server.kill();
}
console.log(`${cases.length - failed}/${cases.length} passed`);
process.exitCode = failed ? 1 : 0;

// ---- 操作 ----
async function startGame(page, { level = 'batter' } = {}) {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator('#startBtn').click();
    await page.locator('#homeTeam').fill('ホーム');
    await page.locator('#awayTeam').fill('アウェイ');
    await page.locator('#recordingLevel').selectOption(level);
    await page.locator('#playerDetailLevel').selectOption('basic');
    await page.locator('#recordingMode').selectOption('tv');
    await page.locator('#gameSetupForm button[type="submit"]').click();
    await page.locator('#completePlayerSetup').click();
    await page.waitForFunction(() => gameManager.currentGame?.players.away.length === 9);
    await page.waitForTimeout(300);
}

// 画面を通さずに1打席を記録する
async function record(page, result, runs = 0) {
    await page.evaluate(async ([result, runs]) => {
        const batter = gameManager.getCurrentBatter();
        const team = batter.team;
        await gameManager.startAtBat(batter.id ?? batter.name, batter.battingOrder);
        await gameManager.recordAtBatResult(result, '', runs, runs);
        gameManager.advanceBattingOrderForTeam(team);
    }, [result, runs]);
}

async function single(page) {
    await dismiss(page, '#resultButtons .back-btn');
    await page.locator('#resultButtons .category-btn[data-key="hit"]').click();
    await page.locator('#resultButtons [data-result="single"]').click();
    await page.locator('#hitDirectionSelect').selectOption({ index: 1 });
    await page.locator('#confirmHitDirection').click();
    await page.locator('#recordAtBat').click();
    await settle(page);
}

async function hitByPitch(page) {
    await dismiss(page, '#resultButtons .back-btn');
    await page.locator('#resultButtons .category-btn[data-key="hit_by_pitch"]').click();
    await page.locator('#recordAtBat').click();
    await settle(page);
}

// 打席完了前後に出る走者調整・追加プレー確認・ボールデッド案内を閉じる
async function settle(page) {
    await page.waitForTimeout(400);
    await dismiss(page, '.auto-apply');
    await dismiss(page, '#noAdditionalPlayBtn');
    await dismiss(page, '#resumePlayBtn');
}

async function dismiss(page, selector) {
    const button = page.locator(selector);
    if (await button.isVisible()) {
        await button.click();
        await page.waitForTimeout(300);
    }
}

// 修正前の保存形式（playerId が名前、選手成績は0）を作る
async function makeLegacy(page, playerIds, names) {
    return page.evaluate(async ([playerIds, names]) => {
        const atBats = await gameManager.getAllAtBats();
        for (const [index, { id }] of atBats.entries()) {
            await storage.saveData('atBats', { ...(await storage.getData('atBats', id)), playerId: playerIds[index] });
        }
        const game = gameManager.currentGame;
        game.players.away.forEach((player, index) => {
            if (names[index]) player.name = names[index];
            gameManager.resetBatterStats(player);
        });
        await gameManager.saveGame();
        return game.id;
    }, [playerIds, names]);
}

// ---- 検証 ----
function pick(object, keys) {
    return Object.fromEntries(keys.map((key) => [key, object[key]]));
}

async function statsOf(page, team, index) {
    return page.evaluate(([team, index]) => ({ ...gameManager.currentGame.players[team][index].stats }), [team, index]);
}

async function awayStats(page) {
    return page.evaluate(() => gameManager.currentGame.players.away.map((p) => ({
        atBats: p.stats.atBats, hits: p.stats.hits, homeruns: p.stats.homeruns,
        walks: p.stats.walks, hitByPitch: p.stats.hitByPitch, strikeouts: p.stats.strikeouts,
        sacrifices: p.stats.sacrifices, sacrificeBunts: p.stats.sacrificeBunts,
        sacrificeFlies: p.stats.sacrificeFlies, runs: p.stats.runs, rbis: p.stats.rbis,
    })));
}

// 保存試合の詳細のアウェイ打撃表: [選手名, 打数, 安打]
async function battingRows(page, gameId) {
    return page.evaluate(async (id) => {
        await app.showGameDetail(id);
        const table = document.querySelector('#gameDetailBody .batting-grid-table');
        return [...table.querySelectorAll('tbody tr:not(.totals-row)')]
            .map((row) => [1, 2, 3].map((cell) => row.children[cell].textContent.trim()));
    }, gameId);
}
