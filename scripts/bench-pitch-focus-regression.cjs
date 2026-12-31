
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.BASEBALL_URL || 'http://127.0.0.1:48754/';
const benchPhase = '.bench-pitch-focus';
const res = '#atBatResultButtons .at-bat-result-btn';
async function clearInterruption(page) {
  for (const selector of ['.auto-apply', '#noAdditionalPlayBtn', '#resumePlayBtn']) {
    const item = page.locator(selector+':visible').first();
    if (await item.count()) await item.click();
  }
}
async function setup(browser, opts) {
  const ctx = await browser.newContext({locale:'ja-JP', viewport:opts.viewport||{width:390,height:844},serviceWorkers:'block'});
  const p = await ctx.newPage();
  const errors=[],dialogs=[];p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>{dialogs.push(d.message());d.accept();});
  if (process.env.UX_TRACE) p.on('console',m=>{if(m.type()==='error')console.log('page error',m.text());});
  p.setDefaultTimeout(12000);
  await p.goto(base);
  await p.click('#startBtn');
  await p.fill('#awayTeam','京都外大西'); await p.fill('#homeTeam','関西');
  await p.selectOption('#recordingLevel','pitch');
  await p.selectOption('#playerDetailLevel','basic');
  await p.selectOption('#recordingMode',opts.mode||'bench');
  await p.check('#partialStartEnabled');
  await p.fill('#partialInningNo','8');await p.selectOption('#partialHalf','top');
  await p.fill('#partialOuts','2');await p.fill('#partialBalls',String(opts.balls||0));await p.fill('#partialStrikes',String(opts.strikes||0));
  await p.fill('#partialAwayScore','4');await p.fill('#partialHomeScore','10');
  if (opts.runners) for (const b of ['First','Second','Third']) await p.check('#partialRunner'+b);
  await p.click('#gameSetupForm button[type=submit]'); await p.click('#completePlayerSetup');
  await p.locator('#recordPitch').waitFor();
  return {p,ctx,errors,dialogs};
}
async function visibility(p, selector, expected) {
  assert.equal(await p.locator(selector).first().isVisible(),expected,selector);
}
async function phase(p,key) {
  await p.locator(benchPhase+'[data-pitch-phase="'+key+'"]').waitFor({state:'attached'});
  await visibility(p,'.pitch-result-section',key==='pitch');
  await visibility(p,'.at-bat-completion',key==='result');
}
async function doPitch(p,result,wantBalls,wantStrikes) {
  const prev = await p.evaluate(()=>gameManager.currentAtBat?.pitches?.length ?? 0);
  await p.click('.pitch-result-btn[data-result="'+result+'"]');
  await p.click('#recordPitch');
  await p.waitForFunction(([n,b,s])=>(gameManager.currentAtBat?.pitches?.length ?? 0)===n&&gameManager.currentGame.balls===b&&gameManager.currentGame.strikes===s,[prev+1,wantBalls,wantStrikes]);
  await p.waitForFunction(()=>!document.querySelector('.pitch-result-btn.selected'));
}
async function saveResume(p,{deferVisible=false}={}) {
  const dialog = p.waitForEvent('dialog');
  await p.click('#saveGame');await dialog;
  await p.reload();await p.click('#loadGameBtn'); await p.locator('.load-game-btn').first().click();
  if (!deferVisible) await p.locator('#recordPitch').waitFor();
  else await p.locator(benchPhase).waitFor({state:'attached'});
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined});
  try {
    {
      const {p,ctx,errors,dialogs}=await setup(browser,{runners:true});
      await phase(p,'pitch');
      assert.equal(await p.locator('#recordPitch').isDisabled(),true);
      await visibility(p,'#undoLastPitch',false);
      await visibility(p,'#baserunningSection summary',true);await visibility(p,'#runnerSelect',false);
      await p.click('#baserunningSection summary');await visibility(p,'#runnerSelect',true);
      await p.click('#baserunningSection summary');await visibility(p,'#runnerSelect',false);
      for (const [a,b,s] of [['ball',1,0],['ball',2,0],['ball',3,0],['strike_looking',3,1]]) {
        await doPitch(p,a,b,s);await clearInterruption(p);await phase(p,'pitch');
      }
      await doPitch(p,'foul',3,2);
      await phase(p,'resume');await visibility(p,'#resumePlayBtn',true);
      await clearInterruption(p);await phase(p,'pitch');
      await doPitch(p,'ball',4,2);
      await phase(p,'result');await visibility(p,'#recordPitch',false);await visibility(p,'#baserunningSection summary',false);
      await p.waitForFunction(() => {
        const b = document.querySelector('#atBatResultButtons [data-result="walk"]');
        if (!b) return false;
        const r = b.getBoundingClientRect();
        return b.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
      });
      assert.equal(await p.locator('#current-batter-name').textContent(),'打者不明');
      assert.match(await p.locator('#first-runner-name').textContent(),/^走者不明(?: [*])?$/);
      if (process.env.UX_SCREENSHOT) {
        await p.screenshot({path:process.env.UX_SCREENSHOT});
        const geometry = await p.locator('#completeAtBat').boundingBox();
        assert.ok(geometry.height>=44 && geometry.x >= 0 && geometry.x+geometry.width <=390.5);
      }
      assert.deepEqual(await p.locator(res).evaluateAll(b=>b.map(x=>x.dataset.result)),['walk','intentional_walk']);
      assert.equal(await p.locator('#completeAtBat').isDisabled(),true);
      await visibility(p,'#atBatResultDetail',false);
      await p.click('.bench-pitch-note summary');await visibility(p,'#atBatResultDetail',true);
      await visibility(p,'#atBatRbis',false);
      await p.click('.bench-pitch-note summary');
      await saveResume(p,{deferVisible:true});await phase(p,'result');
      await p.click(res+'[data-result="walk"]');
      assert.equal(await p.locator('#completeAtBat').isEnabled(),true);
      await p.click('#completeAtBat');
      await p.waitForFunction(() => !gameManager.currentAtBat || document.querySelector('.apply-advancement, #additionalPlayModal:not(.modal--hidden)')).catch(async error=>{
        console.log('walk diagnostics',JSON.stringify({dialogs,errors,ui:await p.evaluate(()=>({score:gameManager.currentGame.awayScore, status:gameManager.currentGame.status, balls:gameManager.currentGame.balls, strikes:gameManager.currentGame.strikes, pitches:gameManager.currentAtBat?.pitches?.length, phase:document.querySelector('.bench-pitch-focus')?.dataset.pitchPhase, result:document.querySelector('.at-bat-result-btn.selected')?.dataset.result, modal:[...document.querySelectorAll('.modal')].filter(x=>x.getClientRects().length).map(x=>x.id+' '+x.className) }))}));
        throw error;
      });
      if (await p.locator('.apply-advancement:visible').count()) {
        for (const [selector, value] of [['#third-runner-result','home'],['#second-runner-result','3B'],['#first-runner-result','2B'],['#batter-result','1B']]) {
          if (await p.locator(selector).count()) await p.selectOption(selector,value);
        }
        await p.click('.apply-advancement:visible');
      }
      await clearInterruption(p);
      await p.waitForFunction(()=>gameManager.currentGame.awayScore===5 && !gameManager.currentAtBat);
      await clearInterruption(p);
      await phase(p,'pitch');
      const data = await p.evaluate(async()=>{const g = gameManager.currentGame;const innings=await storage.getInningsByGame(g.id);const at=(await Promise.all(innings.map(i=>storage.getAtBatsByInning(i.id)))).flat();return {score:[g.awayScore,g.homeScore],outs:g.outs,bases:Object.values(g.runnersOnBase).map(Boolean),result:at[0]?.result,pitches:await storage.getPitchesByAtBat(at[0].id)};});
      assert.deepEqual(data.score,[5,10]);assert.equal(data.outs,2);assert.deepEqual(data.bases,[true,true,true]);assert.equal(data.result,'walk');
      assert.deepEqual(data.pitches.map(p=>p.result),['ball','ball','ball','strike_looking','foul','ball']);assert.deepEqual(errors,[]);
      await saveResume(p);await phase(p,'pitch');assert.equal(await p.evaluate(()=>gameManager.currentGame.awayScore),5);
      console.log('PASS mobile: runner disclosure, six-pitch walk, dead ball, 4B reopen, scoring and final reopen');
      await ctx.close();
    }
    {
      const {p,ctx,errors}=await setup(browser,{strikes:2,viewport:{width:1280,height:850}});
      await doPitch(p,'strike_swinging',0,3);await phase(p,'result');
      const types = await p.locator(res).evaluateAll(b=>b.map(x=>x.dataset.result));
      assert.ok(types.includes('strikeout')&&!types.includes('walk'));
      await p.click('#undoLastPitch');
      await p.waitForFunction(()=>gameManager.currentGame.strikes===2);
      await phase(p,'pitch');await visibility(p,'#completeAtBat',false);
      assert.deepEqual(errors,[]);console.log('PASS desktop: 3S choice and undo to pitch');
      await ctx.close();
    }
    {
      const {p,ctx,errors}=await setup(browser,{});
      await doPitch(p,'hit',0,0);await phase(p,'result');
      await visibility(p,res+'[data-result="single"]',true);
      await visibility(p,res+'[data-result="walk"]',false);
      await saveResume(p,{deferVisible:true});await phase(p,'result');
      await visibility(p,res+'[data-result="single"]',true);
      await visibility(p,'#recordPitch',false);
      assert.deepEqual(errors,[]);console.log('PASS mobile: fair-ball result is required even after reopen');
      await ctx.close();
    }
    {
      const {p,ctx,errors}=await setup(browser,{mode:'tv'});
      assert.equal(await p.locator(benchPhase).count(),0);
      await visibility(p,'.pitch-result-section',true);await visibility(p,'.at-bat-completion',true);
      assert.deepEqual(errors,[]);
      console.log('PASS TV mode unchanged');
      await ctx.close();
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
