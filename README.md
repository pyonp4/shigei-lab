# 重井研究室 研究紹介サイト

公開URL: https://pyonp4.github.io/shigei-lab/

情報科学実践演習Ⅱ チーム DragonicKing（江藤・山下）

## ファイル構成と担当

サイトのファイルはすべて `docs/` に置く（GitHub Pages は `main` ブランチの `/docs` を公開する）。

| ファイル | ページ | 担当 | 優先度 |
|---|---|---|---|
| docs/index.html | ホーム | 山下 | Must |
| docs/research1.html | 手術手技スキルの推定 | 江藤 | Must |
| docs/research2.html | 土砂災害警戒区域の推定 | 山下 | Must |
| docs/research3.html | Visual SLAM による自己位置推定（索） | 山下 | Should |
| docs/research4.html | インダクタのデータ駆動モデリング（川﨑） | 山下 | Should |
| docs/research5.html | 熊本城石垣の安定性評価（出永） | 山下 | Should |
| docs/research6.html | 微細ひび割れの検出（黒木） | 山下 | Should |
| docs/events.html | 行事紹介 | 江藤 | Must |
| docs/seminar.html | ゼミ紹介 | 山下 | Should |
| docs/css/style.css | 全ページ共通のデザイン | 変更時は相談 | - |
| docs/js/main.js | スマホ用メニュー | - | - |
| docs/images/ | 画像置き場 | - | - |

## 研究紹介ページの書き方

研究紹介ページを新しく作るときは [RESEARCH_GUIDE.md](RESEARCH_GUIDE.md) を見る。研究ページは編集画面の「研究」か `content/research/*.md` に書くと自動で作られる（`docs/research*.html` は直接書き換えない）。お手本（research1）と同じ構成・文体で書くための質問リスト、文章のルール、AI に下書きを頼むときのプロンプトがある。Claude Code を使う場合は `/research-page` でも同じ手順で作れる。

研究のイメージ画像を、研究紹介一覧のカードとトップの研究紹介パネルに入れるときは `/research-image` を使う（手順は [claude/skills/research-image/SKILL.md](claude/skills/research-image/SKILL.md)）。

## 作業ルール

- 自分の担当ページのファイルだけを編集する
- `docs/css/style.css` を変えるときはひと声かける
- 黄色の `【原稿待ち】`（`class="todo"`）は公開前にすべて消す
- 研究の図や文章は、指導教員の掲載許可を得てから push する
- 画像は `docs/images/` に入れて `<img src="images/ファイル名.png" alt="説明">` で表示する
- 日本語の文章の句読点は、すべてのページで「，」「．」を使う（「、」「。」は使わない）

## 公開前チェック（受入基準）

- [ ] 指導教員が研究内容に相違ないことを確認した
- [ ] 学部生3人が重井研究室にポジティブな印象を持った
- [ ] QRコードで正しく飛べる（3つのデバイスで確認）
- [ ] スマートフォン（幅375px）で横スクロールが発生しない

## 参考リンク

- [Lucian UX/UI Prompt 紹介ページ](https://lucianlabs.dev/uxui-prompt/introducing/) — lucianLabs が無料（MITライセンス）で公開している UI 部品集。プロンプトをコピーして AI コーディングツールに貼ると組み込める
- [Lucian UI 部品カタログ（日本語一覧）](https://claude.ai/artifact/SJ5YKVdFaD31XWiqHfMCb5?sk=jJyLxiiQ4D52-_0CrJye0g) — 上記の部品400点を、動くプレビュー・日本語名・分類・検索つきで一覧にしたもの

## E2E テスト（Playwright）

サイトをブラウザ（Chromium）で実際に開いて操作し，表示や操作が壊れていないかを自動で確かめるテストです．パソコンの画面（幅1280px）とスマホの画面（幅375px）の2通りで動かします．テストは `tests/e2e/` にあり，PR を作ったときや `main` が更新されたときにも GitHub Actions（`.github/workflows/e2e.yml`）で自動で動きます．

### 準備（最初の1回）

1. Node.js 22（22.x）と Python 3 を入れる．
2. リポジトリの一番上で次を実行する．
   ```
   npm ci
   npx playwright install chromium
   ```
   （Linux で必要な部品も入れるときは `npx playwright install --with-deps chromium`）

### 実行する

```
npm run test:e2e
```

- 最初に `npm run build` が動き，`content/` からサイトのファイル（`docs/data/news.json`，`docs/members.html` など）を作り直してからテストします．そのため，手元のこれらのファイルが書き換わることがあります．内容の変更でなければ（改行コードだけの違いなど）コミットせず，`git checkout -- docs` などで元に戻してください．
- テスト用のサーバー（`tests/e2e/serve.py`）は自動で起動・終了します．使うポートは 8765 です．ほかのポートにしたいときは `E2E_PORT=8773 npm run test:e2e` のように指定します．
- 1つのファイルだけ動かす：`npx playwright test tests/e2e/news.spec.js`（ビルドは済んでいるものとして動きます）
- 画面を見ながら動かす：`npx playwright test --headed` や `npx playwright test --ui`
- テストは本物の GitHub・お問い合わせの Worker・Cloudflare・Google などには通信しません（`tests/e2e/fixtures.js` で止め，必要な返事はテストの中で作ります）．パスワードや秘密の情報も使いません．

### 失敗したとき

- 画面に，どのテストのどの確認で失敗したかが出ます．
- `npx playwright show-report` で結果のページ（`playwright-report/`）が開き，失敗した時点の画面の写真と，操作の記録（トレース）を見られます．
- GitHub Actions で失敗したときは，その実行のページの下にある Artifacts（`playwright-report`）をダウンロードして開きます（7日間残ります）．
- `playwright-report/` と `test-results/` は自動で作られるもので，コミットしません（`.gitignore` 済み）．

### テストを足す

- 機能ごとに `tests/e2e/〇〇.spec.js` を作ります．最初の行で `import { test, expect } from "./fixtures.js";` とすると，外への通信を止める準備と，読み込みエラーの確認が自動で付きます．
- ボタンや入力欄は，画面に出ている名前（`getByRole`・`getByLabel` など）で探します．決まった時間待つ代わりに `await expect(…).toBeVisible()` などで待ちます．
- ニュースの件数や最新の題名のように，ふだんの更新で変わるものは決め打ちにせず，`content/` や `docs/data/news.json` から期待する値を作ります．
- いつテストを足すかの決まりは [AGENTS.md](AGENTS.md) にあります．
