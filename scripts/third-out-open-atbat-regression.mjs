// 回帰テスト: 1球記録モードで打席途中の走者アウトが第3アウトになったとき、
// 打席が次の半イニングへ持ち越されず、取消で元の打席とカウントに戻ること。
// 実行: node scripts/third-out-open-atbat-regression.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const port = Number(process.env.BASEBALL_APP_PORT || 4188);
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

const cases = [
    ['盗塁死: 次の半イニングは新しい打席、取消で元の打席へ', () => baserunningCase('steal_failure', '盗塁死')],
    ['牽制死: 次の半イニングは新しい打席、取消で元の打席へ', () => baserunningCase('pickoff_out', '牽制死')],
    ['走者プレーモーダル経路 (executeRunnerPlay)', modalPathCase],
    ['ジャーナルが使えない場合の取消', legacyUndoCase],
];

let browser;
let page; // 実行中のケースのページ
let failed = 0;
try {
    browser = await chromium.launch({ executablePath });
    for (const [name, run] of cases) {
        try {
            await withGame(run);
            console.log(`PASS ${name}`);
        } catch (error) {
            failed += 1;
            console.log(`FAIL ${name}: ${error.message}`);
        }
    }
} finally {
    await browser?.close();
    server.kill();
}
process.exitCode = failed ? 1 : 0;

// 1回表2アウト一塁、4番打者がカウント1-0の状況を作ってケースを実行する
async function withGame(factory) {
    // 毎回まっさらなコンテキスト（利用者の試合データには触れない）
    const context = await browser.newContext({ locale: 'ja-JP', serviceWorkers: 'block' });
    page = await context.newPage();
    page.setDefaultTimeout(5000);
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    try {
        await startPitchGame();
        await strikeout();
        await strikeout();
        await hitByPitch();
        await recordPitch('ball');
        await page.locator('#yesAdditionalPlayBtn').click();
        await factory();
        assert.deepEqual(pageErrors, [], 'ページ内エラー');
    } finally {
        await context.close();
    }
}

async function baserunningCase(playType, playLabel) {
    const before = await readState();
    assert.deepEqual(
        pick(before, ['isTopHalf', 'outs', 'balls', 'strikes', 'atBatPitches']),
        { isTopHalf: true, outs: 2, balls: 1, strikes: 0, atBatPitches: 1 },
        'プレー前の状況',
    );

    await runnerPlay(playType, 'first');
    await assertFreshHalf();
    assert.equal(await page.locator('#pitchHistoryList .pitch-item').count(), 0, '投球一覧は空');
    const interrupted = await readAtBat(before.atBatId);
    assert.deepEqual(
        pick(interrupted, ['interrupted', 'result', 'inningId', 'pitchCount']),
        { interrupted: true, result: null, inningId: before.inningId, pitchCount: 1 },
        '中断した打席の保存内容',
    );

    await assertNextPitchStartsNewAtBat(before);

    // 裏の1球 → 盗塁死の順に取り消す
    await undo('ボール');
    await undo(playLabel);
    assert.deepEqual(await readState(), before, '取消後');
    assert.equal((await readAtBat(before.atBatId)).interrupted, undefined, '取消後は中断扱いでない');

    // もう一度第3アウトにして裏を終えると、中断した打者から2回表が始まる
    await runnerPlay(playType, 'first');
    await assertFreshHalf();
    for (let i = 0; i < 3; i += 1) await strikeout();

    // 打席履歴に中断した打席が混ざらず、一覧も開ける
    await page.evaluate(() => app.showAtBatHistory());
    await page.locator('.at-bat-history-item').first().waitFor();
    const listed = await page.locator('.at-bat-history-item').evaluateAll(
        (items) => items.map((item) => Number(item.dataset.atBatId)));
    assert.equal(listed.length, 6, '打席履歴は完了した打席だけ');
    assert.ok(!listed.includes(before.atBatId), '打席履歴に中断した打席がない');
    await page.locator('.at-bat-history-modal .close-modal').click();

    await recordPitch('ball');
    const secondInning = await readState();
    assert.deepEqual(
        pick(secondInning, ['inning', 'isTopHalf', 'balls', 'atBatPitches', 'atBatOrder']),
        { inning: 2, isTopHalf: true, balls: 1, atBatPitches: 1, atBatOrder: before.atBatOrder },
        '2回表の先頭打者',
    );
    assert.notEqual(secondInning.atBatId, before.atBatId, '2回表は新しい打席');
}

async function modalPathCase() {
    const before = await readState();
    await page.evaluate(() => app.executeRunnerPlay('steal', 'first', 'steal_failure'));
    // この経路は打者ごと記録の画面用で球数表示を再描画しないため、内部状態を確認する
    await assertFreshHalf({ screen: false });
    await assertNextPitchStartsNewAtBat(before);
}

