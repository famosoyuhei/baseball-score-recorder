// Normal game progression uses UI only. evaluate reads state for assertions.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';
const port = Number(process.env.BASEBALL_APP_PORT || 4231);
const server = spawn(process.execPath, ['scripts/serve-static.mjs', '--port', String(port)], {stdio:['ignore','pipe','inherit']});
await once(server.stdout, 'data');
const browser = await chromium.launch({executablePath:process.env.BASEBALL_CHROMIUM_PATH || undefined});
const only = process.env.SUBSTITUTION_CASE || process.argv[2];
async function settle(p) {
    await p.waitForTimeout(200);
    for (const s of ['.auto-apply', '#noAdditionalPlayBtn', '#resumePlayBtn']) {
        if (await p.locator(s).isVisible()) { await p.locator(s).click(); await p.waitForTimeout(150); }
    }
}
async function start(p, dh, position, earlierPinchHitter = false) {
    if (process.env.BASEBALL_BASELINE) await p.route('**/js/*.js', route => {
        const file = new URL(route.request().url()).pathname.slice(1);
        route.fulfill({contentType:'application/javascript', body:execFileSync('git',['show',`${process.env.BASEBALL_BASELINE}:${file}`])});
    });
    await p.goto(`http://127.0.0.1:${port}`);
    await p.locator('#startBtn').click();
    await p.locator('#homeTeam').fill('ホーム'); await p.locator('#awayTeam').fill('ビジター');
    for (const [id,value] of [['recordingLevel','pitch'],['playerDetailLevel','standard'],['recordingMode','tv']]) await p.locator('#'+id).selectOption(value);
    await p.locator('#gameSetupForm button[type=submit]').click();
    await p.locator(`input[name=dhRule][value=${dh}]`).check();
    await p.locator('.player-name-input[data-team=away][data-order="1"]').fill('元走者');
    await p.locator('.position-select[data-team=away][data-order="1"]').selectOption(dh?'DH':earlierPinchHitter?'LF':position || 'LF');
    if(earlierPinchHitter) await p.locator('.position-select[data-team=away][data-order="2"]').selectOption('P');
    await p.locator('.team-tab[data-team=home]').click();
    await p.locator('.position-select[data-team=home][data-order="1"]').selectOption('P');
    await p.locator('#completePlayerSetup').click(); await p.locator('#recordPitch').waitFor();
}
async function pitch(p,result) {
    await p.locator(`.pitch-result-btn[data-result="${result}"]`).click(); await p.locator('#recordPitch').click(); await settle(p);
}
async function hit(p,result='single') {
    await pitch(p,'hit');
    await p.locator(`#atBatResultButtons [data-result="${result}"]`).click();
    await p.locator('#completeAtBat').click(); await settle(p);
}
async function sub(p,base,name='代走選手') {
    await p.locator('#playerSubstitution').click();
    await p.locator(`.pinch-runner-checkbox[data-base=${base}]`).check();
    await p.locator(`.pinch-runner-name[data-base=${base}]`).fill(name);
    await p.locator('#executeSubstitution').click();
    await p.locator('.substitution-modal').waitFor({state:'detached'});
}
async function pinchHit(p,name) {
    await p.locator('#playerSubstitution').click();await p.locator('#usePinchHitter').check();
    await p.locator('#pinchHitterName').fill(name);await p.locator('#executeSubstitution').click();
    await p.locator('.substitution-modal').waitFor({state:'detached'});
}
async function snap(p) {
    return p.evaluate(async()=>({g:gameManager.currentGame.toJSON(), ab:gameManager.currentAtBat?.toJSON() || null,
        order:gameManager.currentBattingOrder, batter:gameManager.getCurrentBatter()?.id, pitcher:gameManager.getCurrentPitcherId(),
        inning:gameManager.currentInning.toJSON(),
        abs:await gameManager.getAllAtBats(), seq:gameManager.journalTopSeq()}));
}
async function resume(p) {
    const notice=p.waitForEvent('dialog'); await p.locator('#saveGame').click(); await notice;
    await p.reload(); await p.locator('#loadGameBtn').click(); await p.locator('.load-game-btn').first().click(); await p.locator('#recordPitch').waitFor();
}
async function steal(p,base) {
    await p.locator('#runnerSelect').selectOption(base);
    await p.locator('.baserunning-btn[data-play=steal_success]').click(); await p.locator('#recordBaserunningPlay').click(); await settle(p);
}
async function strikeout(p) {
    const strikes=(await snap(p)).g.strikes;
    for(let i=strikes;i<3;i++) await pitch(p,'strike_looking');
    await p.locator('#atBatResultButtons [data-result=strikeout]').click();
    await p.locator('#completeAtBat').click();await settle(p);
}
try {
    for (const [base,result,dh] of (only==='mandatory'||only==='legacy'?[]:[['first','single',false],['second','double',false],['third','triple',false],['first','single',true]])
        .filter(([base])=>!process.env.RUNNER_BASE || process.env.RUNNER_BASE.split(',').includes(base))) {
        const context=await browser.newContext({locale:'ja-JP',serviceWorkers:'block'});
        const p=await context.newPage(); p.setDefaultTimeout(7000); p.on('dialog',d=>d.accept());
        try {
            await start(p,dh); await hit(p,result);
            assert.ok((await snap(p)).g.runnersOnBase[base]);
            if(base==='second') await pitch(p,'hit_by_pitch'); // Preserve another occupied base too.
            if(base==='third') {
                const pitcher=(await snap(p)).pitcher;
                await p.locator('#playerSubstitution').click();await p.locator('.sub-tab[data-type=fielding]').click();
                await p.locator('.fielding-tab[data-field-type=player-change]').click();
                await p.locator(`.change-checkbox[data-player-id="${pitcher}"]`).check();
                await p.locator(`.new-player-name[data-player-id="${pitcher}"]`).fill('救援投手');
                await p.locator('#executeSubstitution').click();await p.locator('.substitution-modal').waitFor({state:'detached'});
                assert.notEqual((await snap(p)).pitcher,pitcher);
            }
            await pitch(p,'ball'); await settle(p);
            const before=await snap(p); const old=before.g.players.away.find(x=>x.id===before.g.runnersOnBase[base].playerId);
            assert.ok(before.g.runnersResponsiblePitcher[base], 'fixture has an identified responsible pitcher');
            await sub(p,base); let after=await snap(p);
            const fresh=after.g.players.away.find(x=>x.name==='代走選手');
            assert.equal(after.g.runnersOnBase[base].playerId,fresh.id,'runner must retain new player ID');
            assert.equal(fresh.battingOrder,old.battingOrder);
            assert.equal(after.g.players.away.find(x=>x.id===old.id).isActive,false);
            assert.equal(after.g.players.away.filter(x=>x.isActive && x.battingOrder===old.battingOrder).length,1);
            assert.deepEqual(after.g.players.away.find(x=>x.id===old.id).stats,old.stats);
            for(const key of ['outs','balls','strikes','homeScore','awayScore','runnersResponsiblePitcher','runnersEarnedStatus','dhActive','dhRule']) assert.deepEqual(after.g[key],before.g[key],key);
            assert.deepEqual(after.abs,before.abs); assert.deepEqual(after.ab,before.ab); assert.equal(after.batter,before.batter);
            for(const other of ['first','second','third'].filter(x=>x!==base)) assert.deepEqual(after.g.runnersOnBase[other],before.g.runnersOnBase[other]);
            // Undo only the substitution, then enter it again without duplicate roster entries.
            await p.locator('#undoLastPitch').click(); await settle(p);
            const undone=await snap(p);
            assert.deepEqual(undone.g.players,before.g.players); assert.deepEqual(undone.g.runnersOnBase,before.g.runnersOnBase);
            assert.deepEqual(undone.abs,before.abs); assert.deepEqual(undone.ab,before.ab);
            await sub(p,base); after=await snap(p);
            assert.equal(after.g.players.away.filter(x=>x.name==='代走選手').length,1);
            const id=after.g.runnersOnBase[base].playerId;
            await resume(p); const loaded=await snap(p);
            assert.deepEqual(loaded.g.players,after.g.players); assert.deepEqual(loaded.g.runnersOnBase,after.g.runnersOnBase);
            assert.deepEqual(loaded.g.runnersResponsiblePitcher,after.g.runnersResponsiblePitcher);
            await steal(p,base);
            const moved=await snap(p); const pr=moved.g.players.away.find(x=>x.id===id);
            assert.equal(pr.stats.stolenBases,1);
            if(base==='third') assert.equal(pr.stats.runs,1);
            else {
                const dest=base==='first'?'second':'third';
                assert.equal(moved.g.runnersOnBase[dest].playerId,id);
                assert.equal(moved.g.runnersResponsiblePitcher[dest],before.g.runnersResponsiblePitcher[base]);
                assert.equal(moved.g.runnersEarnedStatus[dest],before.g.runnersEarnedStatus[base]);
            }
            if(base==='second') {
                await hit(p);
                assert.equal((await snap(p)).g.players.away.find(x=>x.id===id).stats.runs,1,'pinch runner scores on a later hit');
            }
            // Finish the half inning through UI, keeping this substitute's identity.
            for(let n=0;n<3;n++) {
                await strikeout(p);
            }
            await p.locator('#keepPlayerNameBtn').click();
            await p.locator(`#mandatoryPosSelectModal [data-position="${dh?'DH':old.position}"]`).click(); await settle(p);
            const defended=await snap(p);
            assert.equal(defended.g.players.away.find(x=>x.id===id).position,dh?'DH':old.position);
            assert.equal(defended.g.players.away.find(x=>x.id===id).battingOrder,old.battingOrder);
            assert.equal(defended.g.players.away.find(x=>x.id===old.id).stats.hits,1);
            assert.equal(defended.g.dhActive,before.g.dhActive);
            if(base==='third'||base==='second') {
                const pitcher=defended.g.players.home.find(x=>x.id===before.g.runnersResponsiblePitcher[base]);
                assert.equal(pitcher.stats.runsAllowed,1);assert.equal(pitcher.stats.earnedRuns,1);
                if(base==='third') assert.equal(defended.g.players.home.find(x=>x.name==='救援投手').stats.runsAllowed,0);
            }
            await resume(p); assert.equal((await snap(p)).g.players.away.find(x=>x.id===id).stats.stolenBases,1);
            if(base==='first' && !dh) {
                for(let n=0;n<16;n++) {
                    const s=await snap(p);
                    if(s.g.isTopHalf && s.order.away===1)break;
                    await strikeout(p);
                }
                assert.equal((await snap(p)).batter,id,'next trip through the lineup uses the pinch runner');
                await pitch(p,'ball'); assert.equal((await snap(p)).ab.playerId,id);
                await resume(p);assert.equal((await snap(p)).ab.playerId,id);
            }
            console.log(`PASS ${base} / DH=${dh}: substitution, undo/re-entry, reload, steal, defensive position`);
        } finally { await context.close(); }
    }
    if (only !== 'runner' && only !== 'legacy') for (const [position,replace] of [['LF',false],['P',true],['DH',false]]) {
        const context=await browser.newContext({locale:'ja-JP',serviceWorkers:'block'});
        const p=await context.newPage();p.setDefaultTimeout(7000);p.on('dialog',d=>d.accept());
        const errors=[];p.on('pageerror',e=>errors.push(e.message));
        try {
            await start(p,position==='DH',position,replace);
            const order=replace?2:1;
            const old=(await snap(p)).g.players.away.find(x=>x.battingOrder===order);
            if(replace) {await pinchHit(p,'先行代打');await strikeout(p);}
            await pinchHit(p,'代打選手');
            const ph=(await snap(p)).g.players.away.find(x=>x.name==='代打選手');
            for(let n=replace?1:0;n<3;n++) {
                for(let i=0;i<3;i++)await pitch(p,'strike_looking');
                await p.locator('#atBatResultButtons [data-result=strikeout]').click();await p.locator('#completeAtBat').click();await settle(p);
            }
            if(replace) {
                await p.locator('#keepPlayerNameBtn').click();
                await p.locator('#mandatoryPosSelectModal [data-position=LF]').click();
                await p.locator('#mandatoryDefSubModal').waitFor();
                assert.equal((await snap(p)).g.isTopHalf,true,'all substitute positions must finish before switching halves');
            }
            if (replace) {
                await p.locator('#changePlayerNameBtn').click();await p.locator('#mandatoryReplacementName').fill('新投手');
                await p.locator('#submitMandatoryReplaceBtn').click();
            } else {
                await p.locator('#keepPlayerNameBtn').click();
            }
            const selector=replace?'#mandatoryPosReplaceModal [data-position=P]':`#mandatoryPosSelectModal [data-position=${position}]`;
            if(position!=='DH' && !process.env.BASEBALL_BASELINE) {
                const pending=await snap(p);
                // Fault injection tests the save boundary; it does not advance the game.
                await p.evaluate(()=>{const save=storage.saveGame.bind(storage);storage.saveGame=async(...args)=>{storage.saveGame=save;throw new Error('injected save failure');};});
                await p.locator(selector).click();await p.waitForTimeout(200);
                const failed=await snap(p);
                assert.equal(failed.g.isTopHalf,true);assert.equal(failed.g.outs,3);
                assert.deepEqual(failed.g.players,pending.g.players);
                assert.equal(await p.locator(selector).isVisible(),true,'failed save leaves confirmation open');
            }
            await p.locator(selector).click();
            await p.waitForTimeout(300);
            assert.deepEqual(errors,[],'defensive confirmation must not throw');
            await p.waitForFunction(()=>!gameManager.currentGame.isTopHalf && gameManager.currentGame.outs===0);
            const defended=await snap(p);
            const active=defended.g.players.away.filter(x=>x.isActive && x.battingOrder===order);
            assert.equal(active.length,1); assert.equal(active[0].position,position);
            assert.equal(active[0].id,replace?defended.g.players.away.find(x=>x.name==='新投手').id:ph.id);
            assert.equal(defended.g.players.away.find(x=>x.id===old.id).isActive,false);
            assert.equal(defended.g.currentInning,1);assert.equal(defended.g.innings.length,1);
            assert.equal(defended.order.away,4);
            if(position==='DH') assert.equal(defended.g.dhRule,true);
            await pitch(p,'ball'); const next=await snap(p);
            assert.equal(next.g.balls,1); assert.equal(next.g.isTopHalf,false);
            if(position==='P') {
                assert.equal(next.pitcher,active[0].id);
                assert.equal(next.inning.pitcherStints[0].pitcherId,active[0].id);
            }
            await resume(p);const loaded=await snap(p);
            assert.deepEqual(loaded.g.players,next.g.players); assert.deepEqual(loaded.ab,next.ab);
            assert.equal(loaded.g.dhActive,next.g.dhActive);
            await pitch(p,'ball');assert.equal((await snap(p)).g.balls,2);
            console.log(`PASS mandatory ${position} / replacement=${replace}: half inning once, next pitch, reload`);
        } finally {await context.close();}
    }
    if (!only || only==='legacy') for (const kind of ['unique-name','ambiguous-name','stale-id','string-id']) {
        const context=await browser.newContext({locale:'ja-JP',serviceWorkers:'block'});
        const p=await context.newPage();p.setDefaultTimeout(7000);const dialogs=[];p.on('dialog',d=>{dialogs.push(d.message());return d.accept();});
        try {
            await start(p,false);await hit(p);
            // Explicit legacy-data fixture only: game progression above and substitution below use UI.
            await p.evaluate(kind=>{
                const g=gameManager.currentGame;
                if(kind==='string-id') g.runnersOnBase.first.playerId=String(g.runnersOnBase.first.playerId);
                else if(kind==='stale-id') g.runnersOnBase.first.playerId='missing-id';
                else {
                    g.runnersOnBase.first=g.runnersOnBase.first.name;
                    if(kind==='ambiguous-name')g.players.away[1].name=g.runnersOnBase.first;
                }
                // DH-enabled legacy saves also need to keep their active flag.
                g.dhRule=true;g.dhActive=true;
                g.runnersEarnedStatus.first=false;
            },kind);
            await resume(p);const before=await snap(p);
            if(kind==='ambiguous-name'||kind==='stale-id') {
                const records=await p.evaluate(()=>storage.getAllData('players'));
                await p.locator('#playerSubstitution').click();
                await p.locator('#usePinchHitter').check();await p.locator('#pinchHitterName').fill('適用してはいけない代打');
                await p.locator('.pinch-runner-checkbox[data-base=first]').check();await p.locator('.pinch-runner-name[data-base=first]').fill('適用不可');
                dialogs.length=0;await p.locator('#executeSubstitution').click();await p.waitForTimeout(200);
                assert.match(dialogs[0],/走者を一意に特定できません/);
                assert.deepEqual(await snap(p),before,'unresolved runner must not modify any state');
                assert.deepEqual(await p.evaluate(()=>storage.getAllData('players')),records);
                assert.equal(await p.locator('.substitution-modal').isVisible(),true);
            } else {
                await sub(p,'first');const after=await snap(p);
                assert.ok(after.g.runnersOnBase.first.playerId);assert.equal(after.g.dhActive,true);
                assert.equal(after.g.runnersEarnedStatus.first,false);
                await resume(p);await p.locator('#undoLastPitch').click();await settle(p);
                assert.deepEqual((await snap(p)).g.players,before.g.players);
                assert.deepEqual((await snap(p)).abs,before.abs);
                await sub(p,'first');
                assert.equal((await snap(p)).g.players.away.filter(x=>x.name==='代走選手').length,1);
                assert.equal((await p.evaluate(()=>storage.getAllData('players'))).filter(x=>x.name==='代走選手').length,1);
            }
            console.log(`PASS legacy ${kind}: identity, atomic validation / persisted undo, DH active`);
        } finally {await context.close();}
    }
} finally {await browser.close();server.kill();}
