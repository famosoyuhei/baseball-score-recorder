// 走者調整画面の回帰テスト（「残留」「帰塁」の走者が塁に残る / 本塁アウトは得点にならない）
// 実行: npm run test:runner-adjustment
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

// OLD は交代前の投手。走者の非自責・責任投手が引き継がれるかを見る
const OLD = 'old-pitcher';
const unearned = (...bases) => Object.fromEntries(bases.map((base) => [base, { earned: false, pitcher: OLD }]));

const cases = [
  {
    name: 'フライアウトで二塁走者が帰塁',
    result: 'flyout', runners: { second: 'batter' }, select: { second: 'return' },
    expect: { occupied: ['second'], outs: 1, runs: 0, keep: { second: 'second' } },
  },
  {
    name: 'ライナーアウトで満塁の全走者が帰塁',
    result: 'lineout', runners: { first: 'batter', second: 'first', third: true },
    select: { first: 'return', second: 'return', third: 'return' },
    expect: { occupied: ['first', 'second', 'third'], outs: 1, runs: 0, keep: { first: 'first', second: 'second', third: 'third' } },
  },
  {
    name: 'ゴロアウトで三塁走者が残留',
    result: 'groundout', runners: { third: 'batter' }, select: { third: 'stay' },
    expect: { occupied: ['third'], outs: 1, runs: 0, keep: { third: 'third' } },
  },
  {
    name: 'ゴロアウトで二塁走者が三塁へ進塁',
    result: 'groundout', runners: { second: 'batter' }, select: { second: '3B' },
    expect: { occupied: ['third'], outs: 1, runs: 0, keep: { third: 'second' } },
  },
  {
    name: '単打で三塁走者が残留',
    result: 'single', runners: { third: 'batter' }, select: { third: 'stay' },
    expect: { occupied: ['first', 'third'], outs: 0, runs: 0, keep: { third: 'third' } },
  },
  {
    name: '振り逃げ成功で二塁走者が残留',
    result: 'strikeout_passed_ball', runners: { second: 'batter' }, select: { batter: '1B', second: 'stay' },
    expect: { occupied: ['first', 'second'], outs: 0, runs: 0, keep: { second: 'second' } },
  },
  {
    name: '代走の名前は残留しても保たれる',
    result: 'groundout', runners: { second: { name: '代走太郎' } }, select: { second: 'stay' },
    expect: { occupied: ['second'], outs: 1, runs: 0, keep: { second: 'second' }, names: { second: '代走太郎' } },
  },
  {
    name: 'ゴロアウトで三塁走者が本塁でアウト',
    result: 'groundout', runners: { third: 'batter' }, select: { third: '3B-home-out' },
    expect: { occupied: [], outs: 2, runs: 0, keep: {} },
  },
  {
    name: 'フライアウトで三塁走者がタッチアップ失敗',
    result: 'flyout', runners: { third: 'batter' }, select: { third: 'home-out' },
    expect: { occupied: [], outs: 2, runs: 0, keep: {} },
  },
  {
    name: '単打で三塁走者が本塁でアウト',
    result: 'single', runners: { third: 'batter' }, select: { third: 'home-out' },
    expect: { occupied: ['first'], outs: 1, runs: 0, keep: {} },
  },
  {
    // 刺された走者ではなく生還した走者で自責点を数え、打者走者は刺された走者の責任投手を引き継ぐ
    name: '単打で三塁走者が本塁アウト、二塁走者が生還',
    result: 'single', runners: { second: 'batter', third: 'first' }, select: { third: 'home-out', second: 'home' },
    state: { second: { earned: true, pitcher: null }, third: { earned: false, pitcher: OLD } },
    expect: { occupied: ['first'], outs: 1, runs: 1, keep: {}, earnedRuns: 1, pitcher: { first: OLD } },
  },
];

const server = http.createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
    const filePath = path.resolve(rootDir, pathname === '/' ? 'index.html' : pathname.slice(1));
    if (!filePath.startsWith(rootDir)) throw new Error('forbidden');
    const body = await fs.readFile(filePath);
    response.writeHead(200, { 'Content-Type': mimeTypes[path.extname(filePath)] || 'application/octet-stream' });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
});

