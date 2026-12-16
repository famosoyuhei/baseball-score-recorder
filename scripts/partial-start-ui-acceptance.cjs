// 途中から記録の実画面（クリック操作）の受け入れテスト。
// 関数直接呼び出しは使わない（読み取りの確認だけ page.evaluate で行う）。
// 使い方: NEW_URL=http://127.0.0.1:4330/ OLD_URL=http://127.0.0.1:4331/ CHROME_PATH=... node scripts/partial-start-ui-acceptance.cjs [scenario]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const NEW_URL = process.env.NEW_URL || 'http://127.0.0.1:4330/';
const OLD_URL = process.env.OLD_URL || '';
const OUT = process.env.UI_OUT || path.join(process.env.TEMP || '.', 'partial-start-ui');
fs.mkdirSync(OUT, { recursive: true });
const only = process.argv[2] || 'all';
const results = [];

async function check(name, fn) {
    try {
        await fn();
        results.push({ name, ok: true });
        console.log(`PASS ${name}`);
    } catch (error) {
        results.push({ name, ok: false, error: error.message });
        console.log(`FAIL ${name}: ${error.message}`);
    }
}

async function openApp(context, url) {
    const page = await context.newPage();
    page.on('pageerror', e => console.log('  pageerror:', e.message));
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof gameManager !== 'undefined' && typeof storage !== 'undefined');
    return page;
}

async function clickText(page, selector, text) {
    await page.locator(selector, { hasText: text }).first().click();
}

// 途中開始をフォームから入力し、選手をすべて登録して試合画面へ進む（画面操作のみ）
async function startPartialUi(page, { order = 4, runners = { first: true, third: true }, outs = 1, away = 2, home = 3 } = {}) {
    await page.click('#startBtn');
    await page.fill('#homeTeam', 'ホーム');
    await page.fill('#awayTeam', 'ビジター');
    await page.selectOption('#recordingLevel', 'batter');
    await page.selectOption('#playerDetailLevel', 'standard');
    await page.check('#partialStartEnabled');
    await page.fill('#partialInningNo', '6');
    await page.selectOption('#partialHalf', 'bottom');
    await page.fill('#partialOuts', String(outs));
    await page.fill('#partialBalls', '2');
    await page.fill('#partialStrikes', '2');
    await page.fill('#partialAwayScore', String(away));
    await page.fill('#partialHomeScore', String(home));
    if (runners.first) await page.check('#partialRunnerFirst');
    if (runners.third) await page.check('#partialRunnerThird');
    if (order) await page.fill('#partialOrderHome', String(order));
    await page.click('#gameSetupForm button[type="submit"]');
    await page.waitForSelector('.player-name-input');
    await page.evaluate(() => {
        const pos = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
        const names = { away: ['投手A', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'], home: ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9'] };
        for (const t of ['away', 'home']) {
            names[t].forEach((n, i) => {
                document.querySelector(`.player-name-input[data-team="${t}"][data-order="${i + 1}"]`).value = n;
                const sel = document.querySelector(`.position-select[data-team="${t}"][data-order="${i + 1}"]`);
                if (sel) sel.value = pos[i];
            });
        }
    });
    await page.click('#completePlayerSetup');
    await page.waitForFunction(() => !!gameManager.currentGame?.id);
    await page.waitForSelector('button[data-key="hit"]');
    return page.evaluate(() => gameManager.currentGame.id);
}

// 安打を実画面で記録する。走者の進塁は表示された進塁パネルで指定する
async function recordHitUi(page, { child, direction, runners = {} }) {
    await page.click('button[data-key="hit"]');
    await clickText(page, 'button', child);
    if (direction) {
        await page.selectOption('#hitDirectionSelect', direction);
        await page.click('#confirmHitDirection');
    }
    await page.click('#recordAtBat');
    await page.waitForSelector('.apply-advancement');
    for (const [base, value] of Object.entries(runners)) {
        const sel = `#${base === 'batter' ? 'batter' : base}-runner-result`;
        const id = base === 'batter' ? '#batter-result' : sel;
        if (await page.locator(id).count()) await page.selectOption(id, value);
    }
    await page.click('.apply-advancement');
    await afterAdvancement(page);
}

// 適用後: ボールインプレーなら追加プレー確認で「なし」、ボールデッドなら完了を待つ
async function afterAdvancement(page) {
    await page.waitForFunction(() => !document.querySelector('.apply-advancement'));
    await page.waitForTimeout(300);
    if (await page.locator('#additionalPlayModal:not(.modal--hidden)').count()) {
        await page.click('#noAdditionalPlayBtn');
        await page.waitForTimeout(300);
    }
}

