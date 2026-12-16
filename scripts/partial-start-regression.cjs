// 途中から記録・最終スコア追記・v2バックアップの受け入れテスト
// 使い方: NEW_URL=http://127.0.0.1:4330/ OLD_URL=http://127.0.0.1:4331/ CHROME_PATH=... node scripts/partial-start-regression.cjs
// OLD_URL は旧版（v192）を配信したURL。未指定なら旧版との相互確認はスキップする。
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const NEW_URL = process.env.NEW_URL || 'http://127.0.0.1:4330/';
const OLD_URL = process.env.OLD_URL || '';
const results = [];

async function check(name, fn) {
    try {
        await fn();
        results.push({ name, ok: true });
        console.log(`PASS ${name}`);
    } catch (error) {
        results.push({ name, ok: false, error: error.message });
        console.log(`FAIL ${name}: ${error.message}`);
    }
}

async function openApp(context, url) {
    const page = await context.newPage();
    page.on('pageerror', e => console.log('  pageerror:', e.message));
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof gameManager !== 'undefined' && typeof storage !== 'undefined');
    return page;
}

// 途中開始の試合を UI から作る（6回裏 ビジター2 対 ホーム3、1死一・三塁、2B2S）
async function startPartialViaUi(page) {
    await page.click('#startBtn');
    await page.fill('#homeTeam', 'ホーム');
    await page.fill('#awayTeam', 'ビジター');
    await page.check('#partialStartEnabled');
    await page.fill('#partialInningNo', '6');
    await page.selectOption('#partialHalf', 'bottom');
    await page.fill('#partialOuts', '1');
    await page.fill('#partialBalls', '2');
    await page.fill('#partialStrikes', '2');
    await page.fill('#partialAwayScore', '2');
    await page.fill('#partialHomeScore', '3');
    await page.check('#partialRunnerFirst');
    await page.check('#partialRunnerThird');
    await page.click('#gameSetupForm button[type="submit"]');
    await page.waitForFunction(() => !!gameManager.currentGame);
    // 選手登録は空欄のまま進める
    const complete = await page.$('#completePlayerSetup');
    if (complete) await complete.click();
    await page.waitForFunction(() => !!gameManager.currentGame?.id);
    return page.evaluate(() => gameManager.currentGame.id);
}

