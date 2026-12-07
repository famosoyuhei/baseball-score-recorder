// 回帰テスト: カウントの丸（ボール・ストライク・アウト）と現在打者カードが記録に追従すること
// 実行: npm run test:count-card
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

async function startGame(page, baseUrl, level) {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.locator('#startBtn').click();
  await page.locator('#homeTeam').fill('ホーム');
  await page.locator('#awayTeam').fill('アウェイ');
  await page.locator('#recordingLevel').selectOption(level);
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

// 打席結果ボタンと同じ確定処理を呼ぶ
async function atBat(page, result) {
  await page.evaluate(async (value) => {
    const batter = gameManager.getCurrentBatter();
    await gameManager.startAtBat(batter.name, batter.battingOrder);
    await app.finalizeAtBat(value, '', gameManager.calculateRunnerAdvancement(value), batter);
  }, result);
  await page.waitForTimeout(400);
}

// 打順を戻して同じ打者のカードを表示する
async function showBatter(page, order) {
  await page.evaluate((value) => {
    gameManager.currentBattingOrder[gameManager.currentGame.isTopHalf ? 'away' : 'home'] = value;
    app.updateGameDisplay();
  }, order);
  await page.waitForTimeout(400);
}

const dots = (page) => page.evaluate(() => Object.fromEntries(
  ['ball', 'strike', 'out'].map((type) => [type, document.querySelectorAll(`[id^="${type}"].active:is(.count-dot, .out-dot)`).length])
));

const card = (page) => page.evaluate(() => {
  const text = (id) => document.getElementById(id).textContent.trim();
  return {
    number: text('currentBatterNumber'),
    name: text('currentBatterName'),
    today: text('todayAtBats'),
    avg: text('battingAvg'),
    obp: text('onBaseAvg'),
    rbi: text('batterRBI'),
  };
});

let failures = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : `: ${JSON.stringify(got)} (期待 ${JSON.stringify(want)})`}`);
};
const stats = (today, avg, obp, rbi) => ({ number: '1', name: '打者', today, avg, obp, rbi });

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const errors = [];
const openPage = async () => {
  const context = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => dialog.accept());
  return page;
};
try {
  // ---- 球ごと記録: 画面操作で丸が追従する ----
  let page = await openPage();
  await startGame(page, baseUrl, 'pitch');
  await pitch(page, 'ball');
  check('ボール1の丸', await dots(page), { ball: 1, strike: 0, out: 0 });
  await pitch(page, 'strike_looking');
  check('ストライク1の丸', await dots(page), { ball: 1, strike: 1, out: 0 });
  await pitch(page, 'hit_by_pitch');
  check('打席終了で丸が消える', await dots(page), { ball: 0, strike: 0, out: 0 });
  check('打者カードが2番になる', (await card(page)).number, '2');

  // ---- 打者ごと記録: アウトの丸 ----
  page = await openPage();
  await startGame(page, baseUrl, 'batter');
  await atBat(page, 'groundout');
  check('アウト1の丸', (await dots(page)).out, 1);
  await atBat(page, 'flyout');
  check('アウト2の丸', (await dots(page)).out, 2);
  check('打者カードが3番になる', (await card(page)).number, '3');
  await atBat(page, 'groundout');
  check('チェンジでアウトの丸が消える', (await dots(page)).out, 0);
  check('裏は相手の1番で成績なし', await card(page), stats('0-0', '.---', '.---', '0'));

  // ---- 打者カードの成績 ----
  page = await openPage();
  await startGame(page, baseUrl, 'batter');
  await atBat(page, 'single');
  await showBatter(page, 1);
  check('単打: 1-1', await card(page), stats('1-1', '1.000', '1.000', '0'));
  await atBat(page, 'walk');
  await showBatter(page, 1);
  check('四球は打数に含めない', await card(page), stats('1-1', '1.000', '1.000', '0'));
  await atBat(page, 'flyout');
  await showBatter(page, 1);
  check('凡退で打率が下がる', await card(page), stats('1-2', '.500', '.666', '0'));
  await atBat(page, 'sacrifice_fly');
  await showBatter(page, 1);
  check('犠飛は出塁率の分母に含める', (await card(page)).obp, '.500');
  await atBat(page, 'hit_by_pitch');
  await showBatter(page, 1);
  check('死球は出塁率に含める', (await card(page)).obp, '.600');
  const before = await card(page);
  await atBat(page, 'homerun');
  await showBatter(page, 1);
  const after = await card(page);
  check('本塁打: 2-3', after.today, '2-3');
  check('本塁打で打点が増える', Number(after.rbi) > Number(before.rbi), true);
  await page.evaluate(() => app.undoLastAtBat());
  await page.waitForTimeout(600);
  await showBatter(page, 1);
  check('取り消すと成績が戻る', await card(page), before);

  // 選手名が登録されていれば名前を表示し、翻訳の再適用で消えない
  await page.evaluate(() => {
    gameManager.currentGame.players.away.find((player) => player.battingOrder === 2).name = '山田';
    app.updateGameDisplay();
  });
  await showBatter(page, 2);
  await page.evaluate(() => i18n.updatePageContent());
  check('登録名を表示', (await card(page)).name, '山田');
  await showBatter(page, 3);
  check('未登録の打者は「打者」に戻る', (await card(page)).name, '打者');

  check('画面エラーなし', errors, []);
} finally {
  await browser.close();
  server.close();
}
console.log(failures ? `Result: ${failures} failed` : 'Result: all passed');
if (failures) process.exitCode = 1;
