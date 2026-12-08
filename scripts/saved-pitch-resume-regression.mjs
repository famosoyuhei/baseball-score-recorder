// 回帰テスト: 保存・再読み込み後も既存の打席に次の投球を追加できること。
// 実行: npm run test:saved-pitch-resume
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const port = Number(process.env.BASEBALL_APP_PORT || 4187);
// playwright 同梱版のブラウザが無い環境では BASEBALL_CHROMIUM_PATH で指定できる
const executablePath = process.env.BASEBALL_CHROMIUM_PATH || undefined;
const serverScript = fileURLToPath(new URL('./serve-static.mjs', import.meta.url));

const server = spawn(process.execPath, [serverScript, '--port', String(port)], {
    stdio: ['ignore', 'pipe', 'inherit'],
});
await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => { throw new Error(`static server failed on port ${port}`); }),
]);

let browser;
try {
    browser = await chromium.launch({ executablePath });
    const context = await browser.newContext({ locale: 'ja-JP', serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', d => d.accept());
    await startPitchGame(page);
    await strikeout(page);
    await strikeout(page);
    await hitByPitch(page);
    await recordPitch(page, 'ball');
    await page.locator('#yesAdditionalPlayBtn').click();
    await runnerPlay(page, 'steal_success', 'first');
    const before = await snapshot(page);
    assert.equal(before.state.battingOrder.away, 4);
    assert.equal(before.state.atBatPitches, 1);
    assert.deepEqual([before.state.inning, before.state.isTopHalf, before.state.outs, before.state.balls, before.state.strikes], [1, true, 2, 1, 0]);
    assert.deepEqual(before.state.bases, [false, true, false]);
    assert.deepEqual(before.rows, [1, 4]);
    const savedNotice = page.waitForEvent('dialog');
    await page.locator('#saveGame').click();
    assert.match((await savedNotice).message(), /試合を保存しました/);
    await page.reload();
    await page.locator('#loadGameBtn').click();
    await page.locator('.load-game-btn').first().click();
    await page.locator('#recordPitch').waitFor();
    assert.deepEqual(await snapshot(page), before, 'resume preserves existing inning, at-bat and pitches');
    await recordPitch(page, 'ball');
    const after = await snapshot(page);
    assert.equal(after.atBatId, before.atBatId);
    assert.equal(after.inningId, before.inningId);
    assert.deepEqual(after.rows, before.rows);
    assert.deepEqual(after.state, { ...before.state, balls: 2, screenBalls: '2', atBatPitches: 2 });
    assert.deepEqual(after.runners, before.runners);
    assert.equal(before.historyCount, 1);
    assert.equal(after.historyCount, 2);
    assert.deepEqual(after.pitchNumbers, [1, 2]);
    assert.deepEqual(after.savedPitchNumbers, [1, 2]);
    assert.deepEqual(errors, []);
    console.log('PASS saved pitch game resumes the same at-bat');
} finally {
    await browser?.close();
    server.kill();
}
async function snapshot(page) {
    const state = await readState(page);
    return page.evaluate(async state => {
        const gm = gameManager;
        const innings = await storage.getInningsByGame(gm.currentGame.id);
        const abs = (await Promise.all(innings.map(i => storage.getAtBatsByInning(i.id)))).flat();
        return { state, inningId: gm.currentInning?.id, atBatId: gm.currentAtBat?.id,
            rows: [innings.length, abs.length],
            runners: gm.currentGame.runnersOnBase,
            historyCount: document.querySelectorAll('#pitchHistoryList .pitch-item').length,
            pitchNumbers: gm.currentAtBat?.pitches.map(p => p.pitchNumber) || [],
            savedPitchNumbers: gm.currentAtBat ? (await storage.getPitchesByAtBat(gm.currentAtBat.id)).map(p => p.pitchNumber) : [] };
    }, state);
}
async function startPitchGame(page) {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator('#startBtn').click();
    await page.locator('#homeTeam').fill('ホーム');
    await page.locator('#awayTeam').fill('アウェイ');
    await page.locator('#recordingLevel').selectOption('pitch');
    await page.locator('#playerDetailLevel').selectOption('basic');
    await page.locator('#recordingMode').selectOption('tv');
    await page.locator('#gameSetupForm button[type="submit"]').click();
    await page.locator('input[name="dhRule"][value="false"]').check();
    await page.locator('#completePlayerSetup').click();
    await page.locator('#recordPitch').waitFor();
}

async function recordPitch(page, result) {
    const count = await page.evaluate(() => gameManager.journalTopSeq() || 0);
    await page.locator(`.pitch-result-btn[data-result="${result}"]`).click();
    await page.locator('#recordPitch').click();
    await page.waitForFunction((seq) => (gameManager.journalTopSeq() || 0) > seq, count);
}

async function strikeout(page) {
    const outs = await page.evaluate(() => gameManager.currentGame.outs);
    for (let i = 0; i < 3; i += 1) await recordPitch(page, 'strike_looking');
    await page.locator('#atBatResultButtons [data-result="strikeout"]').click();
    await page.locator('#completeAtBat').click();
    await page.locator('#noAdditionalPlayBtn').click();
    await page.waitForFunction(
        (n) => gameManager.currentGame.outs === n + 1 && !gameManager.currentAtBat, outs);
}

async function hitByPitch(page) {
    await page.locator('.pitch-result-btn[data-result="hit_by_pitch"]').click();
    await page.locator('#recordPitch').click();
    await page.waitForFunction(
        () => Boolean(gameManager.currentGame.runnersOnBase.first) && !gameManager.currentAtBat);
    const resume = page.locator('#resumePlayBtn');
    if (await resume.isVisible()) await resume.click();
}

async function runnerPlay(page, playType, base) {
    await page.locator('#runnerSelect').selectOption(base);
    await page.locator(`.baserunning-btn[data-play="${playType}"]`).click();
    await page.locator('#recordBaserunningPlay').click();
    // ハンドラは画面更新の後に選択状態を解除する
    await page.waitForFunction(() => !document.querySelector('.baserunning-btn.selected'));
}

async function readState(page) {
    return page.evaluate(() => {
        const game = gameManager.currentGame;
        const text = (selector) => document.querySelector(selector).textContent.replace(/\s+/g, ' ').trim();
        return {
            screenInning: text('#currentInning'),
            screenOuts: text('#outs'),
            screenBalls: text('#ballCountLarge'),
            screenStrikes: text('#strikeCountLarge'),
            screenBatter: text('#currentBatterDisplayPitch'),
            inning: game.currentInning,
            isTopHalf: game.isTopHalf,
            outs: game.outs,
            balls: game.balls,
            strikes: game.strikes,
            bases: ['first', 'second', 'third'].map((b) => Boolean(game.runnersOnBase[b])),
            score: [game.awayScore, game.homeScore],
            battingOrder: { ...gameManager.currentBattingOrder },
            atBatPitches: gameManager.currentAtBat?.pitches.length ?? 0,
        };
    });
}