async function legacyUndoCase() {
    const before = await readState();
    await runnerPlay('steal_failure', 'first');
    await assertFreshHalf();

    // 再読み込みなどでジャーナルが無い状態を模し、スナップショット方式の取消を通す
    await page.evaluate(() => gameManager._journalReset());
    await undo('盗塁死');
    assert.deepEqual(await readState(), before, '取消後');
    assert.equal((await readAtBat(before.atBatId)).interrupted, undefined, '取消後は中断扱いでない');

    await undo('ボール');
    assert.deepEqual(
        pick(await readState(), ['balls', 'atBatPitches', 'atBatId']),
        { balls: 0, atBatPitches: 0, atBatId: before.atBatId },
        '続けて前の球も取り消せる',
    );
}

async function assertFreshHalf({ screen = true } = {}) {
    await page.waitForFunction(() => gameManager.currentGame.isTopHalf === false);
    const expected = { isTopHalf: false, outs: 0, balls: 0, strikes: 0, atBatId: null };
    if (screen) Object.assign(expected, { screenBalls: '0', screenStrikes: '0' });
    assert.deepEqual(pick(await readState(), Object.keys(expected)), expected, '第3アウト直後');
}

async function assertNextPitchStartsNewAtBat(before) {
    await recordPitch('ball');
    const next = await readState();
    assert.deepEqual(
        pick(next, ['balls', 'strikes', 'atBatPitches']),
        { balls: 1, strikes: 0, atBatPitches: 1 },
        '裏の1球目',
    );
    assert.notEqual(next.atBatId, before.atBatId, '裏は新しい打席');
    assert.equal(next.atBatInningId, next.inningId, '打席は現在のイニングのもの');
}

async function startPitchGame() {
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

async function recordPitch(result) {
    const count = await page.evaluate(() => gameManager.journalTopSeq() || 0);
    await page.locator(`.pitch-result-btn[data-result="${result}"]`).click();
    await page.locator('#recordPitch').click();
    await page.waitForFunction((seq) => (gameManager.journalTopSeq() || 0) > seq, count);
}

async function strikeout() {
    const outs = await page.evaluate(() => gameManager.currentGame.outs);
    const isTopHalf = await page.evaluate(() => gameManager.currentGame.isTopHalf);
    for (let i = 0; i < 3; i += 1) await recordPitch('strike_looking');
    await page.locator('#atBatResultButtons [data-result="strikeout"]').click();
    await page.locator('#completeAtBat').click();
    await page.locator('#noAdditionalPlayBtn').click();
    await page.waitForFunction(([n, top]) => {
        const game = gameManager.currentGame;
        const advanced = n === 2 ? game.isTopHalf !== top : game.outs === n + 1;
        return advanced && !gameManager.currentAtBat;
    }, [outs, isTopHalf]);
}

async function hitByPitch() {
    await page.locator('.pitch-result-btn[data-result="hit_by_pitch"]').click();
    await page.locator('#recordPitch').click();
    await page.waitForFunction(
        () => Boolean(gameManager.currentGame.runnersOnBase.first) && !gameManager.currentAtBat);
    const resume = page.locator('#resumePlayBtn');
    if (await resume.isVisible()) await resume.click();
}

async function runnerPlay(playType, base) {
    // 取消後はパネルが開いたまま、打席の区切りの後は閉じている
    const select = page.locator('#runnerSelect');
    if (!(await select.isVisible())) await page.locator('#yesAdditionalPlayBtn').click();
    await select.selectOption(base);
    await page.locator(`.baserunning-btn[data-play="${playType}"]`).click();
    await page.locator('#recordBaserunningPlay').click();
    // ハンドラは画面更新の後に選択状態を解除する
    await page.waitForFunction(() => !document.querySelector('.baserunning-btn.selected'));
}

async function undo(label) {
    const button = page.locator('#undoLastPitch');
    assert.equal((await button.textContent()).trim(), `取消: ${label}`, '取消ボタンの表示');
    await button.click();
    await page.waitForFunction((text) => {
        return document.querySelector('#undoLastPitch').textContent.trim() !== text;
    }, `取消: ${label}`);
}

async function readState() {
    return page.evaluate(() => {
        const game = gameManager.currentGame;
        const atBat = gameManager.currentAtBat;
        const text = (selector) => document.querySelector(selector).textContent.replace(/\s+/g, ' ').trim();
        return {
            screenBalls: text('#ballCountLarge'),
            screenStrikes: text('#strikeCountLarge'),
            inning: game.currentInning,
            inningId: gameManager.currentInning.id,
            isTopHalf: game.isTopHalf,
            outs: game.outs,
            balls: game.balls,
            strikes: game.strikes,
            bases: ['first', 'second', 'third'].map((b) => Boolean(game.runnersOnBase[b])),
            battingOrder: { ...gameManager.currentBattingOrder },
            atBatId: atBat?.id ?? null,
            atBatInningId: atBat?.inningId ?? null,
            atBatOrder: atBat?.battingOrder ?? null,
            atBatPitches: atBat?.pitches.length ?? 0,
        };
    });
}

async function readAtBat(id) {
    return page.evaluate(async (atBatId) => {
        const record = await storage.getData('atBats', atBatId);
        const pitches = await storage.getPitchesByAtBat(atBatId);
        return { ...record, pitchCount: pitches.length };
    }, id);
}

function pick(object, keys) {
    return Object.fromEntries(keys.map((key) => [key, object[key]]));
}
