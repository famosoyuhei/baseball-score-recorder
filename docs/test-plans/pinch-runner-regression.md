# 代走・強制守備交代の実UI回帰

## 対象

- 基準版: v189 / `f12552d`。
- 一球記録・標準・TVで、選手交代画面から代走を登録する経路。
- 代打・代走後の強制守備位置確定と、次の半イニングへの遷移。
- 既存の未追跡ファイル `baseball-v185.patch` は変更しない。

## 実行

```powershell
npm run test:pinch-runner
npm run test:mandatory-defense
npm run test:ai-matrix
npm run build
```

個別実行:

```powershell
node scripts/pinch-runner-regression.mjs runner
node scripts/pinch-runner-regression.mjs mandatory
node scripts/pinch-runner-regression.mjs legacy
```

既知の不具合版での確認（作業ツリーを書き換えず、ブラウザーへのJS応答を指定コミットの内容に差し替える）:

```powershell
$env:BASEBALL_BASELINE='f12552d'
node scripts/pinch-runner-regression.mjs runner
node scripts/pinch-runner-regression.mjs mandatory
Remove-Item Env:BASEBALL_BASELINE
```

基準版では代走の `playerId` が欠ける検証と、守備位置確定時の
`this.updateUI is not a function` の検証が失敗する。

## シナリオと検証値

通常の試合進行・交代・取消・保存・再開はPlaywrightから画面を操作する。
`evaluate` は状態の読み取りに使う。例外は明示した旧形式保存データの作成と、
保存失敗時の挙動を確認するための障害注入だけとする。

### 代走

1. 単打／二塁打／三塁打で出塁し、次打者にボールを1球記録。
2. 対象塁に代走を登録。
3. 別ID・元の打順・旧選手の退場・同じ打順の出場選手が1人であることを確認。
4. 元の打席と成績、他の走者、責任投手、自責候補、得点、アウト、現在打席、カウントを比較。
5. 前プレー取消で交代だけを戻し、再登録して名簿が重複しないことを確認。
6. 保存・ページ再読み込み・一覧から再開し、同じ選手IDを確認。
7. 盗塁の個人成績と進塁後の責任投手・自責候補を確認。
8. 二塁のケースは他の走者を残し、代走がその後の単打で得点することも確認。
9. 三塁のケースは出塁後に投手を交代し、本盗の失点・自責点が元の責任投手へ付くことを確認。
10. 3アウト後に同じ選手の守備位置を確定し、保存・再開する。
11. 一塁のケースは打順を一巡させ、代走選手本人のIDで次の打席に投球を記録する。
12. DHへの代走でもDH設定を維持する。

### 代打後の守備位置確定

- 代打がそのままLFに就く。
- 先行する代打をLFに配置してから、投手への代打を別の投手に替える。
- DHへの代打がDHに就く。
- LFと別投手のケースでは保存失敗を注入し、モーダルが残り、3アウトから攻守が進まず、
  名簿が元に戻ることを確認。再試行後は半イニングを1回だけ進める。
- 次の半イニングの打順・守備位置・投手IDを確認し、投球、保存・再読み込み・再開、次球を記録する。

### 旧形式・安全なエラー

- 一意な名前だけの走者は同じ選手を特定して交代する。
- 同名で特定できない走者と、名前が一致していてもIDが無効な走者は変更しない。
- 代打を同時選択していても、走者の検証に失敗したら代打を含めて変更しない。
- 文字列と数値の選手IDの照合、非自責候補、保存済みの有効なDHフラグを確認。
- 再開後の交代取消・再登録で、試合内とplayersストアの新規選手が重複しないことを確認。

## 検証範囲

ローカルChromiumの実UI回帰。S114/S722の元データそのものや全858試合は実行しない。
公開サイト、実端末、公開PWAのサービスワーカー更新はこの回帰の対象外。
新規文言はja/en/es/ptを追加するが、操作回帰の表示言語は日本語。

## 今回の結果（2026-12-12）

開始時のHEADは `f12552d`。未コミット変更は未追跡の `baseball-v185.patch` のみ。
HEADと同ファイルは維持し、コミット・プッシュ・デプロイは行っていない。
キャッシュは `baseball-score-v189` から `baseball-score-v190` へ1つ更新した。

| 実行コマンド | 結果 |
| --- | --- |
| `npm run test:pinch-runner` | 代走4・守備位置確定3・旧形式4の計11シナリオ成功 |
| `$env:RUNNER_BASE='second,third'; node scripts/pinch-runner-regression.mjs runner` | 強化した2ケース成功。他走者を残した得点、旧責任投手への失点・自責点帰属を確認 |
| `node scripts/pinch-runner-regression.mjs mandatory` | 強化した3ケース成功。先行代打→投手への代打→別投手、保存失敗と再試行を含む |
| `node scripts/pinch-runner-regression.mjs legacy` | 強化した4ケース成功。非自責候補・有効なDHフラグ・再開後の取消も確認 |
| `node scripts/player-stats-link-regression.mjs` | 単独実行で14/14成功 |
| `node scripts/fielding-pitcher-change-regression.mjs` | 6回の守備側投手交代・責任走者・履歴・保存再開に成功 |
| `node scripts/saved-pitch-resume-regression.mjs` | 同じ打席・イニング・投球履歴での再開に成功 |
| `node scripts/batter-mode-regression.mjs` | 既存の打席・走者ID・走者操作取消・第3アウト取消・旧形式保存データの回帰に成功 |
| `node scripts/ai-employee-mode-matrix.mjs` | 最終状態で18/18成功 |
| `npm run build` | 成功。JS約1130KB→648KB、CSS約141KB→93KB |
| `git diff --check` | 成功 |

並列実行した選手成績テストは最初の `page.goto` だけが5秒タイムアウトした
（残り13件成功）。ブラウザー検証を直列化し、再実行で14/14成功を確認した。

主なローカル証跡:

- `test-results/pinch-runner-latest.log`
- `test-results/pinch-runner-scoring.log`
- `test-results/mandatory-defense-final.log`
- `test-results/pinch-runner-legacy-final.log`
- `test-results/player-stats-final.log`
- `test-results/fielding-pitcher-final.log`
- `test-results/saved-pitch-final.log`
- `test-results/batter-mode-final.log`
- `test-results/mode-matrix-final.log`
- `test-results/ai-employees/mode-matrix-2026-12-12T13-11-10-663Z.md`

変更ファイル:

- `js/app.js`: 代走の事前検証、選手ID・打順・退場・取消、走者成績、強制守備交代の保存待ちと失敗時の再試行。
- `js/game.js`: 走者得点の選手IDへの帰属と再開時の再集計、イニング終了時の投手IDの型をそろえた照合。
- `js/data.js`: 走者得点の補助記録を任意項目として保存。既存データは空配列として扱う。
- `js/i18n.js`: 新規文言をja/en/es/ptに追加。
- `sw.js`: v190。
- `package.json`: 回帰テストの実行コマンドを追加。
- `scripts/pinch-runner-regression.mjs`: 実UI回帰。
- `docs/test-plans/pinch-runner-regression.md`: 本記録。