// 再読込 → 一覧から「再開」ボタンで試合画面へ戻る（実画面の操作）
async function reloadGame(page, gameId) {
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => typeof gameManager !== 'undefined');
    if (!(await page.locator(`.load-game-btn[data-game-id="${gameId}"]`).count())) {
        await page.click('#loadGameBtn');
    }
    await page.locator(`.load-game-btn[data-game-id="${gameId}"]`).first().click();
    await page.waitForFunction(() => !!gameManager.currentGame, null, { timeout: 15000 });
    await page.waitForSelector('#gameScreen.active, #gameScreen:not(.modal--hidden)', { timeout: 15000 }).catch(() => {});
    return true;
}

const pitcherStats = page => page.evaluate(() => {
    const p = gameManager.currentGame.players.away.find(x => x.name === '投手A');
    return { runsAllowed: p?.stats?.runsAllowed ?? 0, earnedRuns: p?.stats?.earnedRuns ?? 0 };
});

async function snapshotState(page, gameId) {
    return page.evaluate(async (id) => {
        await gameManager.loadGame(id);
        const g = gameManager.currentGame;
        const atBats = [];
        for (const inn of g.innings) atBats.push(...(await storage.getAtBatsByInning(inn.id)));
        const cov = g.recordingCoverage || {};
        return {
            state: JSON.stringify({ innings: g.innings, players: g.players, atBats: atBats.map(a => ({ ...a, pitches: undefined })) }),
            score: [g.awayScore, g.homeScore],
            reported: cov.reportedFinal ? [cov.reportedFinal.awayScore, cov.reportedFinal.homeScore] : null,
            leftAt: cov.leftAt ? [cov.leftAt.awayScore, cov.leftAt.homeScore] : null
        };
    }, gameId);
}

// 一覧を開く（welcome から「試合を読込」）。reload=true なら再読込してから開く
async function openGamesList(page, reload = false) {
    if (reload) {
        await page.reload({ waitUntil: 'load' });
        await page.waitForFunction(() => typeof gameManager !== 'undefined');
    }
    await page.click('#loadGameBtn');
    await page.waitForSelector('.append-final-btn, .load-game-btn', { timeout: 10000 }).catch(() => {});
}

async function fillFinal(page, gameId, away, home) {
    const editor = page.locator(`.final-score-editor:has(.append-final-btn[data-game-id="${gameId}"])`);
    await editor.locator('.final-away').fill(String(away));
    await editor.locator('.final-home').fill(String(home));
}

// 一覧から詳細を開く（実クリック）。一覧モーダルは閉じてから詳細を操作する
async function openDetailFromList(page, gameId) {
    await page.locator(`.view-game-btn[data-game-id="${gameId}"]`).click();
    await page.waitForSelector('#gameDetailModal:not(.modal--hidden)');
    const list = page.locator('.modal', { has: page.locator('.game-item') });
    if (await list.count()) await list.first().locator('.close-modal').click();
    await page.waitForTimeout(200);
}

