// UI-only inputs; evaluate is read-only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
await mkdir('test-results/pitcher-change',{recursive:true});
const port=Number(process.env.BASEBALL_APP_PORT || 4196);
const server=spawn(process.execPath,['scripts/serve-static.mjs','--port',String(port)],{stdio:['ignore','pipe','inherit']});
await once(server.stdout,'data');
const browser=await chromium.launch({executablePath:process.env.BASEBALL_CHROMIUM_PATH || undefined});
async function settle(p){await p.waitForTimeout(150);for(const s of ['#noAdditionalPlayBtn','#resumePlayBtn','.auto-apply'])if(await p.locator(s).isVisible())await p.locator(s).click();}
async function start(p,level='pitch',mode='tv',detail='standard'){
 await p.goto(`http://127.0.0.1:${port}`);await p.locator('#startBtn').click();
 await p.locator('#homeTeam').fill('ホーム');await p.locator('#awayTeam').fill('アウェイ');
 await p.locator('#recordingLevel').selectOption(level);await p.locator('#playerDetailLevel').selectOption(detail);await p.locator('#recordingMode').selectOption(mode);
 await p.locator('#gameSetupForm button[type="submit"]').click();
 if(detail!=='basic'){
 await p.locator('.team-tab[data-team="home"]').click();
 await p.locator('.position-select[data-team="home"][data-order="1"]').selectOption('P');
 await p.locator('.player-name-input[data-team="home"][data-order="1"]').fill('先発');}
 await p.locator('#completePlayerSetup').click();await p.locator(level==='pitch'?'#recordPitch':'#recordAtBat').waitFor();
}
async function snap(p){return p.evaluate(()=>({game:gameManager.currentGame.toJSON(),ab:gameManager.currentAtBat?.toJSON(),order:gameManager.currentBattingOrder}));}
async function pitch(p,result='ball'){
 const n=await p.evaluate(()=>gameManager.currentAtBat?.pitches.length||0);
 await p.locator(`.pitch-result-btn[data-result="${result}"]`).click();await p.locator('#recordPitch').click();
 await p.waitForFunction(n=>(gameManager.currentAtBat?.pitches.length||0)>n,n);await settle(p);
}
async function change(p,name='救援'){
 const old=(await snap(p)).game.players.home.find(x=>x.position==='P'&&x.isActive);
 await p.locator('#playerSubstitution').click();await p.locator('.sub-tab[data-type="fielding"]').click();await p.locator('.fielding-tab[data-field-type="player-change"]').click();
 const row=p.locator('#fieldingPlayerChangeArea .change-item').filter({hasText:old.name});
 await row.locator('.change-checkbox').check();await row.locator('.new-player-name').fill(name);await p.locator('#executeSubstitution').click();return old;
}
async function resume(p){const saved=p.waitForEvent('dialog');await p.locator('#saveGame').click();await saved;await p.reload();await p.locator('#loadGameBtn').click();await p.locator('.load-game-btn').first().click();await p.locator('#gameScreen.active').waitFor();await p.waitForTimeout(200);}
let failures=0;
try{
 for(const mode of ['tv','bench'])for(const [balls,strikes] of [[2,0],[2,1],[2,2],[3,0],[3,1],[3,2],[1,0]]){
 const c=await browser.newContext({locale:'ja-JP',serviceWorkers:'block'});const p=await c.newPage();p.setDefaultTimeout(5000);p.on('dialog',d=>d.accept());
 try{
 await start(p,'pitch',mode);
 if(balls===2 && strikes===0){
 await p.locator('.pitch-result-btn[data-result="hit_by_pitch"]').click();await p.locator('#recordPitch').click();
 await p.waitForFunction(()=>Boolean(gameManager.currentGame.runnersOnBase.first)&&!gameManager.currentAtBat);await settle(p);
 }
 for(let i=0;i<balls;i++)await pitch(p);
 for(let i=0;i<strikes;i++)await pitch(p,'strike_looking');
 const before=await snap(p);const old=await change(p);await p.locator('.substitution-modal').waitFor({state:'detached'});
 await p.screenshot({path:`test-results/pitcher-change/pitch-${mode}-${balls}-${strikes}.png`,fullPage:true});
 const after=await snap(p);const fresh=after.game.players.home.find(x=>x.name==='救援');assert.notEqual(fresh.id,old.id);
 assert.deepEqual(after.ab.midAtBatPitchChange,{previousPitcherId:old.id,balls,strikes},'same at-bat must retain previous pitcher and count');
 assert.equal(after.ab.id,before.ab.id);assert.deepEqual(after.ab.pitches,before.ab.pitches);assert.deepEqual(after.order,before.order);
 for(const k of ['runnersOnBase','runnersResponsiblePitcher','outs'])assert.deepEqual(after.game[k],before.game[k]);
 await resume(p);const loaded=await snap(p);assert.deepEqual(loaded.ab,after.ab);assert.deepEqual(loaded.order,after.order);
 for(let i=balls;i<4;i++)await pitch(p);
 await p.locator('#atBatResultButtons [data-result="walk"]').click();await p.locator('#completeAtBat').click();await settle(p);
 await p.waitForFunction(()=>!gameManager.currentAtBat);
 const prior=['2-0','2-1','3-0','3-1','3-2'].includes(`${balls}-${strikes}`);
 const done=await snap(p);assert.equal(done.game.runnersResponsiblePitcher.first,prior?old.id:fresh.id);
 assert.equal(done.game.pitchCounts.home,4+strikes+Number(balls===2&&strikes===0));
 if(balls===2&&strikes===0){assert.equal(done.game.runnersResponsiblePitcher.second,old.id);assert.deepEqual(done.game.runnersOnBase.second,before.game.runnersOnBase.first);}
 assert.equal(done.game.players.home.find(x=>x.id===old.id).stats.walksAllowed,Number(prior));
 assert.equal(done.game.players.home.find(x=>x.id===fresh.id).stats.walksAllowed,Number(!prior));
 const abs=await p.evaluate(()=>gameManager.getAllAtBats());const completed=abs.filter(x=>x.result==='walk');assert.equal(completed.length,1);assert.equal(completed[0].id,before.ab.id);assert.equal(completed[0].pitcherIdAtCompletion,fresh.id);assert.equal((await p.evaluate(id=>storage.getPitchesByAtBat(id),before.ab.id)).length,4+strikes);
 await resume(p);const finalLoaded=await snap(p);
 assert.deepEqual(finalLoaded.game.runnersResponsiblePitcher,done.game.runnersResponsiblePitcher);
 assert.deepEqual(finalLoaded.game.players.home.map(x=>[x.id,x.stats.walksAllowed]),done.game.players.home.map(x=>[x.id,x.stats.walksAllowed]));
 console.log(`PASS pitch/${mode} ${balls}-${strikes}: same at-bat, pitches, resume, walk stats and responsibility`);
 }catch(e){failures++;console.error(`FAIL pitch/${mode} ${balls}-${strikes}`,e.message);}finally{await c.close();}
 }

 for(const mode of ['bench','tv']){
 const c=await browser.newContext({locale:'ja-JP',serviceWorkers:'block'});const p=await c.newPage();p.setDefaultTimeout(5000);p.on('dialog',d=>d.accept());
 try{
 await start(p,'batter',mode);
 await change(p,'中継ぎ');await p.locator('.substitution-modal').waitFor({state:'detached'});
 assert.equal(await p.locator('#confirmMidAtBatCount').count(),0,'between batters: no count picker');
 // A UI obstruction decision can explicitly continue the same at-bat without recording pitches.
 await p.locator('#resultButtons [data-key="obstruction"]').click();
 await p.locator('#obstructionModal [data-base="batter"]').click();
 await p.locator('#obstructingFielderModal [data-position="C"]').click();
 await p.locator('#obstructionAtBatStatus').selectOption('continue');
 await p.locator('#obstructionDest_batter').selectOption('none');
 await p.locator('#confirmObstructionAdvancement').click();await settle(p);
 const before=await snap(p);assert.ok(before.ab);
 const old=await change(p,'抑え');
 await p.locator('#confirmMidAtBatCount').waitFor();
 await p.screenshot({path:`test-results/pitcher-change/batter-${mode}-count-picker.png`,fullPage:true});
 await p.locator('.ball-btn[data-balls="2"]').click();await p.locator('.strike-btn[data-strikes="0"]').click();await p.locator('#confirmMidAtBatCount').click();
 await p.locator('.substitution-modal').waitFor({state:'detached'});
 const after=await snap(p);assert.equal(after.ab.id,before.ab.id);assert.deepEqual(after.ab.midAtBatPitchChange,{previousPitcherId:old.id,balls:2,strikes:0});
 await resume(p);const loaded=await snap(p);assert.deepEqual(loaded.ab,after.ab);assert.deepEqual(loaded.order,after.order);
 await p.locator('#resultButtons [data-key="walk"]').click();await p.locator('#resultButtons [data-result="walk"]').click();await p.locator('#recordAtBat').click();await settle(p);
 await p.waitForFunction(()=>!gameManager.currentAtBat&&!gameManager._pendingEntry);
 const done=await snap(p);assert.equal(done.game.runnersResponsiblePitcher.first,old.id);
 const completed=(await p.evaluate(()=>gameManager.getAllAtBats())).filter(x=>x.result==='walk');assert.equal(completed.length,1);assert.equal(completed[0].id,after.ab.id);assert.deepEqual(completed[0].midAtBatPitchChange,after.ab.midAtBatPitchChange);
 assert.equal(done.game.players.home.find(x=>x.id===old.id).stats.walksAllowed,1);assert.equal(done.game.players.home.find(x=>x.name==='抑え').stats.walksAllowed,0);
 console.log(`PASS batter/${mode}: between-batter no picker, ongoing picker, same at-bat and resume`);
 }catch(e){failures++;console.error(`FAIL batter/${mode}`,e.stack);}finally{await c.close();}
 }
}finally{await browser.close();server.kill();}
if(failures)process.exitCode=1;