async function countGames(page) {
    return page.evaluate(() => new Promise((resolve, reject) => {
        const req = indexedDB.open('BaseballScoreDB');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
            const db = req.result;
            const store = db.transaction('games').objectStore('games');
            const c = store.count();
            c.onsuccess = () => { db.close(); resolve(c.result); };
            c.onerror = () => reject(c.error);
        };
    }));
}

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.CHROME_PATH || process.env.BASEBALL_CHROMIUM_PATH,
        args: ['--no-sandbox']
    });

    // ---- A: 途中開始・再読込・1球・Undo ----
    {
        const ctx = await browser.newContext();
        const page = await openApp(ctx, NEW_URL);
        let gameId;

        await check('A1 途中開始の状態（開始状態・0球の打席・不明走者）', async () => {
            gameId = await startPartialViaUi(page);
            const s = await page.evaluate(() => {
                const g = gameManager.currentGame;
                return {
                    kind: g.recordingCoverage?.kind,
                    inning: g.currentInning, top: g.isTopHalf,
                    away: g.awayScore, home: g.homeScore, outs: g.outs, balls: g.balls, strikes: g.strikes,
                    first: g.runnersOnBase.first?.unknownOrigin, third: g.runnersOnBase.third?.unknownOrigin,
                    resp: g.runnersResponsiblePitcher.first, pitches: gameManager.currentAtBat?.pitches.length,
                    atBatPlayer: gameManager.currentAtBat?.playerId
                };
            });
            assert.equal(s.kind, 'partial');
            assert.deepEqual([s.inning, s.top, s.away, s.home, s.outs, s.balls, s.strikes], [6, false, 2, 3, 1, 2, 2]);
            assert.equal(s.first, true);
            assert.equal(s.third, true);
            assert.equal(s.resp, 'unknown');
            assert.equal(s.pitches, 0);
            assert.equal(s.atBatPlayer, null);
        });

        await check('A2 再読込後も 2B2S を保持し 0 球のまま', async () => {
            await page.reload({ waitUntil: 'load' });
            await page.waitForFunction(() => typeof gameManager !== 'undefined');
            const s = await page.evaluate(async (id) => {
                await gameManager.loadGame(id);
                const g = gameManager.currentGame;
                return { balls: g.balls, strikes: g.strikes, outs: g.outs, pitches: gameManager.currentAtBat?.pitches.length ?? -1 };
            }, gameId);
            assert.deepEqual(s, { balls: 2, strikes: 2, outs: 1, pitches: 0 });
        });

        await check('A3 再読込後の1球目で 3B2S、履歴は1件、Undoで 2B2S/0球に戻り、それ以上戻れない', async () => {
            const after = await page.evaluate(async () => {
                await gameManager.recordPitch({ result: 'ball' });
                const g = gameManager.currentGame;
                const before = { balls: g.balls, strikes: g.strikes, pitches: gameManager.currentAtBat?.pitches.length };
                const canUndoOne = gameManager.journalCanUndo();
                await gameManager.journalUndo();
                const g2 = gameManager.currentGame;
                return {
                    before, canUndoOne,
                    undone: { balls: g2.balls, strikes: g2.strikes, pitches: gameManager.currentAtBat?.pitches.length },
                    canUndoAgain: gameManager.journalCanUndo()
                };
            });
            assert.deepEqual(after.before, { balls: 3, strikes: 2, pitches: 1 });
            assert.equal(after.canUndoOne, true);
            assert.deepEqual(after.undone, { balls: 2, strikes: 2, pitches: 0 });
            assert.equal(after.canUndoAgain, false);
        });

        await check('A4 不明打者の三振は後から登録した1番打者に付かない', async () => {
            const stats = await page.evaluate(async (id) => {
                await gameManager.recordAtBatResult('strikeout', '', 0, 0, null, {});
                await gameManager.saveGame();
                const p = new Player('新人', 'home', '投', 1);
                p.battingOrder = 1;
                p.isActive = true;
                gameManager.currentGame.players.home.push(p);
                await gameManager.saveGame();
                await gameManager.loadGame(id);
                const reg = gameManager.currentGame.players.home.find(x => x.name === '新人');
                return { k: reg?.stats?.strikeouts ?? 0, ab: reg?.stats?.atBats ?? 0 };
            }, gameId);
            assert.equal(stats.k, 0);
            assert.equal(stats.ab, 0);
        });

        let before, after;
        await check('A5 最終スコア 4-5 を追記、離席時 2-3 を残し、個人成績と打席は変えない', async () => {
            before = await page.evaluate(() => JSON.stringify({
                innings: gameManager.currentGame.innings,
                players: gameManager.currentGame.players
            }));
            const res = await page.evaluate(async () => {
                await gameManager.appendReportedFinal(4, 5);
                return gameManager.currentGame.recordingCoverage;
            });
            assert.deepEqual(res.reportedFinal && [res.reportedFinal.awayScore, res.reportedFinal.homeScore], [4, 5]);
            assert.deepEqual(res.leftAt && [res.leftAt.awayScore, res.leftAt.homeScore], [2, 3]);
            after = await page.evaluate(() => JSON.stringify({
                innings: gameManager.currentGame.innings,
                players: gameManager.currentGame.players
            }));
            assert.equal(after, before);
        });

        await check('A6 最終スコア 1-5 は拒否される', async () => {
            const err = await page.evaluate(async () => {
                try { await gameManager.appendReportedFinal(1, 5); return null; } catch (e) { return e.message; }
            });
            assert.ok(err && /lower/.test(err));
        });

        await check('A7 最終スコアは再読込後も残る', async () => {
            const cov = await page.evaluate(async (id) => {
                await gameManager.loadGame(id);
                return gameManager.currentGame.recordingCoverage.reportedFinal;
            }, gameId);
            assert.deepEqual([cov.awayScore, cov.homeScore], [4, 5]);
        });

        await ctx.close();
    }

    // ---- D: バックアップ v2 の書き出し・検証・取り込み ----
    let v2Bundle;
    {
        const ctx = await browser.newContext();
        const page = await openApp(ctx, NEW_URL);
        const gameId = await startPartialViaUi(page);
        await page.evaluate(() => gameManager.appendReportedFinal(4, 5));

        await check('D1 途中開始の試合は v2 形式で書き出される', async () => {
            v2Bundle = await page.evaluate(async (id) => app.buildSavedGameExportBundle(id), gameId);
            assert.equal(v2Bundle.format, 'baseball-score-game-export-v2');
            assert.equal(v2Bundle.formatVersion, 2);
            assert.equal(v2Bundle.game.recordingCoverage.kind, 'partial');
        });

        await check('D2 v2 は検証を通り、不正な版は拒否される', async () => {
            const r = await page.evaluate((b) => ({
                ok: app.validateBackupBundle(b),
                badVersion: app.validateBackupBundle({ ...b, formatVersion: 3 }),
                noStart: app.validateBackupBundle({ ...b, game: { ...b.game, recordingCoverage: null } })
            }), v2Bundle);
            assert.equal(r.ok, null);
            assert.notEqual(r.badVersion, null);
            assert.notEqual(r.noStart, null);
        });

        await check('D3 v2 を取り込むと開始状態・最終結果・ID付け替え後の打席が保たれる', async () => {
            const newId = await page.evaluate(async (b) => app.importSavedGameBackupBundle(b), v2Bundle);
            const r = await page.evaluate(async (id) => {
                await gameManager.loadGame(id);
                const g = gameManager.currentGame;
                return {
                    kind: g.recordingCoverage.kind,
                    start: g.recordingCoverage.knownStart.outs,
                    final: [g.recordingCoverage.reportedFinal.awayScore, g.recordingCoverage.reportedFinal.homeScore],
                    leftAt: [g.recordingCoverage.leftAt.awayScore, g.recordingCoverage.leftAt.homeScore],
                    innings: g.innings.length
                };
            }, newId);
            assert.equal(r.kind, 'partial');
            assert.equal(r.start, 1);
            assert.deepEqual(r.final, [4, 5]);
            assert.deepEqual(r.leftAt, [2, 3]);
            assert.equal(r.innings, v2Bundle.innings.length);
        });

        await ctx.close();
    }

    // ---- R: 通常の試合（1回表開始）は従来形式のまま ----
    {
        const ctx = await browser.newContext();
        const page = await openApp(ctx, NEW_URL);
        await check('R1 通常の試合は従来形式（v1）で、1回表から始まる', async () => {
            await page.click('#startBtn');
            await page.fill('#homeTeam', 'ホーム');
            await page.fill('#awayTeam', 'ビジター');
            await page.click('#gameSetupForm button[type="submit"]');
            await page.waitForFunction(() => !!gameManager.currentGame?.id);
            const complete = await page.$('#completePlayerSetup');
            if (complete) await complete.click();
            const r = await page.evaluate(async () => {
                const g = gameManager.currentGame;
                const b = await app.buildSavedGameExportBundle(g.id);
                return { cov: g.recordingCoverage ?? null, inning: g.currentInning, top: g.isTopHalf, format: b.format, v: b.formatVersion };
            });
            assert.equal(r.cov, null);
            assert.deepEqual([r.inning, r.top], [1, true]);
            assert.deepEqual([r.format, r.v], ['baseball-score-game-export', 1]);
        });
        await ctx.close();
    }

    // ---- X: 旧版との相互確認 ----
    if (OLD_URL) {
        await check('X1 旧版（v192）は v2 を取り込まず、件数は変わらない', async () => {
            const ctx = await browser.newContext();
            const page = await openApp(ctx, OLD_URL);
            const before = await countGames(page);
            const ok = await page.evaluate(async (b) => {
                const file = new File([JSON.stringify(b)], 'v2.json', { type: 'application/json' });
                return app.importSavedGameBackupFile(file).then(id => id ?? null);
            }, v2Bundle);
            const after = await countGames(page);
            assert.equal(ok, null);
            assert.equal(after, before);
            await ctx.close();
        });

        await check('X2 旧版で書き出した通常試合（v1）を新版が取り込める', async () => {
            const oldCtx = await browser.newContext();
            const oldPage = await openApp(oldCtx, OLD_URL);
            const bundle = await oldPage.evaluate(async () => {
                const g = await gameManager.createNewGame('ホーム', 'ビジター', 'inning', 'basic', 'bench');
                return app.buildSavedGameExportBundle(g.id);
            });
            await oldCtx.close();
            assert.equal(bundle.format, 'baseball-score-game-export');

            const ctx = await browser.newContext();
            const page = await openApp(ctx, NEW_URL);
            const problem = await page.evaluate((b) => app.validateBackupBundle(b), bundle);
            assert.equal(problem, null);
            await ctx.close();
        });
    }

    await browser.close();
    const failed = results.filter(r => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    process.exit(failed.length ? 1 : 0);
})().catch(error => {
    console.error(error);
    process.exit(1);
});
