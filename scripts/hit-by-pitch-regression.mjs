// 球ごと記録の「死球」ボタンの回帰テスト（打順が進む / 押し出しは1点 / 自責・責任投手の引き継ぎ）
// 実行: npm run test:hbp
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mimeTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
const server = http.createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
    const filePath = path.resolve(rootDir, pathname === '/' ? 'index.html' : pathname.slice(1));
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
  await page.locator('#recordingLevel').selectOption('pitch');
  await page.locator('#gameSetupForm button[type="submit"]').click();
  const complete = page.locator('#completePlayerSetup');
  await complete.waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
  if (await complete.isVisible()) await complete.click();
  await page.waitForTimeout(300);
}

async function pitch(page, result) {
  await page.locator(`.pitch-result-btn[data-result="${result}"]`).click();
  await page.locator('#recordPitch').click();
  await page.waitForTimeout(500);
}

const state = (page) => page.evaluate(() => {
  const game = gameManager.currentGame;
  return {
    order: gameManager.getCurrentBatter().battingOrder,
    shownOrder: document.querySelector('#currentBatterDisplayPitch .order')?.textContent,
    occupied: ['first', 'second', 'third'].filter((base) => game.runnersOnBase[base]),
    earned: game.runnersEarnedStatus,
    pitcher: game.runnersResponsiblePitcher,
    score: game.awayScore,
    runs: gameManager.currentInning.runs,
    earnedRuns: gameManager.currentInning.earnedRuns || 0,
    balls: game.balls,
  };
});

let failures = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : `: ${JSON.stringify(got)} (期待 ${JSON.stringify(want)})`}`);
};

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await startGame(page, `http://127.0.0.1:${server.address().port}`);

  await pitch(page, 'ball');
  await pitch(page, 'hit_by_pitch');
  let now = await state(page);
  check('死球の後は2番', now.order, 2);
  check('打者表示が2番', now.shownOrder?.startsWith('2'), true);
  check('走者は一塁', now.occupied, ['first']);
  check('ボールカウントは0', now.balls, 0);

  for (const order of [3, 4]) {
    await pitch(page, 'hit_by_pitch');
    check(`続く死球の後は${order}番`, (await state(page)).order, order);
  }

  // 満塁。三塁走者は自責対象、二塁走者は非自責かつ前の投手の責任にして引き継ぎを確認する
  await page.evaluate(() => {
    gameManager.currentGame.runnersEarnedStatus.second = false;
    gameManager.currentGame.runnersResponsiblePitcher.second = 'old-pitcher';
  });
  await pitch(page, 'hit_by_pitch');
  now = await state(page);
  check('押し出しの後は5番', now.order, 5);
  check('打者表示が5番', now.shownOrder?.startsWith('5'), true);
  check('押し出しは1点', now.score, 1);
  check('イニング得点も1点', now.runs, 1);
  check('自責点は1', now.earnedRuns, 1);
  check('満塁のまま', now.occupied, ['first', 'second', 'third']);
  check('非自責が三塁へ引き継がれる', now.earned.third, false);
  check('責任投手が三塁へ引き継がれる', now.pitcher.third, 'old-pitcher');
  check('画面エラーなし', errors, []);
} finally {
  await browser.close();
  server.close();
}
console.log(failures ? `Result: ${failures} failed` : 'Result: all passed');
if (failures) process.exitCode = 1;