async function startGame(page, baseUrl) {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.locator('#startBtn').click();
  await page.locator('#homeTeam').fill('ホーム');
  await page.locator('#awayTeam').fill('アウェイ');
  await page.locator('#recordingLevel').selectOption('batter');
  await page.locator('#gameSetupForm button[type="submit"]').click();
  const complete = page.locator('#completePlayerSetup');
  await complete.waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
  if (await complete.isVisible()) await complete.click();
  await page.waitForTimeout(300);
}

async function runCase(page, testCase) {
  const runnerBases = Object.keys(testCase.runners);

  await page.evaluate(async ({ result, runners, earnedAndPitcher }) => {
    const game = gameManager.currentGame;
    const batter = gameManager.getCurrentBatter();
    await gameManager.startAtBat(batter.name, batter.battingOrder);
    game.runnersOnBase = { first: null, second: null, third: null, ...runners };
    game.runnersEarnedStatus = { first: true, second: true, third: true };
    game.runnersResponsiblePitcher = { first: null, second: null, third: null };
    for (const [base, state] of Object.entries(earnedAndPitcher)) {
      game.runnersEarnedStatus[base] = state.earned;
      game.runnersResponsiblePitcher[base] = state.pitcher;
    }
    app.showRunnerAdvancementModal(result, '', gameManager.calculateRunnerAdvancement(result), batter);
  }, { result: testCase.result, runners: testCase.runners, earnedAndPitcher: testCase.state || unearned(...runnerBases) });

  for (const [runner, value] of Object.entries(testCase.select)) {
    const id = runner === 'batter' ? '#batter-result' : `#${runner}-runner-result`;
    await page.locator(`.runner-modal ${id}`).selectOption(value);
  }
  const preview = await page.locator('.runner-modal #calculatedRunners').textContent();
  const previewScore = await page.locator('.runner-modal #calculatedScores').textContent();
  const previewOuts = await page.locator('.runner-modal #calculatedOuts').textContent();
  await page.locator('.runner-modal .apply-advancement').click();
  const noMorePlay = page.locator('#noAdditionalPlayBtn');
  if (await noMorePlay.isVisible()) await noMorePlay.click();
  await page.waitForTimeout(300);

  const actual = await page.evaluate(() => {
    const game = gameManager.currentGame;
    return {
      runners: game.runnersOnBase,
      earned: game.runnersEarnedStatus,
      pitcher: game.runnersResponsiblePitcher,
      outs: game.outs,
      runs: game.awayScore,
      earnedRuns: gameManager.currentInning.earnedRuns || 0,
    };
  });

  const { expect } = testCase;
  const failures = [];
  const check = (label, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${label}: ${JSON.stringify(got)} (期待 ${JSON.stringify(want)})`);
  };
  const labels = { first: '1塁', second: '2塁', third: '3塁' };
  check('塁上', ['first', 'second', 'third'].filter((base) => actual.runners[base]), expect.occupied);
  check('計算結果の表示', preview, `結果: ${expect.occupied.map((base) => labels[base]).join('・') || 'ランナーなし'}`);
  check('得点の表示', previewScore, `得点: ${expect.runs}点`);
  check('アウトの表示', previewOuts, `アウト: +${expect.outs}`);
  check('アウト', actual.outs, expect.outs);
  check('得点', actual.runs, expect.runs);
  for (const [base] of Object.entries(expect.keep)) {
    check(`${base} の非自責`, actual.earned[base], false);
    check(`${base} の責任投手`, actual.pitcher[base], OLD);
  }
  if (expect.earnedRuns !== undefined) check('自責点', actual.earnedRuns, expect.earnedRuns);
  for (const [base, pitcher] of Object.entries(expect.pitcher || {})) {
    check(`${base} の責任投手`, actual.pitcher[base], pitcher);
  }
  for (const [base, name] of Object.entries(expect.names || {})) {
    check(`${base} の走者名`, actual.runners[base]?.name, name);
  }
  return failures;
}

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
let passed = 0;

try {
  for (const testCase of cases) {
    const context = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1366, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await startGame(page, baseUrl);
      const failures = [...await runCase(page, testCase), ...errors];
      if (failures.length === 0) passed += 1;
      console.log(`${failures.length === 0 ? 'PASS' : 'FAIL'} ${testCase.name}`);
      failures.forEach((failure) => console.log(`  - ${failure}`));
    } catch (error) {
      console.log(`FAIL ${testCase.name}\n  - ${error.message}`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

console.log(`Result: ${passed}/${cases.length} passed`);
if (passed !== cases.length) process.exitCode = 1;
