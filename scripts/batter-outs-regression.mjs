// 回帰テスト: 打者アウトの打席結果（ポップ・ファウルフライ・インフィールドフライ・反則打球・
// 打者走者の守備妨害）はアウトが1つだけ増え、第3アウトで半イニングが切り替わること。
// 実行: npm run test:batter-outs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const port = Number(process.env.BASEBALL_APP_PORT || 4189);
// playwright 同梱版のブラウザが無い環境では BASEBALL_CHROMIUM_PATH で指定できる
const executablePath = process.env.BASEBALL_CHROMIUM_PATH || undefined;
const serverScript = fileURLToPath(new URL('./serve-static.mjs', import.meta.url));

const EMPTY = [false, false, false];
const FIRST = [true, false, false];
const FIRST_SECOND = [true, true, false];

const cases = [];
const test = (name, level, run) => cases.push({ name, level, run });

// ---- 1球記録: ポップアウト・ファウルアウト ----
for (const result of ['popout', 'foulout']) {
    test(`1球 ${result}: アウトが1つ増える`, 'pitch', async (page) => {
        await pitchFairBall(page, result);
        await expectState(page, { outs: 1, isTopHalf: true, bases: EMPTY, order: 2, pitcherOuts: 1 });
    });

    test(`1球 ${result}: 第3アウトで半イニングが切り替わる`, 'pitch', async (page) => {
        for (let i = 0; i < 3; i += 1) await pitchFairBall(page, result);
        await expectState(page, { outs: 0, isTopHalf: false, bases: EMPTY, pitcherOuts: 3 });
    });

    for (const button of ['.apply-advancement', '.auto-apply']) {
        test(`1球 ${result} 走者一塁 ${button}: +1だけで走者は残る`, 'pitch', async (page) => {
            await hitByPitch(page);
            const seen = await pitchFairBall(page, result, { button });
            assert.equal(seen.runnerModal, true, '走者調整モーダルが出る');
            await expectState(page, { outs: 1, isTopHalf: true, bases: FIRST, pitcherOuts: 1 });
        });

        test(`1球 ${result} 二死走者一塁 ${button}: 半イニングが切り替わる`, 'pitch', async (page) => {
            await pitchFairBall(page, result);
            await pitchFairBall(page, result);
            await hitByPitch(page);
            await pitchFairBall(page, result, { button });
            await expectState(page, { outs: 0, isTopHalf: false, bases: EMPTY, pitcherOuts: 3 });
        });
    }
}

// ---- 1球記録: インフィールドフライ（無死・一死で一・二塁のときだけ選べる） ----
for (const button of ['.apply-advancement', '.auto-apply']) {
    test(`1球 infield_fly ${button}: +1だけで走者は残る`, 'pitch', async (page) => {
        await hitByPitch(page);
        await hitByPitch(page);
        await pitchFairBall(page, 'infield_fly', { button });
        await expectState(page, { outs: 1, isTopHalf: true, bases: FIRST_SECOND, pitcherOuts: 1 });
    });
}

test('1球 infield_fly 一死で走者もアウト: 半イニングが切り替わる', 'pitch', async (page) => {
    await pitchFairBall(page, 'popout');
    await hitByPitch(page);
    await hitByPitch(page);
    await pitchFairBall(page, 'infield_fly', { runners: { second: 'out' } });
    await expectState(page, { outs: 0, isTopHalf: false, bases: EMPTY });
});

// ---- 打者ごと記録: 反則打球 ----
test('打者 反則打球: アウトが1つ増える', 'batter', async (page) => {
    await batterIllegalBattedBall(page);
    await expectState(page, { outs: 1, isTopHalf: true, bases: EMPTY, order: 2 });
});

test('打者 反則打球 走者一塁: ボールデッドなので走者調整なしで+1', 'batter', async (page) => {
    await batterHitByPitch(page);
    const seen = await batterIllegalBattedBall(page);
    assert.equal(seen.runnerModal, false, '走者調整モーダルは出ない');
    await expectState(page, { outs: 1, isTopHalf: true, bases: FIRST, order: 3 });
});

test('打者 反則打球: 第3アウトで半イニングが切り替わる', 'batter', async (page) => {
    for (let i = 0; i < 3; i += 1) await batterIllegalBattedBall(page);
    await expectState(page, { outs: 0, isTopHalf: false, bases: EMPTY });
});

// ---- 打者ごと記録: 打者走者の守備妨害 ----
for (const type of ['batter_runner_touches_ball', 'batter_runner_interferes', 'three_foot_lane_violation']) {
    test(`打者 守備妨害(${type}) 走者一塁: +1して打順が進む`, 'batter', async (page) => {
        await batterHitByPitch(page);
        await batterInterference(page, type);
        await expectState(page, { outs: 1, isTopHalf: true, bases: FIRST, order: 3 });
        const recorded = await page.evaluate(async () => (await gameManager.getAllAtBats()).map((a) => a.result));
        assert.deepEqual(recorded, ['hit_by_pitch', 'offensive_interference'], '打席が記録される');
    });

    test(`打者 守備妨害(${type}): 第3アウトで半イニングが切り替わる`, 'batter', async (page) => {
        for (let i = 0; i < 3; i += 1) await batterInterference(page, type);
        await expectState(page, { outs: 0, isTopHalf: false, bases: EMPTY, order: 4 });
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

// 「フェア（打球）」を投げて打席結果を選ぶ
async function pitchFairBall(page, result, options = {}) {
    await page.locator('.pitch-result-btn[data-result="hit"]').click();
    await page.locator('#recordPitch').click();
    await page.locator(`#atBatResultButtons [data-result="${result}"]`).click();
    await page.locator('#completeAtBat').click();
    return finishAtBat(page, options);
}

async function batterIllegalBattedBall(page) {
    await dismiss(page, '#resultButtons .back-btn');
    await page.locator('#resultButtons .category-btn', { hasText: '凡退' }).click();
    await page.locator('#resultButtons [data-result="illegal_batted_ball"]').click();
    await page.locator('#recordAtBat').click();
    return finishAtBat(page);
}

async function batterInterference(page, type) {
    await dismiss(page, '#resultButtons .back-btn');
    await page.locator('#resultButtons .category-btn[data-key="offensive_interference"]').click();
    await page.locator(`.interference-type-btn[data-type="${type}"]`).click();
    await page.waitForTimeout(300);
}

async function batterHitByPitch(page) {
    await dismiss(page, '#resultButtons .back-btn');
    await page.locator('#resultButtons .category-btn[data-key="hit_by_pitch"]').click();
    await page.locator('#recordAtBat').click();
    await finishAtBat(page);
}

// 打席完了後に出る走者調整・追加プレー確認・ボールデッド案内を順に処理する
async function finishAtBat(page, { button = '.apply-advancement', runners = {} } = {}) {
    const seen = { runnerModal: false };
    await page.waitForTimeout(300);
    if (await page.locator('.runner-modal').isVisible()) {
        seen.runnerModal = true;
        for (const [base, value] of Object.entries(runners)) {
            await page.locator(`.runner-modal #${base}-runner-result`).selectOption(value);
        }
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
    const seq = await page.evaluate(() => gameManager.journalTopSeq() || 0);
    await page.locator('.pitch-result-btn[data-result="hit_by_pitch"]').click();
    await page.locator('#recordPitch').click();
    await page.waitForFunction(
        (n) => (gameManager.journalTopSeq() || 0) > n && !gameManager.currentAtBat, seq);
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
