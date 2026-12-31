// 回帰テスト: 打席結果の確定前に保存したベンチ記録を再開できること（3S / 4B）。
// 再開後も同じ打席ID・同じ投球・正しいカウント表示を保持し、打席結果を1回だけ確定でき、
// 次打者が0B/0Sから記録できることを確認する。
// 実行: npm run test:bench-pre-result-resume
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const port = Number(process.env.BASEBALL_APP_PORT || 4291);
// playwright 同梱版のブラウザが無い環境では BASEBALL_CHROMIUM_PATH で指定できる
const executablePath = process.env.BASEBALL_CHROMIUM_PATH || undefined;
const serverScript = fileURLToPath(new URL('./serve-static.mjs', import.meta.url));

const scenarios = [
    {
        name: '3S: 三振の打席結果確定前に保存',
        sequence: ['ball', 'foul', 'strike_swinging', 'foul', 'ball', 'strike_swinging'],
        internal: [2, 3],
        count: '●●○-●●●',
        result: 'strikeout',
    },
    {
        name: '4B: 四球の打席結果確定前に保存',
        sequence: ['ball', 'ball', 'ball', 'ball'],
        internal: [4, 0],
        count: '●●●●-○○',
        result: 'walk',
    },
];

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
    for (const scenario of scenarios) {
        await runScenario(scenario);
        console.log(`PASS ${scenario.name}`);
    }
    for (const scenario of scenarios) {
        await runLiveDisplayScenario(scenario);
        console.log(`PASS live display (no reload): ${scenario.name}`);
    }
    console.log('PASS bench pre-result resume regression (2 scenarios + 2 live display)');
} finally {
    await browser?.close();
    server.kill();
}

// 内部カウントから期待される表示文字列（updateBenchDisplay と同じ規則）
function expectedCount(balls, strikes) {
    return '●'.repeat(balls) + '○'.repeat(Math.max(0, 3 - balls)) + '-'
        + '●'.repeat(strikes) + '○'.repeat(Math.max(0, 2 - strikes));
}

// 再読込なしで、投球ごと・打席結果確定ごとに表示が内部カウントと一致することを確認する
async function runLiveDisplayScenario(scenario) {
    const context = await browser.newContext({ locale: 'ja-JP', serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', async d => {
        if (d.message().includes('エラー')) errors.push(d.message());
        await d.accept();
    });
    try {
        await startBenchGame(page);
        for (let i = 0; i < scenario.sequence.length; i += 1) {
            await recordOne(page, scenario.sequence[i]);
            const s = await liveState(page);
            assert.equal(s.pitchCount, i + 1, `${scenario.name}: pitch ${i + 1} recorded once`);
            assert.equal(s.countText, expectedCount(s.internal[0], s.internal[1]),
                `${scenario.name}: display matches internal count after pitch ${i + 1} (${JSON.stringify(s)})`);
        }
        const pending = await liveState(page);
        assert.deepEqual(pending.internal, scenario.internal, `${scenario.name}: internal count before result`);
        assert.equal(pending.countText, scenario.count, `${scenario.name}: display keeps the pending count until result`);

        await finalizeAtBat(page, scenario.result);
        const next = await liveState(page);
        assert.equal(next.atBatCount, 1, `${scenario.name}: one at-bat recorded`);
        assert.deepEqual(next.internal, [0, 0], `${scenario.name}: next batter internal 0-0`);
        assert.equal(next.countText, '○○○-○○', `${scenario.name}: display resets to 0-0 without reload (${JSON.stringify(next)})`);
        assert.deepEqual(errors, [], `${scenario.name}: no page errors`);
    } finally {
        await context.close();
    }
}

// 1球を実UIで記録する（投球ハンドラ完了・ボールデッド再開まで待つ）
async function recordOne(page, result) {
    await page.waitForFunction(() => window.__pitchPending === 0);
    await page.locator(`.pitch-result-btn[data-result="${result}"]`).click();
    await page.locator('#recordPitch').click();
    await page.waitForFunction(() => window.__pitchPending === 0);
    const dead = await page.locator('#ballDeadBanner').evaluate(el => !el.classList.contains('ball-dead-banner--hidden'));
    if (dead) await page.locator('#resumePlayBtn').click();
}

async function liveState(page) {
    return page.evaluate(async () => {
        const gm = gameManager;
        const innings = await storage.getInningsByGame(gm.currentGame.id);
        const atBats = (await Promise.all(innings.map(i => storage.getAtBatsByInning(i.id)))).flat();
        return {
            internal: [gm.currentGame.balls, gm.currentGame.strikes],
            countText: document.getElementById('benchCount').textContent.trim(),
            pitchCount: gm.currentAtBat?.pitches.length ?? 0,
            atBatCount: atBats.length,
        };
    });
}

