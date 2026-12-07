// 回帰テスト: 走者の守備妨害（フェア打球に触れる・守備を妨害・併殺阻止妨害）は
// 妨害走者がアウトになり、打者の結果とともに打席が記録されて打順が進み、
// 第3アウトで半イニングが切り替わること。
// 実行: npm run test:runner-interference
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const port = Number(process.env.BASEBALL_APP_PORT || 4190);
// playwright 同梱版のブラウザが無い環境では BASEBALL_CHROMIUM_PATH で指定できる
const executablePath = process.env.BASEBALL_CHROMIUM_PATH || undefined;
const serverScript = fileURLToPath(new URL('./serve-static.mjs', import.meta.url));

const EMPTY = [false, false, false];
const FIRST = [true, false, false];
const FIRST_SECOND = [true, true, false];
const FIRST_THIRD = [true, false, true];

const cases = [];
const test = (name, run) => cases.push({ name, run });

// ---- 走者の守備妨害（打者は一塁へ） ----
for (const type of ['runner_touches_fair_ball', 'runner_interferes_fielder']) {
    for (const [judgment, result] of [['#judgmentNoHit', 'fielders_choice'], ['#judgmentHit', 'single']]) {
        test(`${type} → ${result}: 走者一塁。走者アウト、打者一塁、打順が進む`, async (page) => {
            await hitByPitch(page);
            await runnerInterference(page, type, 'first', judgment);
            await expectState(page, {
                outs: 1, isTopHalf: true, bases: FIRST, order: 3,
                results: ['hit_by_pitch', result],
                hits: result === 'single' ? 1 : 0,
            });
        });

        test(`${type} → ${result}: 第3アウトで半イニングが切り替わる`, async (page) => {
            await addOut(page);
            await addOut(page);
            await hitByPitch(page);
            await runnerInterference(page, type, 'first', judgment);
            await expectState(page, {
                outs: 0, isTopHalf: false, bases: EMPTY, order: 3,
                results: ['hit_by_pitch', result],
            });
        });
    }
}

test('二塁走者が妨害: 一塁走者は二塁へ押し出される', async (page) => {
    await hitByPitch(page);
    await hitByPitch(page);
    await runnerInterference(page, 'runner_touches_fair_ball', 'second', '#judgmentNoHit');
    await expectState(page, { outs: 1, bases: FIRST_SECOND, order: 4 });
});

test('三塁走者が妨害（満塁）: 一・二塁走者は押し出され、得点しない', async (page) => {
    await hitByPitch(page);
    await hitByPitch(page);
    await hitByPitch(page);
    await runnerInterference(page, 'runner_interferes_fielder', 'third', '#judgmentNoHit');
    await expectState(page, { outs: 1, bases: [true, true, true], order: 5, awayScore: 0 });
});

test('一塁走者が妨害（一・三塁相当の満塁）: 他の走者は元の塁のまま', async (page) => {
    await hitByPitch(page);
    await hitByPitch(page);
    await hitByPitch(page);
    await runnerInterference(page, 'runner_touches_fair_ball', 'first', '#judgmentNoHit');
    await expectState(page, { outs: 1, bases: [true, true, true], order: 5, awayScore: 0 });
});

test('走者の守備妨害の次の打席に妨害が持ち越されない', async (page) => {
    await hitByPitch(page);
    await runnerInterference(page, 'runner_touches_fair_ball', 'first', '#judgmentNoHit');
    await hitByPitch(page);
    await expectState(page, { outs: 1, bases: FIRST_SECOND, order: 4 });
});

test('走者の守備妨害を1回戻すと、妨害前の状態に戻る', async (page) => {
    await hitByPitch(page);
    await runnerInterference(page, 'runner_touches_fair_ball', 'first', '#judgmentNoHit');
    await page.evaluate(() => app.undoLastAtBat());
    await page.waitForTimeout(500);
    await expectState(page, { outs: 0, bases: FIRST, order: 2, results: ['hit_by_pitch'] });
});

// ---- 安打の打球方向で「走者の守備妨害」を選ぶ経路 ----
test('単打の打球方向で走者の守備妨害を選んで記録する', async (page) => {
    await hitByPitch(page);
    await dismiss(page, '#resultButtons .back-btn');
    await page.locator('#resultButtons .category-btn[data-key="hit"]').click();
    await page.locator('#resultButtons [data-result="single"]').click();
    await page.locator('#hitDirectionSelect').selectOption('runner_interference');
    await page.locator('#confirmHitDirection').click();
    await page.locator('#interferingRunnerSelect').selectOption('first');
    await page.locator('#confirmInterference').click();
    await page.locator('#recordAtBat').click();
    await settle(page);
    await expectState(page, {
        outs: 1, isTopHalf: true, bases: FIRST, order: 3,
        results: ['hit_by_pitch', 'single'], hits: 1,
    });
});

