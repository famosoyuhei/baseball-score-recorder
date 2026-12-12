// All game inputs use real UI controls. evaluate is read-only; storageState
// forks snapshots produced by those controls, never fabricated game records.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const baseline = process.env.BASEBALL_BASELINE;
if (baseline && !/^[a-f0-9]{7,40}$/.test(baseline)) throw Error('Invalid baseline');
const port = 4198;
await mkdir('test-results/walkoff', { recursive: true });
const server = spawn(process.execPath, ['scripts/serve-static.mjs', '--port', String(port)], { stdio: ['ignore','pipe','inherit'] });
await once(server.stdout, 'data');
const browser = await chromium.launch();
// Optional reuse is only of snapshots generated below by UI actions.
const fixturePath = 'test-results/walkoff/ui-snapshots.json';
const snapshots = process.env.BASEBALL_WALKOFF_REUSE
    ? JSON.parse(await readFile(fixturePath, 'utf8')) : {};
async function context(state) {
    const c = await browser.newContext({ locale: 'ja-JP', serviceWorkers: 'block', storageState: state });
    if (baseline) for (const file of ['app.js','game.js','data.js','i18n.js']) {
        const body = execFileSync('git', ['show', `${baseline}:js/${file}`], { encoding: 'utf8', maxBuffer: 4e6 });
        await c.route(`**/js/${file}`, r => r.fulfill({ body, contentType: 'application/javascript' }));
    }
    const p = await c.newPage(); p.setDefaultTimeout(7000); p.on('dialog', d => d.accept());
    p.on('pageerror', e => { throw e; });
    await p.goto(`http://127.0.0.1:${port}`);
    return [c,p];
}
async function click(p,s) { await p.locator(s).click(); }
async function settle(p) {
    for (const s of ['.auto-apply','#noAdditionalPlayBtn','#resumePlayBtn'])
        if (await p.locator(s).isVisible()) await click(p,s);
    await p.waitForFunction(() => !gameManager._pendingEntry);
}
async function state(p) {
    return p.evaluate(async () => {
        const g = gameManager.currentGame;
        const abs = (await gameManager.getAllAtBats()).filter(a => a.result);
        return { game: g.toJSON(), order: {...gameManager.currentBattingOrder}, abs,
            pitches: await Promise.all(abs.map(a => storage.getPitchesByAtBat(a.id))),
            saved: await storage.loadGame(g.id) };
    });
}
async function pitch(p,result) {
    const seq = await p.evaluate(() => gameManager.journalTopSeq() || 0);
    await click(p, `.pitch-result-btn[data-result="${result}"]`); await click(p,'#recordPitch');
    await p.waitForFunction(n => (gameManager.journalTopSeq() || 0) > n,seq);
    await settle(p);
}
async function result(p,r) {
    const n = await p.evaluate(() => gameManager.getAllAtBats().then(a => a.filter(x => x.result).length));
    if (r === 'strikeout') for (let i=0;i<3;i++) await pitch(p,'strike_looking');
    else await pitch(p,'hit');
    await click(p,`#atBatResultButtons [data-result="${r}"]`); await click(p,'#completeAtBat');
    if (r === 'homerun') await click(p,'#fenceOverYesBtn');
    await settle(p);
    await p.waitForFunction(async n => (await gameManager.getAllAtBats()).filter(a => a.result).length === n+1 && !gameManager.currentAtBat,n);
}
async function snapshot(c,p,key) {
    await click(p,'#saveGame');
    snapshots[key] = await c.storageState({ indexedDB:true });
}
async function open(key) {
    const [c,p] = await context(snapshots[key]);
    await click(p,'#loadGameBtn'); await click(p,'.load-game-btn');
    await p.locator('#gameScreen.active').waitFor(); return [c,p];
}
async function undoEnd(p) {
    // Undo restores several journal entries asynchronously. Wait for the UI's
    // completion notice, rather than observing the first intermediate active state.
    const done = p.waitForEvent('dialog', d => d.message().includes('前打席を取り消しました'));
    await click(p,'#undoFromEndBtn'); await done;
    await p.waitForFunction(() => gameManager.currentGame.status==='active' && !gameManager._pendingEntry);
}
async function checkEnd(p,before,runs,r) {
    const a = await state(p);
    assert.equal(a.game.homeScore, before.game.homeScore+runs);
    assert.equal(a.game.awayScore,before.game.awayScore);
    assert.equal(a.abs.length,before.abs.length+1);
    assert.equal(a.abs.at(-1).result,r); assert.equal(a.abs.at(-1).runs,runs); assert.equal(a.abs.at(-1).rbis,runs);
    assert.equal(a.pitches.at(-1).length,1,'final pitch saved exactly once');
    assert.equal(a.game.status,'pending_confirm','walk-off must await normal confirmation');
    assert.equal(a.saved.status,'pending_confirm');
    assert.equal(a.game.currentInning,before.game.currentInning);
    assert.equal(a.game.isTopHalf,false);
    assert.deepEqual(a.order,before.order,'do not advance to the next batter');
    assert.ok(await p.locator('#confirmGameBtn').isVisible());
    assert.ok(!await p.locator('#recordPitch').isVisible() || await p.locator('#recordPitch').isDisabled(),'next pitch unavailable');
    return a;
}
let failed=0;
try {
    if (!process.env.BASEBALL_WALKOFF_REUSE) {
    const [c,p] = await context();
    await click(p,'#startBtn'); await p.locator('#homeTeam').fill('秋田'); await p.locator('#awayTeam').fill('富山');
    await p.selectOption('#recordingLevel','pitch'); await p.selectOption('#playerDetailLevel','standard'); await p.selectOption('#recordingMode','tv');
    await click(p,'#gameSetupForm button[type="submit"]');
    for (const team of ['away','home']) {
        await click(p,`.team-tab[data-team="${team}"]`);
        await p.selectOption(`.position-select[data-team="${team}"][data-order="1"]`,'P');
    }
    await click(p,'#completePlayerSetup');
    for(let inning=1;inning<=10;inning++) for(const top of [true,false]) {
        if(inning===8&&!top) await snapshot(c,p,'early');
        if(inning===9&&top) await snapshot(c,p,'top');
        if(inning===9&&!top) await snapshot(c,p,'ninth');
        if(inning===10&&!top) {
            await result(p,'strikeout'); await snapshot(c,p,'extra'); break;
        }
        if(inning===1) for(let i=0;i<6;i++) await result(p,'homerun');
        for(let i=0;i<3;i++) await result(p,'strikeout');
        if(inning===9&&!top) {
            await click(p,'#tiebreakerNoBtn'); await p.locator('#tiebreakerMaxInningsInput').fill('12'); await click(p,'#tiebreakerMaxInningsConfirmBtn');
        }
        console.log(`prepared ${inning}${top?' top':' bottom'}`);
    }
    await c.close();
    await writeFile(fixturePath, JSON.stringify(snapshots));
    }
    const cases = [
        ['extra solo HR, undo, correction, confirmation and history','extra',async p => {
            const before=await state(p); assert.deepEqual([before.game.awayScore,before.game.homeScore,before.game.outs],[6,6,1]);
            await result(p,'homerun'); await checkEnd(p,before,1,'homerun');
            await p.screenshot({path:'test-results/walkoff/extra-pending.png',fullPage:true});
            await undoEnd(p);
            const undone=await state(p);
            for(const k of ['awayScore','homeScore','runnersOnBase','outs','balls','strikes']) assert.deepEqual(undone.game[k],before.game[k],`undo ${k}`);
            assert.deepEqual(undone.order,before.order); assert.deepEqual(undone.abs,before.abs); assert.deepEqual(undone.pitches,before.pitches);
            await result(p,'homerun'); const ended=await checkEnd(p,before,1,'homerun');
            await click(p,'#confirmGameBtn'); await p.locator('#winningPitcherSelect').waitFor();
            await p.selectOption('#winningPitcherSelect',{index:0}); await p.selectOption('#losingPitcherSelect',{index:0});
            await click(p,'#pitchingDecisionConfirmBtn'); await p.locator('#welcomeScreen.active').waitFor();
            await p.reload(); await click(p,'#loadGameBtn'); await click(p,'.view-game-btn');
            const saved=await p.evaluate(id=>storage.loadGame(id),ended.game.id);
            assert.equal(saved.status,'completed'); assert.deepEqual([saved.awayScore,saved.homeScore],[6,7]); assert.ok(saved.pitchingDecisions.winningPitcherId); assert.ok(saved.pitchingDecisions.losingPitcherId);
        }],
        ['ninth walk-off single','ninth',async p=>{
            await result(p,'triple');
            const b=await state(p); await result(p,'single'); await checkEnd(p,b,1,'single');
        }],
        ['ninth bases-loaded fence HR records all four runs','ninth',async p=>{
            for(let i=0;i<3;i++) await pitch(p,'hit_by_pitch');
            const b=await state(p); await result(p,'homerun'); await checkEnd(p,b,4,'homerun');
            await undoEnd(p);
            const u=await state(p);
            for(const k of ['awayScore','homeScore','runnersOnBase','outs','balls','strikes','pitchCounts']) assert.deepEqual(u.game[k],b.game[k],`loaded HR undo ${k}`);
            assert.deepEqual(u.order,b.order); assert.deepEqual(u.abs,b.abs); assert.deepEqual(u.pitches,b.pitches);
            await result(p,'homerun'); await checkEnd(p,b,4,'homerun');
        }],
        ['before regulation remains active','early',async p=>{await result(p,'homerun');assert.equal((await state(p)).game.status,'active');await pitch(p,'ball');}],
        ['top-half lead remains active; ninth tying run remains active','top',async p=>{
            await result(p,'homerun'); assert.equal((await state(p)).game.status,'active');
            for(let i=0;i<3;i++)await result(p,'strikeout');
            await result(p,'homerun'); const a=await state(p);assert.deepEqual([a.game.awayScore,a.game.homeScore],[7,7]);assert.equal(a.game.status,'active');await pitch(p,'ball');
        }],
    ];
    for(const [name,key,run] of cases) {
        const [c,p]=await open(key);
        try {await run(p);console.log(`PASS ${name}`);} catch(e) {failed++;console.log(`FAIL ${name}: ${e.stack}`);await p.screenshot({path:`test-results/walkoff/failure-${failed}.png`,fullPage:true});} finally {await c.close();}
    }
} finally {await browser.close();server.kill();}
process.exitCode=failed?1:0;
