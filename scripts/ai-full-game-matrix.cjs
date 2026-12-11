// npm start -- --port 8511 (別ターミナル), npm run test:full-game-matrix
// Pass an optional regex to select modes; ONLY_RESUME=1 runs the mid-game save tests only.
// OUT_DIR defaults to the ignored test-results directory.
const {chromium}=require('playwright'), A=require('node:assert/strict'), fs=require('fs');
const OUT_DIR=process.env.OUT_DIR||'test-results/full-game-matrix';
fs.mkdirSync(OUT_DIR,{recursive:true});
const PORT=process.env.BASEBALL_PORT||8511, full=Number(process.env.INNINGS||9);
const cases=['inning','batter','pitch'].flatMap(mode=>['basic','standard','detailed'].flatMap(detail=>['bench','tv'].map(kind=>({mode,detail,kind}))));
const id=x=>[x.mode,x.detail,x.kind].join('-');
async function one(browser,combo){
 const {mode,detail,kind}=combo, name=id(combo);
 const ctx=await browser.newContext({locale:'ja-JP',serviceWorkers:'block'}),p=await ctx.newPage();
 p.setDefaultTimeout(15000);p.setDefaultNavigationTimeout(15000);const exceptions=[],dialogs=[],checks=[],pitchesWritten=[];
 let stage='setup', wantPa=0, hbpRow=null, reloadCheck=false, undoCheck=false;
 p.on('dialog',d=>{dialogs.push(d.message());d.accept()});p.on('pageerror',e=>exceptions.push(e.message));
 const c=async s=>{
  if(!process.env.FAST_UI){const target=p.locator(s);await target.waitFor({state:'visible'});await target.evaluate(el=>el.scrollIntoView({block:'center',inline:'center',behavior:'instant'}));return target.click();}
  const loc=p.locator(s);
  await loc.waitFor({state:'visible'});
  if(!await loc.evaluate(el=>{if(el.disabled||!el.getClientRects().length)return false;el.click();return true;}))await loc.click();
 },  vis=s=>p.locator(s).isVisible(), pick=(s,x)=>p.selectOption(s,x);
 const wait=(f,a)=>p.waitForFunction(f,a,{timeout:15000});
 const dismiss=async s=>{const loc=p.locator(s);if(!await loc.isVisible())return;try{await loc.click({timeout:15000});}catch(e){if(await loc.isVisible())throw e;}};
 const settle=async()=>{await p.waitForTimeout(70);for(const s of ['.auto-apply','#noAdditionalPlayBtn','#resumePlayBtn'])await dismiss(s);};
 const simple=()=>p.evaluate(()=>{const g=gameManager.currentGame;if(!g)return null;return {id:g.id,inning:g.currentInning,top:g.isTopHalf,outs:g.outs,balls:g.balls,strikes:g.strikes,away:g.awayScore,home:g.homeScore,mode:g.recordingLevel,detail:g.playerDetailLevel,kind:g.recordingMode,status:g.status,batter:gameManager.getCurrentBatter()?.name,nav:document.getElementById('currentInning')?.textContent,expectedNav:gameManager.getCurrentInningDisplay(),counts:{...g.pitchCounts},atBat:gameManager.currentAtBat?.id,pitchNumbers:gameManager.currentAtBat?.pitches.map(x=>x.pitchNumber),hits:gameManager.currentInning?.hits}});
 const at=(inning,top)=>wait(([i,t])=>gameManager.currentGame?.currentInning===i&&gameManager.currentGame.isTopHalf===t&&document.querySelector('#currentInning')?.textContent===gameManager.getCurrentInningDisplay(),[inning,top]);
 const donePa=async before=>{
  if(before.outs<2)await wait(o=>gameManager.currentGame.outs===o+1&&!gameManager.currentAtBat,before.outs);
  else if(before.inning===full&&!before.top)await wait(()=>gameManager.currentGame?.status==='pending_confirm');
  else await at(before.top?before.inning:before.inning+1,!before.top);
  wantPa++;
 };
 const readAll=()=>p.evaluate(async()=>{const g=gameManager.currentGame;if(!g)return null;const scores=await storage.loadGame(g.id),innings=(await storage.getInningsByGame(g.id)).sort((a,b)=>a.inning-b.inning||Number(b.isTopHalf)-Number(a.isTopHalf));return {g:{id:scores.id,mode:scores.recordingLevel,detail:scores.playerDetailLevel,kind:scores.recordingMode,status:scores.status,away:scores.awayScore,home:scores.homeScore,counts:scores.pitchCounts},innings:await Promise.all(innings.map(async i=>({id:i.id,inning:i.inning,top:i.isTopHalf,r:i.runs,h:i.hits,e:i.errors,atBats:await Promise.all((await storage.getAtBatsByInning(i.id)).map(async a=>({id:a.id,result:a.result,player:a.playerId,pitches:(await storage.getPitchesByAtBat(a.id)).map(v=>({number:v.pitchNumber,result:v.result,type:v.pitchType}))})))})))}});
 async function reload(active){
  const saved=p.waitForEvent('dialog');await c('#saveGame');await saved;await p.reload();await c('#loadGameBtn');await c('.load-game-btn');
  if(active)await p.locator(mode==='inning'?'#endHalfInning':mode==='batter'?'#recordAtBat':'#recordPitch').waitFor();
 }
 async function pitch(value,{extra=true}={}){
  const before=await p.evaluate(()=>{const g=gameManager.currentGame;return {seq:gameManager.journalTopSeq()||0,balls:g.balls,strikes:g.strikes,runners:Object.values(g.runnersOnBase).some(Boolean)}});
  const expectsDialog=extra&&before.runners&&(value==='ball'?before.balls<3:['strike_looking','strike_swinging'].includes(value)&&before.strikes<2);
  await c('.pitch-result-btn[data-result="'+value+'"]');
  await c('#recordPitch');
  await wait(n=>(gameManager.journalTopSeq()||0)>n,before.seq);
  pitchesWritten.push(value);
  if(expectsDialog){await p.locator('#noAdditionalPlayBtn:visible').click();}
  else if(extra){await dismiss('#noAdditionalPlayBtn');}
  if(extra)await dismiss('#resumePlayBtn');
 }
 async function pitchHr(){
  await pitch('hit',{extra:false});
  await c('#atBatResultButtons [data-result="homerun"]');
  await c('#completeAtBat');
  for(let i=0;i<5;i++){
   if(await vis('#confirmHitDirection')){await pick('#hitDirectionSelect',{index:1});await c('#confirmHitDirection');}
   if(await vis('#fenceOverYesBtn'))await c('#fenceOverYesBtn');
   await settle();
   if((await simple()).away===1)break;
  }
  await wait(()=>gameManager.currentGame.awayScore===1&&!gameManager.currentAtBat);
  wantPa++;
 }
 async function batterHr(){
  await c('#resultButtons [data-key="hit"]');await c('#resultButtons [data-result="homerun"]');
  await pick('#hitDirectionSelect',{index:1});await c('#confirmHitDirection');await c('#recordAtBat');await c('#fenceOverYesBtn');await settle();
  await wait(()=>gameManager.currentGame.awayScore===1);wantPa++;
 }
 async function finishOut(outs){
  for(let attempt=0;attempt<5;attempt++){
   await wait(n=>gameManager.currentGame.outs!==n||['.auto-apply','#noAdditionalPlayBtn','#resumePlayBtn'].some(s=>document.querySelector(s)?.getClientRects().length),outs);
   await settle();
   if((await simple()).outs!==outs)return;
  }
  throw Error('out completion did not finish through UI dialogs');
 }
 async function batterK(){
  const outs=(await simple()).outs;
  await dismiss('#resultButtons .back-btn');
  await c('#resultButtons [data-key="out"]');await c('#resultButtons [data-result="strikeout"]');await pick('#strikeoutDetailSelect',{index:1});await c('#confirmStrikeoutDetail');await c('#recordAtBat');
  await finishOut(outs);
 }
 async function pitchK(){
  const outs=(await simple()).outs;
  for(let i=0;i<3;i++)await pitch('strike_looking');
  await c('#atBatResultButtons [data-result="strikeout"]');await c('#completeAtBat');
  await finishOut(outs);
 }
 try{
  await p.goto('http://127.0.0.1:'+PORT+'/');await c('#startBtn');
  await p.locator('#homeTeam').fill('ホーム '+name);await p.locator('#awayTeam').fill('ビジター '+name);
  await pick('#recordingLevel',mode);await pick('#playerDetailLevel',detail);await pick('#recordingMode',kind);
  await c('#gameSetupForm button[type=submit]');
  await p.locator('#completePlayerSetup').waitFor();
  if(await vis('input[name="dhRule"][value="false"]')) await p.locator('input[name="dhRule"][value="false"]').check();
  for(const side of ['away','home']){
   await c('.team-tab[data-team="'+side+'"]');
   const s='.player-name-input[data-team="'+side+'"][data-order="1"]';if(await vis(s))await p.locator(s).fill((side==='home'?'本拠地':'遠征')+'一番');
   const ps='select.position-select[data-team="'+side+'"][data-order="9"]';if(await vis(ps))await pick(ps,'P');
  }
  await c('#completePlayerSetup');
  await p.locator(mode==='inning'?'#endHalfInning':mode==='batter'?'#recordAtBat':'#recordPitch').waitFor();
  await at(1,true);let before=await simple();A.deepEqual([before.mode,before.detail,before.kind],[mode,detail,kind]);
  if(process.env.ONLY_RESUME){
   stage='途中の保存と再開';
   if(mode==='pitch')await pitch('ball');else if(mode==='batter')await batterHr();else {await c('.score-btn[data-runs="1"]');await c('#addHit');}
   const beforeReload=await simple();await reload(true);await wait(()=>Boolean(gameManager.currentGame?.players?.home?.length));const afterReload=await simple();
   for(const k of ['mode','detail','atBat','pitchNumbers','away','home','balls','strikes','batter'])A.deepEqual(afterReload[k],beforeReload[k],k);
   if(mode==='pitch'){await pitch('ball');const next=await simple();A.equal(next.atBat,beforeReload.atBat);A.deepEqual(next.pitchNumbers,[1,2]);}
   if(afterReload.kind!==kind)checks.push('途中保存から再開すると '+kind+' → '+afterReload.kind);
   return {name,combo,status:checks.length?'DATA_MISMATCH':'PASS',stage,checks,actualKind:afterReload.kind,beforeReload,afterReload,exceptions};
  }
  if(full!==9){await c('#gameRulesBtn');await p.locator('#regulationInningsInput').fill(String(full));await c('#gameRulesSaveBtn');}
  for(let inning=1;inning<=full;inning++)for(const top of [true,false]){
   stage=inning+(top?'表':'裏')+' 開始';await at(inning,top);
   if(mode==='inning'){
    if(inning===1&&top){
     stage='1表 得点・安打・安打の取消';
     await c('.score-btn[data-runs="1"]');await c('#addHit');await c('#addHit');await c('#undoInningAction');undoCheck=true;
     A.equal((await simple()).hits,1);
     if(!process.env.SKIP_RELOAD){await reload(true);A.equal((await simple()).away,1);reloadCheck=true;}
    }
    stage=inning+(top?'表':'裏')+' 攻撃終了';
    await c('#endHalfInning');
   }else{
    if(inning===1&&top){
     stage='1表 本塁打';if(mode==='pitch')await pitchHr();else await batterHr();
     if(mode==='pitch'){
      stage='1表 死球の記録';await pitch('hit_by_pitch');await wait(()=>gameManager.currentGame.runnersOnBase.first&&!gameManager.currentAtBat);wantPa++;
      const first=await readAll(),row=first.innings[0].atBats.find(a=>a.result==='hit_by_pitch');
      hbpRow=row||null;
      A.deepEqual(row?.pitches.map(x=>[x.number,x.result]),[[1,'hit_by_pitch']]);
      stage='1表 ボール記録と途中再開';await pitch('ball');const a=await simple();A.equal(a.balls,1);A.deepEqual(a.pitchNumbers,[1]);
      if(!process.env.SKIP_RELOAD)await reload(true);
      const b=await simple();A.equal(b.balls,1);A.equal(b.atBat,a.atBat);A.deepEqual(b.pitchNumbers,[1]);
      await pitch('ball');const two=await simple();A.equal(two.atBat,a.atBat);A.deepEqual(two.pitchNumbers,[1,2]);A.equal(two.balls,2);reloadCheck=!process.env.SKIP_RELOAD;
      stage='1表 直前1球を取消';const undone=p.waitForEvent('dialog',d=>d.message().includes('前球を取り消しました'));await c('#undoLastPitch');await undone;await wait(()=>gameManager.currentGame.balls===1);const u=await simple();A.equal(u.atBat,a.atBat);A.deepEqual(u.pitchNumbers,[1]);pitchesWritten.pop();undoCheck=true;
     }else{
      stage='1表 本塁打取消と復元';await c('#undoLastAtBatBtn');await wait(()=>gameManager.currentGame.awayScore===0);wantPa--;undoCheck=true;await batterHr();
      if(!process.env.SKIP_RELOAD){await reload(true);A.equal((await simple()).away,1);reloadCheck=true;}
     }
    }
    for(let o=0;o<3;o++){
     stage=inning+(top?'表':'裏')+' '+o+'アウトから三振';
     before=await simple();A.equal(before.outs,o);
     if(mode==='pitch')await pitchK();else await batterK();await donePa(before);
    }
   }
   if(process.env.TRACE_HALVES)console.log('HALF',name,inning,top,wantPa,pitchesWritten.length);
   if(inning===full&&!top)await wait(()=>gameManager.currentGame.status==='pending_confirm');
   else await at(top?inning:inning+1,!top);
  }
  stage='試合確定';
  await c('#confirmGameBtn');await dismiss('#pitchingDecisionConfirmBtn');
  const gid=before.id; await wait(async ref=>(await storage.loadGame(ref))?.status==='completed', gid);
  async function saved(){
   const state=await p.evaluate(async gid=>{const g=await storage.loadGame(gid), ii=await storage.getInningsByGame(gid);return {status:g.status,level:g.recordingLevel,detail:g.playerDetailLevel,kind:g.recordingMode,r:[g.awayScore,g.homeScore],h:ii.reduce((s,x)=>s+x.hits,0),e:ii.reduce((s,x)=>s+x.errors,0),count:ii.length,counts:g.pitchCounts}},gid);
   A.deepEqual([state.status,state.level,state.detail,state.kind,state.r,state.h,state.e,state.count],['completed',mode,detail,kind,[1,0],1,0,full*2]);return state;
  }
  const finished=await saved();
  const effectiveAtFinish=(await simple())?.kind;
  stage='確定後の打席・投球データ照合';let detailRows;
  if(mode!=='inning'){
   detailRows=await p.evaluate(async gid=>{const ii=await storage.getInningsByGame(gid);const aa=(await Promise.all(ii.map(i=>storage.getAtBatsByInning(i.id)))).flat().filter(x=>x.result);return Promise.all(aa.map(async a=>({id:a.id,result:a.result,pitches:(await storage.getPitchesByAtBat(a.id)).sort((a,b)=>a.pitchNumber-b.pitchNumber).map(x=>({n:x.pitchNumber,res:x.result}))})));},gid);
   A.equal(detailRows.length,wantPa);
   A.equal(detailRows.filter(x=>x.result==='strikeout').length,6*full);
   A.equal(detailRows.filter(x=>x.result==='homerun').length,1);
   if(mode==='pitch'){
    const n=detailRows.reduce((sum,a)=>sum+a.pitches.length,0);
    A.equal(n,pitchesWritten.length,'保存された総投球数');
    A.deepEqual(finished.counts,{ home:full*9+3, away:full*9 },'守備側の投球数');
    if(full===9)A.equal(n,165);
    for(const a of detailRows){
     A.deepEqual(a.pitches.map(p=>p.n),a.pitches.map((_,i)=>i+1),'投球番号');
     if(a.result==='strikeout')A.deepEqual(a.pitches.map(x=>x.res),a.pitches.length===4?['ball',...Array(3).fill('strike_looking')]:Array(3).fill('strike_looking'));
    }
   }
  }
  stage='確定試合の再読込';await p.reload();await c('#loadGameBtn');await c('.view-game-btn');await p.locator('#gameDetailModal').waitFor();await saved();
  A.equal(effectiveAtFinish,kind);
  A.deepEqual(exceptions,[]);
  return {name,combo,status:checks.length?'DATA_MISMATCH':'PASS',stage,checks,finished,effectiveAtFinish,wantPa,detailRows,hbpRow,reloadCheck,undoCheck,enteredPitches:pitchesWritten.length,exceptions,dialogs};
 }catch(e){return {name,combo,status:'STOP',stage,checks,hbpRow,reloadCheck,undoCheck,enteredPitches:pitchesWritten.length,wantPa,error:String(e),exceptions,dialogs,state:await simple().catch(()=>null),observed:await readAll().catch(()=>null),controls:await p.locator('.modal:visible button,#gameContent button:visible').evaluateAll(es=>es.map(x=>[x.id,x.getAttribute('data-result'),x.textContent.trim().slice(0,30)]).slice(-25)).catch(()=>[])}}
 finally{await ctx.close();}
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||process.env.BASEBALL_CHROMIUM_PATH,args:['--no-sandbox']});
 try{const chosen=cases.filter(x=>!process.argv[2]||new RegExp(process.argv[2]).test(id(x)));
 for(let i=0;i<chosen.length;i+=Number(process.env.BATCH||4)){
  const r=await Promise.all(chosen.slice(i,i+Number(process.env.BATCH||4)).map(async x=>{
    const y=await one(browser,x);fs.writeFileSync(OUT_DIR+'/'+y.name+'.json',JSON.stringify(y,null,2));console.log(JSON.stringify({name:y.name,status:y.status,stage:y.stage,checks:y.checks,error:y.error,state:y.state}));if(y.status!=='PASS')process.exitCode=1;return y;
  }));
 }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;})
