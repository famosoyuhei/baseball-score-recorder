// All writes go through UI controls; evaluate is used only for assertions.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';
const port = Number(process.env.BASEBALL_APP_PORT || 4193);
const baseline = process.env.BASEBALL_BASELINE;
if (baseline && !/^[a-f0-9]{7,40}$/.test(baseline)) throw new Error('BASEBALL_BASELINE must be a commit hash');
const server = spawn(process.execPath, ['scripts/serve-static.mjs', '--port', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
await once(server.stdout, 'data');
const browser = await chromium.launch({ executablePath: process.env.BASEBALL_CHROMIUM_PATH || undefined });
let failed = 0;
async function dismiss(p, s) { if (await p.locator(s).isVisible()) { await p.locator(s).click(); await p.waitForTimeout(150); } }
async function settle(p) {
    await p.waitForTimeout(250);
    for (const s of ['.auto-apply', '#noAdditionalPlayBtn', '#resumePlayBtn']) await dismiss(p, s);
    await p.waitForTimeout(150);
}
async function start(p) {
    await p.goto(`http://127.0.0.1:${port}`);
    await p.locator('#startBtn').click();
    await p.locator('#homeTeam').fill('稚内');
    await p.locator('#awayTeam').fill('利尻');
    await p.locator('#recordingLevel').selectOption('batter');
    await p.locator('#playerDetailLevel').selectOption('standard');
    await p.locator('#recordingMode').selectOption('tv');
    await p.locator('#gameSetupForm button[type="submit"]').click();
    await p.locator('.player-name-input[data-team="away"][data-order="1"]').fill('白崎迅');
    await p.locator('.player-name-input[data-team="away"][data-order="2"]').fill('次打者');
    await p.locator('.team-tab[data-team="home"]').click();
    await p.locator('.position-select[data-team="home"][data-order="1"]').selectOption('P');
    await p.locator('#completePlayerSetup').click();
    await p.locator('#recordAtBat').waitFor();
}
async function record(p, result) {
    await dismiss(p, '#resultButtons .back-btn');
    if (result === 'single') {
        await p.locator('#resultButtons [data-key="hit"]').click();
        await p.locator('#resultButtons [data-result="single"]').click();
        await p.locator('#hitDirectionSelect').selectOption({ index: 1 });
        await p.locator('#confirmHitDirection').click();
    } else await p.locator(`#resultButtons [data-key="${result}"]`).click();
    await p.locator('#recordAtBat').click();
    await settle(p);
}
async function runner(p, result) {
    await p.locator('#runnerPlayButtons [data-play="steal"]').click();
    await p.locator('#runnerSelectionModal [data-base="first"]').click();
    await p.locator(`#runnerSelectionModal [data-result="${result}"]`).click();
    await p.locator('#confirmRunnerPlay').click();
    await p.waitForFunction(() => gameManager.journalTopLabelType() === 'baserunning' && !gameManager._pendingEntry);
    await p.waitForTimeout(200);
}
async function topSteal(p, success) {
    await p.locator('#resultButtons [data-key="steal"]').click();
    await p.locator('#stealModal [data-base="first"]').click();
    await p.locator(`#stealResultModal [data-result="${success ? 'success' : 'failure'}"]`).click();
    if (success) await p.locator('#noErrorBtn').click();
    await p.waitForTimeout(300);
}
async function strikeout(p) {
    await dismiss(p, '#resultButtons .back-btn');
    await p.locator('#resultButtons [data-key="out"]').click();
    await p.locator('#resultButtons [data-result="strikeout"]').click();
    await p.locator('#strikeoutDetailSelect').selectOption({ index: 1 });
    await p.locator('#confirmStrikeoutDetail').click();
    await p.locator('#recordAtBat').click(); await settle(p);
}
async function state(p) {
    return p.evaluate(async () => {
        const g = gameManager.currentGame;
        const abs = (await gameManager.getAllAtBats()).filter(a => a.result);
        return { runners: g.runnersOnBase, outs: g.outs, score: g.awayScore,
            hits: g.teamStats.away.hits, errors: g.teamStats.home.errors,
            order: gameManager.currentBattingOrder.away, count: abs.length,
            shownOuts: document.querySelector('#outsDisplay').textContent,
            shownScore: document.querySelector('#awayScore').textContent,
            shownBatter: document.querySelector('#currentBatterDisplay').textContent.trim(),
            players: g.players.away.map(p => ({ playerId: p.id, name: p.name, battingOrder: p.battingOrder })),
            earned: g.runnersEarnedStatus, responsible: g.runnersResponsiblePitcher };
    });
}
async function resume(p) {
    await p.locator('#saveGame').click();
    await p.reload();
    await p.locator('#loadGameBtn').click();
    await p.locator('.load-game-btn').first().click();
    await p.locator('#recordAtBat').waitFor();
    await p.waitForTimeout(200);
}
const cases = [
    ['1 catching error completes and persists the at-bat', async p => {
        // A strikeout gives one out; three dead-ball awards load the bases.
        await strikeout(p);
        for (let i = 0; i < 3; i++) await record(p, 'hit_by_pitch');
        const before = await state(p);
        await dismiss(p, '#resultButtons .back-btn');
        await p.locator('#resultButtons [data-key="error"]').click();
        await p.locator('[data-type="fielding_error"]').click();
        await p.locator('#regularErrorModal [data-position]').first().click();
        for (const [from, to] of [['third','home'], ['second','third'], ['first','second'], ['batter','first']]) {
            await p.locator(`.advancement-btn[data-from="${from}"][data-to="${to}"]`).click();
        }
        await p.locator('#confirmErrorAdvancementBtn').click(); await settle(p);
        const after = await state(p);
        assert.deepEqual([after.score, after.outs, after.hits, after.errors, after.count, after.order], [1,1,0,1,5,6]);
        assert.deepEqual([after.shownScore, after.shownOuts], ['1','1']);
        assert.ok(Object.values(after.runners).every(Boolean));
        assert.deepEqual(after.runners.third, before.runners.second);
        assert.deepEqual(after.runners.second, before.runners.first);
        assert.equal(after.earned.first, false);
        assert.equal(after.responsible.second, before.responsible.first);
        await resume(p); assert.deepEqual(await state(p), after);
    }],
    ['2 runner identity survives a steal and save/resume', async p => {
        await record(p, 'single');
        const first = await state(p);
        assert.deepEqual(first.runners.first, first.players[0]);
        await runner(p, 'steal_success');
        const stolen = await state(p);
        assert.deepEqual(stolen.runners.second, first.players[0]);
        assert.equal(stolen.responsible.second, first.responsible.first);
        assert.equal(stolen.earned.second, first.earned.first);
        await resume(p); assert.deepEqual(await state(p), stolen);
        await record(p, 'hit_by_pitch');
        const two = await state(p);
        assert.deepEqual(two.runners.first, two.players[1]);
        assert.deepEqual(two.runners.second, two.players[0]);
        assert.notEqual(two.runners.first.playerId, two.runners.second.playerId);
        // A subsequent runner play gets its own boundary, so undo cannot skip it.
        await p.locator('#resultButtons [data-key="balk"]').click(); await settle(p);
        assert.ok((await state(p)).runners.third);
        await p.locator('#undoLastRunnerPlayBtn').click(); await settle(p);
        assert.deepEqual(await state(p), two);
    }],
    ['3 undo only the last runner play', async p => {
        await record(p, 'single'); const before = await state(p);
        await topSteal(p, false);
        assert.equal((await state(p)).outs, 1);
        await p.locator('#undoLastRunnerPlayBtn').click(); await settle(p);
        assert.deepEqual(await state(p), before);
        await topSteal(p, true);
        const after = await state(p);
        assert.deepEqual([after.outs, after.hits, after.score, after.count, after.order], [0,1,0,1,2]);
        assert.deepEqual(after.runners.second, before.runners.first);
        assert.equal(after.runners.first, null);
        await resume(p); assert.deepEqual(await state(p), after);
        // Persisted journal remains available after resuming; at-bat undo keeps its meaning.
        await p.locator('#undoLastRunnerPlayBtn').click(); await settle(p);
        assert.deepEqual(await state(p), before);
        await runner(p, 'steal_failure');
        await p.locator('#undoLastRunnerPlayBtn').click(); await settle(p);
        assert.deepEqual(await state(p), before);
        await p.locator('#undoLastAtBatBtn').click(); await settle(p);
        const undone = await state(p);
        assert.deepEqual([undone.count, undone.hits, undone.order], [0,0,1]);
        assert.equal(await p.locator('#undoLastRunnerPlayBtn').isDisabled(), true);
    }],
    ['runner undo also restores a third-out inning change', async p => {
        await strikeout(p); await strikeout(p); await record(p, 'single');
        const before = await state(p);
        await topSteal(p, false);
        await p.waitForFunction(() => !gameManager.currentGame.isTopHalf);
        await p.locator('#undoLastRunnerPlayBtn').click(); await settle(p);
        assert.deepEqual(await state(p), before);
        await resume(p); assert.deepEqual(await state(p), before);
    }],
];
if (!baseline) cases.push(['v182 saved runners remain readable without becoming the next batter', async p => {
    const context = p.context();
    for (const file of ['app.js', 'data.js', 'game.js', 'i18n.js']) {
        const body = execFileSync('git', ['show', `25d724c:js/${file}`], { encoding: 'utf8' });
        await context.route(`**/js/${file}`, route => route.fulfill({ body, contentType: 'application/javascript' }));
    }
    await start(p); await record(p, 'single');
    assert.equal((await state(p)).runners.first, 'batter');
    for (const file of ['app.js', 'data.js', 'game.js', 'i18n.js']) await context.unroute(`**/js/${file}`);
    await resume(p);
    assert.equal((await state(p)).runners.first, 'batter');
    await record(p, 'hit_by_pitch');
    const after = await state(p);
    assert.equal(after.runners.second, 'batter', 'unknown legacy runner is preserved');
    assert.deepEqual(after.runners.first, after.players[1], 'new runner has the second player identity');
    await resume(p); assert.deepEqual(await state(p), after);
}]);
try {
    for (const [name, run] of cases) {
        const context = await browser.newContext({ locale: 'ja-JP', serviceWorkers: 'block' });
        if (baseline) {
            for (const file of ['app.js', 'data.js', 'game.js', 'i18n.js']) {
                const body = execFileSync('git', ['show', `${baseline}:js/${file}`], { encoding: 'utf8' });
                await context.route(`**/js/${file}`, route => route.fulfill({ body, contentType: 'application/javascript' }));
            }
        }
        const p = await context.newPage(); p.setDefaultTimeout(3000);
        p.on('dialog', d => d.accept());
        const errors = []; p.on('pageerror', e => errors.push(e.message));
        try { await start(p); await run(p); assert.deepEqual(errors, []); console.log(`PASS ${name}`); }
        catch (e) {
            failed++; console.error(`FAIL ${name}: ${e.message}\npage errors: ${errors.join('; ')}`);
            if (baseline && name.startsWith('3 ')) {
                await p.locator('#undoLastAtBatBtn').click(); await settle(p);
                const reverted = await state(p);
                assert.deepEqual([reverted.count, reverted.hits, reverted.order], [0,0,1]);
                console.log('BASELINE confirmed: existing at-bat undo also deletes the single and returns to batter 1');
            }
        }
        finally { await context.close(); }
    }
} finally { await browser.close(); server.kill(); }
if (failed) process.exitCode = 1;
