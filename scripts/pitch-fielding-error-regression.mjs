// 球ごとのフェア打球を失策出塁として記録・取消・再入力する。入力は実UIのみ。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';

const port=Number(process.env.BASEBALL_APP_PORT||4221);
const server=spawn(process.execPath,['scripts/serve-static.mjs','--port',String(port)],{stdio:['ignore','pipe','inherit']});
await once(server.stdout,'data');
const browser=await chromium.launch({executablePath:process.env.BASEBALL_CHROMIUM_PATH||undefined});
try {
 for (const loaded of [false,true]) {
  const context=await browser.newContext({locale:'ja-JP',serviceWorkers:'block'});
  try {
   const p=await context.newPage();p.setDefaultTimeout(10000);
   const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
   const c=s=>p.locator(s).click();
   const state=()=>p.evaluate(()=>{const g=gameManager.currentGame;return {score:g.awayScore,outs:g.outs,runners:g.runnersOnBase,balls:g.balls,strikes:g.strikes,errors:g.teamStats.home.errors,hits:g.teamStats.away.hits,count:g.pitchCounts.home,batter:gameManager.getCurrentBatter().id,ab:gameManager.currentAtBat?.id,pitches:gameManager.currentAtBat?.pitches.map(x=>x.result)};});
   async function pitch(result) {
    const seq=await p.evaluate(()=>gameManager.journalTopSeq());
    await c('.pitch-result-btn[data-result="'+result+'"]');await c('#recordPitch');
    await p.waitForFunction(n=>gameManager.journalTopSeq()>n,seq);
   }
   async function finishError() {
    await c('#atBatResultButtons [data-result="reached_on_error"]');
    await c('.bench-pitch-note summary');await p.locator('#atBatResultDetail').fill('テスト用メモ');await c('#completeAtBat');
    await c('#regularErrorModal .position-btn[data-position="SS"]');
    await c('.advancement-btn[data-from="batter"][data-to="first"]');
    if(loaded)for(const [source,dest] of [['first','second'],['second','third'],['third','home']])
     await c('.advancement-btn[data-from="'+source+'"][data-to="'+dest+'"]');
    await c('#confirmErrorAdvancementBtn');
    await p.waitForFunction(()=>!gameManager.currentAtBat&&!gameManager._pendingEntry);
   }
   await p.goto('http://127.0.0.1:'+port);await c('#startBtn');
   await p.locator('#homeTeam').fill('ホーム');await p.locator('#awayTeam').fill('ビジター');
   await p.locator('#recordingLevel').selectOption('pitch');
   await c('#gameSetupForm button[type=submit]');await c('#completePlayerSetup');
   if(loaded) for(let i=0;i<3;i++)await pitch('hit_by_pitch');
   await pitch('ball');
   if(loaded)await c('#noAdditionalPlayBtn:visible');
   const before=await state();
   await pitch('hit');await finishError();
   const first=await state();
   assert.equal(first.runners?.first?.playerId,before.batter);
   assert.equal(first.score,Number(loaded));assert.equal(first.errors,1);
   assert.equal(first.outs,0);assert.equal(first.hits,0);assert.equal(first.count,before.count+1);
   if(loaded){
    assert.deepEqual(first.runners.second,before.runners.first);
    assert.deepEqual(first.runners.third,before.runners.second);
   }
   await c('#undoLastPitch');await p.waitForFunction(([id,count])=>gameManager.currentAtBat?.id===id && gameManager.currentGame.pitchCounts.home===count,[before.ab,before.count]);
   assert.deepEqual(await state(),before,'打球と失策を取り消して前球・走者・得点に戻る');
   await pitch('hit');await finishError();await c('#saveGame');
   await p.reload();await c('#loadGameBtn');await c('.load-game-btn');await p.locator('#recordPitch').waitFor();
   assert.deepEqual(await state(),first);
   const row=await p.evaluate(async id=>(await storage.getPitchesByAtBat(id)).sort((a,b)=>a.pitchNumber-b.pitchNumber).map(x=>x.result),before.ab);
   assert.deepEqual(row,['ball','hit']);assert.deepEqual(errors,[]);
   const detail=await p.evaluate(async id=>(await storage.getData('atBats',id))?.resultDetail,before.ab);
   assert.ok(detail?.includes('テスト用メモ'));
   console.log('PASS',loaded?'満塁':'走者なし','失策出塁・投球・取消・保存再開');
  } finally {await context.close();}
 }
} finally {await browser.close();server.kill();}