async function strikeoutUi(page) {
    await page.click('button[data-key="out"]');
    await clickText(page, 'button', '三振');
    await page.waitForSelector('#confirmStrikeoutDetail');
    await page.evaluate(() => { document.getElementById('strikeoutDetailSelect').selectedIndex = 1; });
    await page.click('#confirmStrikeoutDetail');
    await page.click('#recordAtBat');
    // 走者がいる三振は進塁パネルが開く（開始前の走者は残塁のまま）
    await page.waitForSelector('.apply-advancement', { timeout: 3000 }).catch(() => {});
    if (await page.locator('.apply-advancement').count()) await page.click('.apply-advancement');
    await afterAdvancement(page);
}

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_PATH || process.env.BASEBALL_CHROMIUM_PATH,
        args: ['--no-sandbox']
    });

    if (only === 'all' || only === 'S1') {
        const ctx = await browser.newContext();
        const page = await openApp(ctx, NEW_URL);
        let gameId;

        await check('S1-1 実画面: 6回裏2対3・1死一三塁・2B2Sで開始（打順4番を指定）', async () => {
            gameId = await startPartialUi(page, { order: 4 });
            const s = await page.evaluate(() => {
                const g = gameManager.currentGame;
                return { inning: g.currentInning, top: g.isTopHalf, a: g.awayScore, h: g.homeScore, outs: g.outs, b: g.balls, k: g.strikes };
            });
            assert.deepEqual(s, { inning: 6, top: false, a: 2, h: 3, outs: 1, b: 2, k: 2 });
        });

        await check('S1-2 不明の4番打者の単打（開始前の三塁走者が生還）が画面で記録される', async () => {
            await recordHitUi(page, { child: '単打', direction: 'RF', runners: { third: 'home', first: '2B', batter: '1B' } });
            assert.equal(await page.evaluate(() => gameManager.currentGame.homeScore), 4);
        });

        await check('S1-3 5番打者の単打（開始前の二塁走者が生還・不明打者は三塁へ）', async () => {
            await recordHitUi(page, { child: '単打', direction: 'RF', runners: { second: 'home', first: '3B', batter: '1B' } });
            assert.equal(await page.evaluate(() => gameManager.currentGame.homeScore), 5);
        });

        await check('S1-4 6番打者の単打（三塁の不明打者＝開始後の打席の走者が生還）', async () => {
            await recordHitUi(page, { child: '単打', direction: 'RF', runners: { third: 'home', second: '3B', batter: '1B' } });
            assert.equal(await page.evaluate(() => gameManager.currentGame.homeScore), 6);
        });

        await check('S1-5 3アウト目でイニング終了後、投手A（登録済み現投手）の失点は1・自責点1だけ', async () => {
            await strikeoutUi(page); // 2アウト
            await strikeoutUi(page); // 3アウト（イニング終了で投手成績に配分）
            const s = await pitcherStats(page);
            assert.deepEqual(s, { runsAllowed: 1, earnedRuns: 1 });
            assert.equal(await page.evaluate(() => gameManager.currentGame.homeScore), 6);
        });

        await check('S1-6 保存・再読込後も投手Aの失点・自責点は1・1のまま', async () => {
            await reloadGame(page, gameId);
            assert.deepEqual(await pitcherStats(page), { runsAllowed: 1, earnedRuns: 1 });
            assert.equal(await page.evaluate(() => gameManager.currentGame.homeScore), 6);
        });

        await ctx.close();
    }

    // ---- S2: 離席時2対3 → 一覧から最終4対5を実クリックで追記 ----
    if (only === 'all' || only === 'S2') {
        const ctx = await browser.newContext();
        const page = await openApp(ctx, NEW_URL);
        const dialogs = [];
        page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
        let gameId;
        let before;

        await check('S2-1 6回裏2対3・1死一三塁で開始し、2アウト目（三振）まで記録してから離席', async () => {
            gameId = await startPartialUi(page, { order: 4 });
            await strikeoutUi(page);
            before = await snapshotState(page, gameId);
            assert.equal(before.score.join('-'), '2-3');
        });

        await check('S2-2 離席後（再読込）の一覧で「最終スコアを保存」を実クリック（4対5）', async () => {
            await openGamesList(page, true);
            await fillFinal(page, gameId, 4, 5);
            dialogs.length = 0;
            await page.locator(`.append-final-btn[data-game-id="${gameId}"]`).click();
            await page.waitForFunction(() => true);
            assert.ok(dialogs.some(m => m.includes('最終スコア')), `dialogs=${JSON.stringify(dialogs)}`);
            assert.equal((await snapshotState(page, gameId)).reported.join('-'), '4-5');
        });

        await check('S2-3 再読込後も一覧は最終4-5を表示し、投球・打席・イニング・個人成績は追記前と同一', async () => {
            await openGamesList(page, true);
            const card = page.locator(`.final-score-editor:has(.append-final-btn[data-game-id="${gameId}"])`);
            assert.equal(await card.locator('.final-away').inputValue(), '4');
            assert.equal(await card.locator('.final-home').inputValue(), '5');
            const after = await snapshotState(page, gameId);
            assert.deepEqual(after.state, before.state);
            assert.equal(after.reported.join('-'), '4-5');
            assert.equal(after.leftAt.join('-'), '2-3');
        });

        await check('S2-4 一覧で1対5を入力すると画面で拒否され、最終は4-5のまま', async () => {
            await openGamesList(page, true);
            await fillFinal(page, gameId, 1, 5);
            dialogs.length = 0;
            await page.locator(`.append-final-btn[data-game-id="${gameId}"]`).click();
            await page.waitForFunction(() => true);
            assert.ok(dialogs.some(m => m.includes('低い')), `dialogs=${JSON.stringify(dialogs)}`);
            const after = await snapshotState(page, gameId);
            assert.equal(after.reported.join('-'), '4-5');
        });

        await check('S2-5 詳細画面に「離席時2-3」と「最終4-5（結果のみ確認済み）」を区別して表示', async () => {
            await openGamesList(page, true);
            await openDetailFromList(page, gameId);
            const covered = await page.evaluate(() => { const b = document.getElementById('gameDetailExportBackupBtn'); const r = b.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !b.contains(t); });
            assert.equal(covered, false, '詳細のバックアップボタンが他の要素に隠れている');
            const text = await page.locator('.partial-coverage-notice').innerText();
            assert.ok(/離席時のスコア:\s*2 - 3/.test(text), text);
            assert.ok(/最終スコア:\s*4 - 5（結果のみ確認済み）/.test(text), text);
            assert.ok(/未確定/.test(text), text);
            await page.click('#gameDetailModal .modal-close, #gameDetailModal button.secondary-btn').catch(() => {});
        });

        await ctx.close();
    }

    // ---- S3: v2バックアップを実ダウンロード → 新版へファイル選択で取り込み → v192で拒否 ----
    if (only === 'all' || only === 'S3') {
        const BACKUP_DIR = process.env.BACKUP_OUT || path.join(process.cwd(), 'test-results', 'partial-ui-backup');
        fs.mkdirSync(BACKUP_DIR, { recursive: true });
        const backupPath = path.join(BACKUP_DIR, 'partial-game-export-v2.json');
        let original;

        const ctxA = await browser.newContext({ acceptDownloads: true });
        const pageA = await openApp(ctxA, NEW_URL);
        const dialogsA = [];
        pageA.on('dialog', d => { dialogsA.push(d.message()); d.accept(); });
        let gameId;

        await check('S3-1 途中開始・1球目相当の三振・離席時2-3・最終4-5を作成し、詳細画面からv2バックアップをダウンロード', async () => {
            gameId = await startPartialUi(pageA, { order: 4 });
            await strikeoutUi(pageA);
            await openGamesList(pageA, true);
            await fillFinal(pageA, gameId, 4, 5);
            await pageA.locator(`.append-final-btn[data-game-id="${gameId}"]`).click();
            for (let i = 0; i < 50 && !dialogsA.some(m => m.includes('最終スコア')); i++) await pageA.waitForTimeout(100);
            await openGamesList(pageA, true);
            await openDetailFromList(pageA, gameId);
            const [download] = await Promise.all([
                pageA.waitForEvent('download', { timeout: 15000 }).catch(e => { throw new Error(e.message.split('\n')[0] + ' dialogs=' + JSON.stringify(dialogsA)); }),
                pageA.click('#gameDetailExportBackupBtn')
            ]);
            await download.saveAs(backupPath);
            const bundle = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
            assert.equal(bundle.formatVersion, 2, `formatVersion=${bundle.formatVersion}`);
            assert.equal(bundle.format, 'baseball-score-game-export-v2');
            original = await snapshotState(pageA, gameId);
            assert.equal(original.reported.join('-'), '4-5');
            assert.equal(original.leftAt.join('-'), '2-3');
        });

        await ctxA.close();

        const ctxB = await browser.newContext();
        const pageB = await openApp(ctxB, NEW_URL);
        const dialogsB = [];
        pageB.on('dialog', d => { dialogsB.push(d.message()); d.accept(); });

        await check('S3-2 新版（別コンテキスト＝空のデータ）へファイル選択で取り込み。開始状態・プレー・離席時2-3・最終4-5が保持される', async () => {
            await pageB.click('#loadGameBtn');
            await pageB.waitForSelector('.import-backup-btn');
            const importer = pageB.locator('.import-backup-input');
            await importer.setInputFiles(backupPath);
            await pageB.waitForFunction(() => true);
            await pageB.waitForTimeout(800);
            assert.ok(dialogsB.some(m => m.includes('復元しました')), `dialogs=${JSON.stringify(dialogsB)}`);
            const imported = await pageB.evaluate(async () => (await storage.getAllGames()).map(g => g.id));
            assert.equal(imported.length, 1, `games=${JSON.stringify(imported)}`);
            const got = await snapshotState(pageB, imported[0]);
            // 取り込み先ではIDと時刻が振り直されるため、それらを除いて内容を比較する
            const norm = str => JSON.stringify(JSON.parse(str), (k, v) => (/^(id|gameId|inningId|atBatId|playerId|pitcherId|startTime|endTime|createdAt|updatedAt|timestamp|startedAt|leftAt)$/.test(k) ? undefined : v));
            const diffs = [];
            const A = JSON.parse(original.state), B = JSON.parse(got.state);
            for (const key of Object.keys(A)) if (norm(JSON.stringify(A[key])) !== norm(JSON.stringify(B[key]))) diffs.push(key);
            assert.deepEqual(diffs, [], 'plays/innings/players/atBats must match (ignoring ids and times)');
            assert.equal(got.reported.join('-'), '4-5');
            assert.equal(got.leftAt.join('-'), '2-3');
            const cov = await pageB.evaluate(async (id) => (await storage.loadGame(id)).recordingCoverage, imported[0]);
            assert.equal(cov.kind, 'partial');
            assert.deepEqual(cov.knownStart.score, { away: 2, home: 3 });
            assert.equal(cov.knownStart.outs, 1);
        });

        await ctxB.close();

        // v192（比較用の旧版）: 同じファイルを選択 → エラー表示・件数不変・部分登録なし
        const OLD_URL = process.env.OLD_URL || 'http://127.0.0.1:4331/';
        const ctxC = await browser.newContext();
        const pageC = await openApp(ctxC, OLD_URL);
        const dialogsC = [];
        pageC.on('dialog', d => { dialogsC.push(d.message()); d.accept(); });

        await check('S3-3 v192に同じファイルを選択: エラー表示・一覧の件数は変わらず・部分登録なし', async () => {
            await pageC.click('#loadGameBtn');
            await pageC.waitForSelector('.import-backup-btn');
            const countBefore = await pageC.evaluate(async () => (await storage.getAllGames()).length);
            await pageC.locator('.import-backup-input').setInputFiles(backupPath);
            await pageC.waitForTimeout(800);
            console.log('  v192 dialogs:', JSON.stringify(dialogsC));
            assert.ok(dialogsC.some(m => m.includes('失敗') || m.toLowerCase().includes('error') || m.includes('Invalid')), `dialogs=${JSON.stringify(dialogsC)}`);
            const countAfter = await pageC.evaluate(async () => (await storage.getAllGames()).length);
            assert.equal(countAfter, countBefore, 'game count must not change');
            const partialRows = await pageC.evaluate(async () => (await storage.getAllGames()).filter(g => g.recordingCoverage?.kind === 'partial').length);
            assert.equal(partialRows, 0, 'no partial registration');
        });

        await ctxC.close();
    }

    // ---- P1: 打順が不明（空欄）で開始した場合、どこで記録が止まるかの観測（実クリック） ----
    if (only === 'P1') {
        const ctx = await browser.newContext();
        const page = await openApp(ctx, NEW_URL);
        const dialogs = [];
        page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
        const observe = label => page.evaluate((label) => {
            const g = gameManager.currentGame;
            const b = gameManager.getCurrentBatter ? gameManager.getCurrentBatter() : null;
            return { label, inning: g.currentInning, outs: g.outs, score: [g.awayScore, g.homeScore], batter: b && { name: b.name, order: b.battingOrder, unknownBatter: !!b.unknownBatter, unknownOrder: !!b.unknownOrder } };
        }, label);
        await check('P1-0 打順を空欄で途中開始', async () => {
            await startPartialUi(page, { order: null });
            console.log('  P1 観測', JSON.stringify(await observe('開始')));
        });
        await check('P1-1 不明打者（打順不明）が単打し、三塁走者が生還', async () => {
            await recordHitUi(page, { child: '単打', direction: 'RF', runners: { third: 'home', first: '2B', batter: '1B' } });
            console.log('  P1 観測', JSON.stringify(await observe('不明打者の単打後')));
        });
        await check('P1-2 次の打者（打順不明のまま）で三振を記録できるか', async () => {
            await strikeoutUi(page);
            const o = await observe('次打者の三振後');
            console.log('  P1 観測', JSON.stringify(o));
            const dlg = dialogs.join(' | ');
            console.log('  P1 dialogs:', JSON.stringify(dialogs));
        });
        await ctx.close();
    }

    await browser.close();
    const failed = results.filter(r => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    process.exit(failed.length ? 1 : 0);
})().catch(error => {
    console.error(error);
    process.exit(1);
});