async function runScenario(scenario) {
    const context = await browser.newContext({ locale: 'ja-JP', serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', async d => {
        if (d.message().includes('エラー')) errors.push(d.message());
        await d.accept();
    });
    try {
        await startBenchGame(page);
        await recordSequence(page, scenario.sequence);
        const before = await snapshot(page);
        assert.equal(before.pending, false, `${scenario.name}: no pitch handler left running`);
        assert.ok(before.atBatId, `${scenario.name}: at-bat is open before the result`);
        // 保存前の内部カウント（ライブ入力中の表示は再読込時に更新されるため内部値で確認する）
        assert.deepEqual(before.internal, scenario.internal, `${scenario.name}: internal count before save`);
        assert.deepEqual(before.saved, scenario.sequence);

        const saved = page.waitForEvent('dialog');
        await page.locator('#saveGame').click();
        assert.match((await saved).message(), /試合を保存しました/);
        await page.reload();
        await page.locator('#loadGameBtn').click();
        await page.locator('.load-game-btn').first().click();
        await page.locator('#recordPitch').waitFor({state:'attached'});

        // 再開: 同じ打席ID・同じ6球・同じカウント表示が保持されること
        const resumed = await snapshot(page);
        assert.equal(resumed.atBatId, before.atBatId, 'resume keeps the same at-bat id');
        assert.equal(resumed.gameId, before.gameId, 'resume keeps the same game id');
        assert.deepEqual(resumed.saved, scenario.sequence, 'resume keeps every saved pitch');
        assert.deepEqual(resumed.pitchNumbers, scenario.sequence.map((_, i) => i + 1));
        assert.deepEqual(resumed.internal, scenario.internal, 'resume keeps the internal count');
        assert.equal(resumed.countText, scenario.count, `resume shows the pre-result count (${JSON.stringify(resumed)})`);

        // 打席結果を1回だけ確定する
        await finalizeAtBat(page, scenario.result);
        const finalized = await snapshot(page);
        assert.equal(finalized.atBatId, null, 'at-bat is closed after the result');
        assert.equal(finalized.atBatCount, 1, 'exactly one at-bat recorded');
        assert.deepEqual(finalized.saved, scenario.sequence, 'no duplicate pitch after finalizing');
        assert.deepEqual(finalized.internal, [0, 0], 'next batter internal count 0B/0S');

        // 再保存・再読込後も次打者の0B/0Sが保たれること
        const saved2 = page.waitForEvent('dialog');
        await page.locator('#saveGame').click();
        assert.match((await saved2).message(), /試合を保存しました/);
        await page.reload();
        await page.locator('#loadGameBtn').click();
        await page.locator('.load-game-btn').first().click();
        await page.locator('#recordPitch').waitFor({state:'attached'});
        const reloaded = await snapshot(page);
        assert.equal(reloaded.atBatCount, 1, 'reload keeps one at-bat');
        assert.equal(reloaded.countText, '○○○-○○', 'reload keeps next batter at 0B/0S');
        assert.deepEqual(errors, [], 'no page errors');
    } finally {
        await context.close();
    }
}

async function startBenchGame(page) {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator('#startBtn').click();
    await page.locator('#homeTeam').fill('ホーム');
    await page.locator('#awayTeam').fill('アウェイ');
    await page.locator('#recordingLevel').selectOption('pitch');
    await page.locator('#recordingMode').selectOption('bench');
    await page.locator('#gameSetupForm button[type="submit"]').click();
    const complete = page.locator('#completePlayerSetup');
    await complete.waitFor({ state: 'visible' });
    await complete.click();
    await page.locator('#recordPitch').waitFor({state:'attached'});
    // 投球ハンドラの完了を待つための観測（ロジックは変えない）
    await page.evaluate(() => {
        window.__pitchPending = 0;
        const original = app.recordPitchData;
        app.recordPitchData = async function (...args) {
            window.__pitchPending++;
            try { return await original.apply(this, args); } finally { window.__pitchPending--; }
        };
    });
}

async function recordSequence(page, sequence) {
    for (const result of sequence) {
        await page.waitForFunction(() => window.__pitchPending === 0);
        await page.locator(`.pitch-result-btn[data-result="${result}"]`).click();
        await page.locator('#recordPitch').click();
        await page.waitForFunction(() => window.__pitchPending === 0);
        // ボールデッド（4球目の四球など）で再開が必要な場合のみ再開する
        const dead = await page.locator('#ballDeadBanner').evaluate(el => !el.classList.contains('ball-dead-banner--hidden'));
        if (dead) await page.locator('#resumePlayBtn').click();
    }
}

// 打席結果を1回だけ確定する（ベンチ記録の結果ボタン）
async function finalizeAtBat(page, result) {
    await page.locator(`#atBatResultButtons [data-result="${result}"]`).click();
    await page.locator('#completeAtBat').click();
    await page.locator('#noAdditionalPlayBtn').click();
    await page.waitForFunction(() => !gameManager.currentAtBat);
}

async function snapshot(page) {
    return page.evaluate(async () => {
        const gm = gameManager;
        const ab = gm.currentAtBat;
        const innings = await storage.getInningsByGame(gm.currentGame.id);
        const atBats = (await Promise.all(innings.map(i => storage.getAtBatsByInning(i.id)))).flat();
        // 確定後は currentAtBat が無いので、直前の打席（最後の打席）の保存済み投球を見る
        const target = ab ?? atBats[atBats.length - 1];
        return {
            gameId: gm.currentGame.id,
            atBatId: ab?.id ?? null,
            atBatCount: atBats.length,
            pitchNumbers: ab?.pitches.map(p => p.pitchNumber) ?? [],
            saved: target ? (await storage.getPitchesByAtBat(target.id))
                .sort((a, b) => a.pitchNumber - b.pitchNumber)
                .map(p => p.result) : [],
            countText: document.getElementById('benchCount').textContent.trim(),
            internal: [gm.currentGame.balls, gm.currentGame.strikes],
            pending: window.__pitchPending !== 0,
        };
    });
}
