// 回帰テスト: 打者アウトになる三振はアウトが1つだけ増え、第3アウトで半イニングが切り替わること。
// 振り逃げで打者が生きる場合はアウトが増えないこと。
// 実行: npm run test:strikeout-outs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const port = Number(process.env.BASEBALL_APP_PORT || 4188);
// playwright 同梱版のブラウザが無い環境では BASEBALL_CHROMIUM_PATH で指定できる
const executablePath = process.env.BASEBALL_CHROMIUM_PATH || undefined;
const serverScript = fileURLToPath(new URL('./serve-static.mjs', import.meta.url));

const EMPTY = [false, false, false];
const FIRST = [true, false, false];

const cases = [];
const test = (name, level, run) => cases.push({ name, level, run });

// ---- 1球記録: 走者なし ----
for (const result of ['strikeout', 'strikeout_looking', 'strikeout_swinging', 'strikeout_bunt']) {
    test(`1球 ${result}: アウトが1つ増える`, 'pitch', async (page) => {
        await pitchStrikeout(page, result);
        await expectState(page, { outs: 1, isTopHalf: true, bases: EMPTY, order: 2, pitcherOuts: 1 });
    });

    test(`1球 ${result}: 第3アウトで半イニングが切り替わる`, 'pitch', async (page) => {
        await pitchStrikeout(page, 'strikeout');
        await pitchStrikeout(page, 'strikeout');
        await pitchStrikeout(page, result);
        await expectState(page, { outs: 0, isTopHalf: false, bases: EMPTY, pitcherOuts: 3 });
    });
}

// ---- 1球記録: 一塁走者あり ----
for (const result of ['strikeout_looking', 'strikeout_swinging']) {
    for (const button of ['.apply-advancement', '.auto-apply']) {
        test(`1球 ${result} 走者一塁 ${button}: +1だけで走者は残る`, 'pitch', async (page) => {
            await hitByPitch(page);
            await pitchStrikeout(page, result, { button });
            await expectState(page, { outs: 1, isTopHalf: true, bases: FIRST, pitcherOuts: 1 });
        });
    }
}

test('1球 strikeout_bunt 走者一塁: ボールデッドなので走者調整なしで+1', 'pitch', async (page) => {
    await hitByPitch(page);
    const seen = await pitchStrikeout(page, 'strikeout_bunt');
    assert.equal(seen.runnerModal, false, '走者調整モーダルは出ない');
    await expectState(page, { outs: 1, isTopHalf: true, bases: FIRST });
});

// ---- 1球記録: 振り逃げ ----
for (const button of ['.apply-advancement', '.auto-apply']) {
    test(`1球 振り逃げ成功 ${button}: アウトは増えない`, 'pitch', async (page) => {
        await pitchStrikeout(page, 'strikeout_passed_ball', { button });
        await expectState(page, { outs: 0, isTopHalf: true, bases: FIRST, order: 2 });
    });
}

for (const batter of ['out', '1B-out']) {
    test(`1球 振り逃げで打者アウト(${batter}): +1だけで投球回にも入る`, 'pitch', async (page) => {
        await pitchStrikeout(page, 'strikeout_passed_ball', { batter });
        await expectState(page, { outs: 1, isTopHalf: true, bases: EMPTY, pitcherOuts: 1 });
    });
}

for (const button of ['.apply-advancement', '.auto-apply']) {
    test(`1球 二死走者一塁の振り逃げで打者アウト ${button}: 半イニングが切り替わる`, 'pitch', async (page) => {
        await pitchStrikeout(page, 'strikeout');
        await pitchStrikeout(page, 'strikeout');
        await hitByPitch(page);
        await pitchStrikeout(page, 'strikeout_passed_ball', { button, batter: 'out' });
        await expectState(page, { outs: 0, isTopHalf: false, bases: EMPTY });
    });
}

test('1球 無死走者一塁の空振り三振: 振り逃げは選べない', 'pitch', async (page) => {
    await hitByPitch(page);
    await throwStrikes(page, 'strikeout_swinging');
    const offered = await page.locator('#atBatResultButtons [data-result]')
        .evaluateAll((buttons) => buttons.map((b) => b.dataset.result));
    assert.deepEqual(offered, ['strikeout', 'strikeout_swinging']);
});

// ---- 打者ごと記録: 三振の詳細で「振り逃げあり」 ----
test('打者 通常の三振: +1', 'batter', async (page) => {
    await batterStrikeout(page, 'no');
    await expectState(page, { outs: 1, isTopHalf: true, bases: EMPTY, order: 2 });
});

test('打者 振り逃げあり 走者なし: 打者が生きればアウトは増えない', 'batter', async (page) => {
    await batterStrikeout(page, 'yes', { batter: '1B' });
    await expectState(page, { outs: 0, isTopHalf: true, bases: FIRST, order: 2 });
});

test('打者 振り逃げあり 走者なし: 打者アウトは+1だけ', 'batter', async (page) => {
    await batterStrikeout(page, 'yes', { batter: 'out' });
    await expectState(page, { outs: 1, isTopHalf: true, bases: EMPTY });
});

test('打者 振り逃げあり 二死でなく二塁走者あり 打者アウト: +2にならない', 'batter', async (page) => {
    await page.evaluate(() => { gameManager.currentGame.runnersOnBase.second = 'runner'; });
    await batterStrikeout(page, 'yes', { batter: 'out' });
    await expectState(page, { outs: 1, isTopHalf: true });
});

