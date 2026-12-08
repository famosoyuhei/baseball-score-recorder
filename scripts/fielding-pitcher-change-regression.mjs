// All writes go through UI controls; evaluate is used only for assertions.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';
const port = Number(process.env.BASEBALL_APP_PORT || 4194);
const server = spawn(process.execPath, ['scripts/serve-static.mjs', '--port', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
await once(server.stdout, 'data');
const browser = await chromium.launch({ executablePath: process.env.BASEBALL_CHROMIUM_PATH || undefined });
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
    await p.locator('.player-name-input[data-team="home"][data-order="1"]').fill('瀬川 柊平');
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
async function strikeout(p) {
    await dismiss(p, '#resultButtons .back-btn');
    await p.locator('#resultButtons [data-key="out"]').click();
    await p.locator('#resultButtons [data-result="strikeout"]').click();
    await p.locator('#strikeoutDetailSelect').selectOption({ index: 1 });
    await p.locator('#confirmStrikeoutDetail').click();
    await p.locator('#recordAtBat').click(); await settle(p);
}
async function resume(p) {
    await p.locator('#saveGame').click();
    await p.reload();
    await p.locator('#loadGameBtn').click();
    await p.locator('.load-game-btn').first().click();
    await p.locator('#recordAtBat').waitFor();
    await p.waitForTimeout(200);
}

async function snapshot(p) {
    return p.evaluate(async () => ({game: gameManager.currentGame.toJSON(), inning: gameManager.currentInning.toJSON(), abs: (await gameManager.getAllAtBats()).filter(a => a.result)}));
}
try {
    const context = await browser.newContext({locale:'ja-JP', serviceWorkers:'block'});
    const p = await context.newPage(); p.setDefaultTimeout(5000); const dialogs=[]; p.on('dialog', d => { dialogs.push(d.message()); return d.accept(); });
    await start(p);
    for (let i=0; i<30; i++) await strikeout(p);
    assert.equal((await snapshot(p)).game.currentInning, 6);
    assert.equal((await snapshot(p)).game.isTopHalf, true);
    assert.equal((await snapshot(p)).game.dhRule, false);
    await record(p, 'hit_by_pitch');
    const before = await snapshot(p);
    const old = before.game.players.home.find(x=>x.position==='P' && x.isActive);
    await p.locator('#playerSubstitution').click();
    await p.locator('.sub-tab[data-type="fielding"]').click();
    await p.locator('.fielding-tab[data-field-type="player-change"]').click();
    const row=p.locator('#fieldingPlayerChangeArea .change-item').filter({hasText:'瀬川 柊平'});
    await row.locator('.change-checkbox').check();
    await row.locator('.new-player-name').fill('千歳 涼真');
    await p.locator('#executeSubstitution').click();
    await p.locator('.substitution-modal').waitFor({state:'detached'});
    const after=await snapshot(p);
    const fresh=after.game.players.home.find(x=>x.name==='千歳 涼真');
    assert.ok(fresh); assert.notEqual(fresh.id,old.id,'relief pitcher must have a separate player ID');
    assert.deepEqual(after.game.players.home.filter(x=>x.position==='P' && x.isActive).map(x=>x.id),[fresh.id]);
    assert.equal(fresh.battingOrder,old.battingOrder);
    const retired=after.game.players.home.find(x=>x.id===old.id);
    assert.equal(retired.name,old.name); assert.equal(retired.isActive,false); assert.deepEqual(retired.stats,old.stats);
    assert.deepEqual(after.abs,before.abs);
    for(const key of ['outs','runnersOnBase','runnersResponsiblePitcher','homeScore','awayScore','currentInning','isTopHalf']) assert.deepEqual(after.game[key],before.game[key],key);
    assert.equal(after.inning.pitcherStints.at(-1).pitcherId,fresh.id);
    await record(p,'hit_by_pitch');
    const next=await snapshot(p);
    assert.equal(next.game.currentPitcher.playerId,fresh.id);
    assert.equal(next.game.runnersResponsiblePitcher.first,fresh.id);
    assert.equal(next.game.runnersResponsiblePitcher.second,old.id);
    assert.equal(next.game.players.home.find(x=>x.id===fresh.id).stats.hitByPitchAllowed,1);
    await resume(p);
    const loaded=await snapshot(p);
    assert.deepEqual(loaded.abs,next.abs);
    assert.deepEqual(loaded.inning,next.inning);
    for (const key of ['players','currentPitcher','runnersOnBase','runnersResponsiblePitcher','outs','homeScore','awayScore','currentInning','isTopHalf']) assert.deepEqual(loaded.game[key],next.game[key],key);
    // A stale selection of the retired pitcher must fail, leaving the modal open.
    await p.locator('#playerSubstitution').click();
    await p.locator('.sub-tab[data-type="fielding"]').click();
    await p.locator('.fielding-tab[data-field-type="player-change"]').click();
    const stale=p.locator('#fieldingPlayerChangeArea .change-item').filter({hasText:'瀬川 柊平'});
    await stale.locator('.change-checkbox').check();
    await stale.locator('.new-player-name').fill('登録不可');
    dialogs.length=0;
    await p.locator('#executeSubstitution').click();
    await p.waitForTimeout(250);
    assert.equal(dialogs.length,1);
    assert.ok(dialogs[0].includes('交代する出場中の選手を確認できません。'));
    assert.ok(!dialogs[0].includes('選手交代を実行しました'));
    assert.equal(await p.locator('.substitution-modal').isVisible(),true);
    assert.deepEqual((await snapshot(p)).game.players,loaded.game.players);
    console.log('PASS sixth-inning UI pitching substitution, runner responsibility, history and save/resume');
} finally { await browser.close(); server.kill(); }