// ---- 併殺阻止妨害（走者と打者走者の両方アウト） ----
test('併殺阻止妨害 走者一塁: 2アウト、打席を記録して打順が進む', async (page) => {
    await hitByPitch(page);
    await doublePlayInterference(page, 'first');
    await expectState(page, {
        outs: 2, isTopHalf: true, bases: EMPTY, order: 3,
        results: ['hit_by_pitch', 'offensive_interference'],
    });
});

test('併殺阻止妨害 走者一・三塁: 妨害していない走者は元の塁のまま', async (page) => {
    await hitByPitch(page);
    await hitByPitch(page);
    await hitByPitch(page);
    await doublePlayInterference(page, 'second');
    await expectState(page, { outs: 2, bases: FIRST_THIRD, order: 5, awayScore: 0 });
});

test('併殺阻止妨害 一死: 第3アウトで半イニングが切り替わる', async (page) => {
    await addOut(page);
    await hitByPitch(page);
    await doublePlayInterference(page, 'first');
    await expectState(page, { outs: 0, isTopHalf: false, bases: EMPTY, order: 3 });
});

test('併殺阻止妨害 二死: 3アウトで打ち切り', async (page) => {
    await addOut(page);
    await addOut(page);
    await hitByPitch(page);
    await doublePlayInterference(page, 'first');
    await expectState(page, { outs: 0, isTopHalf: false, bases: EMPTY, order: 3 });
});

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
    for (const { name, run } of cases) {
        // 毎回まっさらなコンテキスト（利用者の試合データには触れない）
        const context = await browser.newContext({ locale: 'ja-JP', serviceWorkers: 'block' });
        try {
            const page = await context.newPage();
            page.setDefaultTimeout(5000);
            const pageErrors = [];
            page.on('pageerror', (error) => pageErrors.push(error.message));
            page.on('dialog', (dialog) => dialog.accept());
            await startGame(page);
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
async function startGame(page) {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator('#startBtn').click();
    await page.locator('#homeTeam').fill('ホーム');
    await page.locator('#awayTeam').fill('アウェイ');
    await page.locator('#recordingLevel').selectOption('batter');
    await page.locator('#playerDetailLevel').selectOption('basic');
    await page.locator('#recordingMode').selectOption('tv');
    await page.locator('#gameSetupForm button[type="submit"]').click();
    await page.locator('#completePlayerSetup').click();
    await page.locator('#resultButtons').waitFor();
}

async function chooseInterference(page, type, base) {
    await dismiss(page, '#resultButtons .back-btn');
    await page.locator('#resultButtons .category-btn[data-key="offensive_interference"]').click();
    await page.locator(`.interference-type-btn[data-type="${type}"]`).click();
    await page.locator(`#interferingRunnerModal [data-base="${base}"]`).click();
    await page.waitForTimeout(300);
}

async function runnerInterference(page, type, base, judgment) {
    await chooseInterference(page, type, base);
    await page.locator(judgment).click();
    if (judgment === '#judgmentHit') {
        await page.locator('#hitDirectionSelect').selectOption({ index: 1 });
        await page.locator('#confirmHitDirection').click();
    }
    await settle(page);
}

async function doublePlayInterference(page, base) {
    await chooseInterference(page, 'double_play_interference', base);
    await settle(page);
}

// 先行するアウトは状態を直接作る
async function addOut(page) {
    await page.evaluate(() => {
        gameManager.currentGame.outs += 1;
        app.updateGameDisplay();
    });
}

async function hitByPitch(page) {
    await dismiss(page, '#resultButtons .back-btn');
    await page.locator('#resultButtons .category-btn[data-key="hit_by_pitch"]').click();
    await page.locator('#recordAtBat').click();
    await settle(page);
}

// 打席完了後に出る追加プレー確認・ボールデッド案内を閉じる
async function settle(page) {
    await page.waitForTimeout(400);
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

// ---- 検証 ----
async function expectState(page, expected) {
    const actual = await page.evaluate(async () => {
        const game = gameManager.currentGame;
        const pitcher = game.players.home.find((p) => p.position === 'P' && p.isActive);
        return {
            outs: game.outs,
            screenOuts: document.querySelector('#outs').textContent.trim(),
            isTopHalf: game.isTopHalf,
            bases: ['first', 'second', 'third'].map((b) => Boolean(game.runnersOnBase[b])),
            order: gameManager.currentBattingOrder.away,
            awayScore: game.awayScore,
            hits: game.teamStats.away.hits,
            pitcherOuts: pitcher?.stats.inningsPitched,
            results: (await gameManager.getAllAtBats()).map((a) => a.result),
        };
    });
    const wanted = 'outs' in expected ? { ...expected, screenOuts: String(expected.outs) } : expected;
    assert.deepEqual(
        Object.fromEntries(Object.keys(wanted).map((key) => [key, actual[key]])),
        wanted,
    );
}