for (const [batter, expected] of [
    ['1B', { outs: 2, isTopHalf: true }],
    ['out', { outs: 0, isTopHalf: false }],
]) {
    test(`打者 振り逃げあり 二死走者一塁 打者=${batter}`, 'batter', async (page) => {
        await batterStrikeout(page, 'no');
        await batterStrikeout(page, 'no');
        await batterHitByPitch(page);
        await batterStrikeout(page, 'yes', { batter });
        await expectState(page, expected);
    });
}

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
    for (const { name, level, run } of cases) {
        // 毎回まっさらなコンテキスト（利用者の試合データには触れない）
        const context = await browser.newContext({ locale: 'ja-JP', serviceWorkers: 'block' });
        try {
            const page = await context.newPage();
            page.setDefaultTimeout(5000);
            const pageErrors = [];
            page.on('pageerror', (error) => pageErrors.push(error.message));
            page.on('dialog', (dialog) => dialog.accept());
            await startGame(page, level);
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
async function startGame(page, level) {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator('#startBtn').click();
    await page.locator('#homeTeam').fill('ホーム');
    await page.locator('#awayTeam').fill('アウェイ');
    await page.locator('#recordingLevel').selectOption(level);
    await page.locator('#playerDetailLevel').selectOption('basic');
    await page.locator('#recordingMode').selectOption('tv');
    await page.locator('#gameSetupForm button[type="submit"]').click();
    if (level === 'pitch') await page.locator('input[name="dhRule"][value="false"]').check();
    await page.locator('#completePlayerSetup').click();
    await page.locator(level === 'pitch' ? '#recordPitch' : '#resultButtons').waitFor();
}

async function recordPitch(page, result) {
    const seq = await page.evaluate(() => gameManager.journalTopSeq() || 0);
    await page.locator(`.pitch-result-btn[data-result="${result}"]`).click();
    await page.locator('#recordPitch').click();
    await page.waitForFunction((n) => (gameManager.journalTopSeq() || 0) > n, seq);
}

async function throwStrikes(page, result) {
    const last = {
        strikeout_swinging: 'strike_swinging',
        strikeout_passed_ball: 'strike_swinging',
        strikeout_bunt: 'foul_bunt',
    }[result] || 'strike_looking';
    for (const pitch of ['strike_looking', 'strike_looking', last]) {
        await recordPitch(page, pitch);
        // 走者がいると1球ごとに追加プレー確認、バントファウル後はボールデッド案内が出る
        await page.waitForTimeout(100);
        await dismiss(page, '#noAdditionalPlayBtn');
        await dismiss(page, '#resumePlayBtn');
    }
    // 3球目のバントファウルでは三振の絞り込みが出ないため、アプリの関数で出す
    if (result === 'strikeout_bunt') {
        await page.evaluate(() => app.showAtBatCompletionPrompt('strikeout_bunt'));
    }
}

async function pitchStrikeout(page, result, { button = '.apply-advancement', batter } = {}) {
    await throwStrikes(page, result);
    await page.locator(`#atBatResultButtons [data-result="${result}"]`).click();
    await page.locator('#completeAtBat').click();
    return finishAtBat(page, { button, batter });
}

async function batterStrikeout(page, droppedThird, { batter } = {}) {
    await dismiss(page, '#resultButtons .back-btn');
    await page.locator('#resultButtons .category-btn', { hasText: '凡退' }).click();
    await page.locator('#resultButtons [data-result="strikeout"]').click();
    await page.locator('#strikeoutDetailSelect').selectOption('swinging');
    if (droppedThird === 'yes') await page.locator('#droppedThirdStrikeSelect').selectOption('yes');
    await page.locator('#confirmStrikeoutDetail').click();
    await page.locator('#recordAtBat').click();
    await finishAtBat(page, { batter });
}

async function batterHitByPitch(page) {
    await page.evaluate(() => { app.selectedResult = 'hit_by_pitch'; });
    await page.locator('#recordAtBat').click();
    await finishAtBat(page, {});
}

// 打席完了後に出る走者調整・追加プレー確認・ボールデッド案内を順に処理する
async function finishAtBat(page, { button = '.apply-advancement', batter }) {
    const seen = { runnerModal: false };
    await page.waitForTimeout(300);
    if (await page.locator('.runner-modal').isVisible()) {
        seen.runnerModal = true;
        if (batter) await page.locator('.runner-modal #batter-result').selectOption(batter);
        await page.locator(`.runner-modal ${button}`).click();
        await page.waitForTimeout(300);
    }
    await dismiss(page, '#noAdditionalPlayBtn');
    await dismiss(page, '#resumePlayBtn');
    return seen;
}

async function dismiss(page, selector) {
    const button = page.locator(selector);
    if (await button.isVisible()) {
        await button.click();
        await page.waitForTimeout(300);
    }
}

async function hitByPitch(page) {
    await page.locator('.pitch-result-btn[data-result="hit_by_pitch"]').click();
    await page.locator('#recordPitch').click();
    await page.waitForFunction(
        () => Boolean(gameManager.currentGame.runnersOnBase.first) && !gameManager.currentAtBat);
    await page.waitForTimeout(300);
    await dismiss(page, '#resumePlayBtn');
}

// ---- 検証 ----
async function expectState(page, expected) {
    const actual = await page.evaluate(() => {
        const game = gameManager.currentGame;
        const pitcher = game.players.home.find((p) => p.position === 'P' && p.isActive);
        return {
            outs: game.outs,
            screenOuts: document.querySelector('#outs').textContent.trim(),
            isTopHalf: game.isTopHalf,
            bases: ['first', 'second', 'third'].map((b) => Boolean(game.runnersOnBase[b])),
            order: gameManager.currentBattingOrder.away,
            pitcherOuts: pitcher?.stats.inningsPitched,
        };
    });
    const wanted = { ...expected, screenOuts: String(expected.outs) };
    assert.deepEqual(
        Object.fromEntries(Object.keys(wanted).map((key) => [key, actual[key]])),
        wanted,
    );
}
