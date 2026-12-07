// 回帰テスト: 1球記録モードで走者アウト（盗塁死・牽制死）が第3アウトになったとき、
// 内部状態と画面の両方が次の半イニングへ切り替わり、取消で元に戻ること。
// 実行: npm run test:runner-third-out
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
let failed = 0;
try {
    browser = await chromium.launch({ executablePath });
    for (const [playType, playLabel] of [['steal_failure', '盗塁死'], ['pickoff_out', '牽制死']]) {
        try {
            await runCase(playType, playLabel);
            console.log(`PASS ${playLabel}`);
        } catch (error) {
            failed += 1;
            console.log(`FAIL ${playLabel}: ${error.message}`);
        }
    }
} finally {
    await browser?.close();
    server.kill();
}
process.exitCode = failed ? 1 : 0;

async function runCase(playType, playLabel) {
    // 毎回まっさらなコンテキスト（利用者の試合データには触れない）
    const context = await browser.newContext({ locale: 'ja-JP', serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    try {
        await startPitchGame(page);

        await strikeout(page);
        await strikeout(page);
        await hitByPitch(page);
        await recordPitch(page, 'ball');
        await page.locator('#yesAdditionalPlayBtn').click();

        const before = await readState(page);
        assert.deepEqual(
            pick(before, ['screenInning', 'isTopHalf', 'outs', 'balls', 'strikes', 'bases']),
            { screenInning: '1回表', isTopHalf: true, outs: 2, balls: 1, strikes: 0, bases: [true, false, false] },
            'プレー前の状況',
        );

        // 第3アウト
        await runnerPlay(page, playType, 'first');
        await page.waitForFunction(() => gameManager.currentGame.isTopHalf === false);
        const after = await readState(page);
        assert.deepEqual(
            pick(after, ['screenInning', 'inning', 'isTopHalf', 'outs', 'screenOuts', 'bases']),
            { screenInning: '1回裏', inning: 1, isTopHalf: false, outs: 0, screenOuts: '0', bases: [false, false, false] },
            '第3アウト直後',
        );
        assert.deepEqual(
            pick(await readSavedGame(page), ['isTopHalf', 'outs']),
            { isTopHalf: false, outs: 0 },
            '第3アウト直後の保存内容',
        );

        // 取消1回で元の状況へ
        await undo(page, playLabel);
        assert.deepEqual(await readState(page), before, '取消後');

        // 盗塁成功で入れ直す
        await runnerPlay(page, 'steal_success', 'first');
        const redone = await readState(page);
        assert.deepEqual(
            pick(redone, ['screenInning', 'isTopHalf', 'outs', 'bases', 'score']),
            { screenInning: '1回表', isTopHalf: true, outs: 2, bases: [false, true, false], score: before.score },
            '盗塁成功の入れ直し後',
        );
        // 保存完了の通知は alert()。待ち受けた場合は自分で閉じる必要がある
        const notice = page.waitForEvent('dialog').then(async (dialog) => {
            await dialog.accept();
            return dialog.message();
        });
        await page.locator('#saveGame').click();
        assert.match(await notice, /試合を保存しました/, '保存の通知');
        const saved = await readSavedGame(page);
        assert.deepEqual(
            {
                isTopHalf: saved.isTopHalf,
                outs: saved.outs,
                bases: ['first', 'second', 'third'].map((b) => Boolean(saved.runnersOnBase[b])),
                score: [saved.awayScore, saved.homeScore],
            },
            { isTopHalf: true, outs: 2, bases: [false, true, false], score: before.score },
            '保存内容',
        );

        assert.deepEqual(pageErrors, [], 'ページ内エラー');
    } finally {
        await context.close();
    }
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

async function undo(page, playLabel) {
    const button = page.locator('#undoLastPitch');
    assert.equal((await button.textContent()).trim(), `取消: ${playLabel}`, '取消ボタンの表示');
    await button.click();
    await page.waitForFunction((text) => {
        return document.querySelector('#undoLastPitch').textContent.trim() !== text;
    }, `取消: ${playLabel}`);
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

async function readSavedGame(page) {
    return page.evaluate(() => storage.getData('games', gameManager.currentGame.id));
}

function pick(object, keys) {
    return Object.fromEntries(keys.map((key) => [key, object[key]]));
}
