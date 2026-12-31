// 回帰テスト: 球ごと記録の「申告敬遠」。0球・途中カウント・満塁で打席結果/成績/打順が残り、
// ベンチ下段の「四球」と4回目の「ボール」も同じ経路で残ること。1回の取消で戻り、保存・再開後も保たれること。入力は実UIのみ。
// 実行: npm run test:intentional-walk
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';

const port = Number(process.env.BASEBALL_APP_PORT || 4241);
const server = spawn(process.execPath, ['scripts/serve-static.mjs', '--port', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
await once(server.stdout, 'data');
const browser = await chromium.launch({ executablePath: process.env.BASEBALL_CHROMIUM_PATH || undefined });

const readState = page => page.evaluate(async () => {
    const g = gameManager.currentGame;
    const innings = await storage.getInningsByGame(g.id);
    const atBats = (await Promise.all(innings.map(i => storage.getAtBatsByInning(i.id)))).flat();
    const sum = (team, key) => g.players[team].reduce((n, p) => n + (p.stats?.[key] || 0), 0);
    return {
        order: gameManager.getCurrentBatter().battingOrder, count: [g.balls, g.strikes], outs: g.outs,
        score: g.awayScore, pitches: g.pitchCounts.home, open: !!gameManager.currentAtBat,
        bases: ['first', 'second', 'third'].filter(b => g.runnersOnBase[b]),
        results: atBats.map(a => a.result), walks: sum('away', 'walks'), allowed: sum('home', 'walksAllowed'),
    };
});

async function run(mode, scenario) {
    const context = await browser.newContext({ locale: 'ja-JP', serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    try {
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const errors = [];
        let accept = true;
        page.on('pageerror', e => errors.push(e.message));
        page.on('dialog', d => (accept ? d.accept() : d.dismiss()));
        const click = selector => page.locator(selector).click();
        const seq = () => page.evaluate(() => gameManager.journalTopSeq() || 0);
        const settled = before => page.waitForFunction(n => (gameManager.journalTopSeq() || 0) > n && !gameManager._pendingEntry, before);
        const pitch = async result => {
            const before = await seq();
            await click(`.pitch-result-btn[data-result="${result}"]`);
            await click('#recordPitch');
            await settled(before);
            const more = page.locator('#noAdditionalPlayBtn');
            if (await more.isVisible()) await more.click();
        };
        const walk = async (selector = '#recordIntentionalWalk') => {
            const before = await seq();
            await click(selector);
            await settled(before);
        };
        const undo = async order => {
            await click('#undoLastPitch');
            await page.waitForFunction(n => gameManager.getCurrentBatter().battingOrder === n, order);
        };
        const reopen = async () => {
            await click('#saveGame');
            await page.reload();
            await click('#loadGameBtn');
            await page.locator('.load-game-btn').first().click();
            await page.locator('#recordPitch').waitFor();
        };
        await page.goto(`http://127.0.0.1:${port}`);
        await click('#startBtn');
        await page.locator('#homeTeam').fill('ホーム');
        await page.locator('#awayTeam').fill('アウェイ');
        await page.locator('#recordingLevel').selectOption('pitch');
        await page.locator('#recordingMode').selectOption(mode);
        await click('#gameSetupForm button[type=submit]');
        await click('#completePlayerSetup');
        await page.locator('#recordPitch').waitFor();
        await scenario({ page, pitch, walk, undo, reopen, click, state: () => readState(page), dismiss: v => { accept = !v; } });
        assert.deepEqual(errors, [], '画面エラーなし');
    } finally {
        await context.close();
    }
}

try {
    for (const mode of ['bench', 'tv']) {
        await run(mode, async t => {
            const start = await t.state();
            t.dismiss(true);
            await t.click('#recordIntentionalWalk');
            assert.deepEqual(await t.state(), start, '確認で取りやめると何も変わらない');
            t.dismiss(false);
            await t.walk();
            const done = await t.state();
            assert.deepEqual(done, { ...start, order: 2, bases: ['first'], results: ['intentional_walk'], walks: 1, allowed: 1 });
            await t.undo(1);
            assert.deepEqual(await t.state(), start, '1回の取消で打席前に戻る');
            await t.walk();
            await t.reopen();
            assert.deepEqual(await t.state(), done, '再開後も打順と記録が残る');
        });
        console.log(`PASS ${mode}: 0球の申告敬遠・取りやめ・取消・保存再開`);

        await run(mode, async t => {
            await t.pitch('ball');
            await t.pitch('strike_looking');
            const before = await t.state();
            await t.walk();
            const done = await t.state();
            assert.deepEqual(done, { ...before, order: 2, count: [0, 0], open: false, bases: ['first'],
                results: ['intentional_walk'], walks: 1, allowed: 1 });
            assert.equal(done.pitches, 2, '投球数は増えない');
            await t.undo(1);
            assert.deepEqual(await t.state(), before, '取消で同じ打席とカウントに戻る');
            await t.click('#undoLastPitch');
            await t.page.waitForFunction(() => gameManager.currentGame.strikes === 0);
            assert.deepEqual((await t.state()).count, [1, 0], '続けて前の球も取り消せる');
            await t.walk();
            await t.pitch('ball');
            await t.click('#undoLastPitch');
            await t.page.waitForFunction(() => gameManager.currentGame.balls === 0);
            await t.undo(1);
            assert.deepEqual((await t.state()).count, [1, 0], '次打者の球から敬遠までさかのぼれる');
        });
        console.log(`PASS ${mode}: 途中カウントの申告敬遠・投球数・連続取消`);

        await run(mode, async t => {
            for (let i = 0; i < 3; i += 1) await t.walk();
            const loaded = await t.state();
            assert.deepEqual(loaded.bases, ['first', 'second', 'third']);
            assert.equal(loaded.score, 0);
            await t.walk();
            const done = await t.state();
            assert.deepEqual([done.score, done.order, done.bases.length, done.walks], [1, 5, 3, 4], '押し出しで1点');
            await t.undo(4);
            assert.deepEqual(await t.state(), loaded, '押し出しも取消で戻る');
        });
        console.log(`PASS ${mode}: 連続敬遠と満塁押し出し`);
    }
    await run('bench', async t => {
        const start = await t.state();
        await t.walk('#benchWalkBtn');
        const done = await t.state();
        assert.deepEqual(done, { ...start, order: 2, bases: ['first'], results: ['walk'], walks: 1, allowed: 1 });
        await t.undo(1);
        assert.deepEqual(await t.state(), start, '1回の取消で打席前に戻る');
        await t.walk('#benchWalkBtn');
        await t.reopen();
        assert.deepEqual(await t.state(), done, '再開後も打順と記録が残る');
        await t.pitch('ball');
        await t.pitch('strike_looking');
        const mid = await t.state();
        await t.walk('#benchWalkBtn');
        assert.deepEqual((await t.state()).results, ['walk', 'walk']);
        assert.equal((await t.state()).pitches, mid.pitches, '投球数は増えない');
        await t.undo(2);
        assert.deepEqual(await t.state(), mid, '取消で同じ打席とカウントに戻る');
        await t.walk('#benchWalkBtn');
        await t.walk('#benchWalkBtn');
        await t.walk('#benchWalkBtn');
        const forced = await t.state();
        assert.deepEqual([forced.score, forced.order, forced.bases.length, forced.walks], [1, 5, 3, 4], '押し出しで1点');
    });
    console.log('PASS bench: 下段の四球ボタンの記録・取消・再開・押し出し');

    await run('bench', async t => {
        for (let i = 0; i < 3; i += 1) await t.click('#benchBallBtn');
        assert.deepEqual((await t.state()).count, [3, 0]);
        await t.walk('#benchBallBtn');
        const done = await t.state();
        assert.deepEqual([done.results, done.order, done.count, done.walks], [['walk'], 2, [0, 0], 1]);
        assert.deepEqual(await t.page.evaluate(async () => {
            const inning = (await storage.getInningsByGame(gameManager.currentGame.id))[0];
            return (await storage.getAtBatsByInning(inning.id))[0].finalCount;
        }), { balls: 4, strikes: 0 }, '4ボールの四球として残る');
        await t.undo(1);
        assert.deepEqual((await t.state()).count, [3, 0], '取消で3ボールに戻る');
        await t.pitch('hit');
        const before = await t.state();
        await t.click('#benchWalkBtn');
        assert.deepEqual(await t.state(), before, '打球の結果待ちでは四球にならない');
    });
    console.log('PASS bench: 下段のボール4回で四球・取消・結果待ちの保護');

    await run('tv', async t => {
        await t.pitch('hit');
        const before = await t.state();
        await t.click('#recordIntentionalWalk');
        assert.deepEqual(await t.state(), before, '打球の結果待ちでは敬遠にならない');
    });
    console.log('PASS tv: 打席結果の選択待ちでは記録しない');
} finally {
    await browser.close();
    server.kill();
}
