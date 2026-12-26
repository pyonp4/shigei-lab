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
| docs/about.html | 研究室について | 未定 | - |
| docs/members.html | メンバー | 未定 | - |
| docs/contact.html | お問い合わせ | 未定 | - |
| docs/news.html | ニュース一覧 | 未定 | - |
| docs/news-lab-visit.html | ニュース：研究室見学の案内 | 未定 | - |
| docs/research.html | 研究紹介（分野別一覧） | 未定 | - |
| docs/careers.html | 就職先 | 未定 | - |
| docs/css/style.css | 全ページ共通のデザイン | 変更時は相談 | - |
| docs/js/main.js | スマホ用メニュー、日英の言語切り替え | - | - |
| docs/images/ | 画像置き場（`qr.png` は公開URLのQRコード） | - | - |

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

## 残りのタスク（11月の研究室紹介まで）

原稿や画像が用意できない枠は、`【原稿待ち】` のまま公開せず枠ごと消す。

### ① 先生へのお願い（返事待ちになるので最初に送る）

- [ ] research1（手術手技スキルの推定）の図と文章の掲載許可をもらう（江藤）
- [ ] research2（災害危険個所の推定）の図と文章の掲載許可をもらう（山下）
- [ ] 研究室見学の Google フォームの URL をもらう（または自分たちで作る）
- [ ] 研究室の WordPress（https://neuro.ibe.kagoshima-u.ac.jp/wp-lab/）からこのサイトへのリンク追加をお願いする
- [ ] WordPress の SSL 証明書が切れている（2025年11月29日まで）ことを伝える
- [ ] 公開前に研究内容を確認してもらう日を決めておく

### ② 原稿（`【原稿待ち】` を埋めるか、枠ごと消す）

- [ ] index.html：研究室の紹介文（2〜3行）、研究①②の概要、ニュース2件（山下）
- [ ] research1.html：一言要約、背景、手法、図の説明、面白さ①②、身につくスキル、本人コメント（江藤）
- [ ] research2.html：同上（山下）
- [ ] events.html：イベント9件の名前と内容（実際に行う数だけ残す）、写真の説明（江藤）
- [ ] seminar.html：頻度・曜日、形式、参加メンバー、雰囲気、身につく力2つ（山下）
- [ ] about.html：研究室の紹介文（3〜4文）、メンバー数
- [ ] members.html：学生4人分の学年、2人分の氏名と研究テーマ
- [ ] news-lab-visit.html：Google フォームの URL（ボタンの `href="#"` も差し替える）
- [ ] news.html：ニュース6件のタイトル（実際にある分だけ残す）
- [ ] careers.html：対象期間、就職先の企業名（最大8件）、就活ゼミの説明
- [ ] research.html：4分野の説明、各テーマ名と概要（分かる分だけ載せて残りは消す）

WordPress の RESEARCH や MEMBER のページ、トップページのニュース欄（学会発表の実績）は原稿の材料に使える。

### ③ 画像（`docs/images/` に入れる。用意できない枠は消す）

- [ ] research1・research2 の研究全体像の図（掲載許可をもらってから）（江藤・山下）
- [ ] index の研究①②のイメージ画像（16:9）（山下）
- [ ] research の研究イメージ画像（9枠）
- [ ] events のイベント写真（写っている人の許可をもらう）（江藤）
- [ ] members の教員写真
- [ ] 研究室見学フォームの QR コード `images/lab-visit-form-qr.png`（フォームの URL が決まってから作る）

### ④ その他

- [ ] 担当が「未定」のページの担当を決める
- [ ] 全ページで `【原稿待ち】` が0件になっていることを確認する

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

- 機能ごとに `tests/e2e/〇〇.spec.js` を作ります．最初の行で `import { test, expect } from "./fixtures.js";` とすると，外への通信を止める準備と，読み込みエラー・CSP の違反の確認が自動で付きます．
- ボタンや入力欄は，画面に出ている名前（`getByRole`・`getByLabel` など）で探します．決まった時間待つ代わりに `await expect(…).toBeVisible()` などで待ちます．
- ニュースの件数や最新の題名のように，ふだんの更新で変わるものは決め打ちにせず，`content/` や `docs/data/news.json` から期待する値を作ります．
- いつテストを足すかの決まりは [AGENTS.md](AGENTS.md) にあります．

## セキュリティ（CSP と部品の更新）

### ページで読み込んでよい場所（Content Security Policy）

`docs/` のすべてのページの `<head>` の最初に `<meta http-equiv="Content-Security-Policy">` を置き，読み込んでよい場所を決めています．悪いスクリプトが入り込んでも動かないようにするためです（#100）．

- ページの中に `<script>…</script>` や `onclick="…"` を書くと動きません．スクリプトは `docs/js/` のファイルに書き，`<script src="…">` で読み込みます．表示する前に決めること（文字サイズなど）は `docs/js/head.js` にあります．
- 公開ページでは `style="…"` と `<style>` も使えません．見た目は `docs/css/` のファイルに書きます（JavaScript から `el.style` で変えるのは使えます）．
- 新しい外部のサービス（地図・動画・フォントなど）を使うときは，そのページの CSP に場所を足します．研究ページはひな形 `scripts/research-page.html` から作るので，ひな形の CSP を直します．
- ページごとの主な違い
  - ふつうのページ：自分のサイト，Google Fonts，Cloudflare Web Analytics だけ
  - `contact.html`：Turnstile（`https://challenges.cloudflare.com`），Google マップの埋め込み，送り先の Worker．手元で試すときの送り先（`http://localhost:8787`・`http://127.0.0.1:8787`）も許可している
  - `ura.html`：地図の部品（unpkg.com の MapLibre），地理院タイル，AWS の標高タイル
  - 編集画面（`docs/admin/`）：Worker，GitHub（`api.github.com`・`raw.githubusercontent.com`）．画面を作る都合で `style-src` に `'unsafe-inline'` を入れている
- `npm run test:security`（`node --test scripts/security.test.mjs`）で，すべてのページに CSP があること，ページの中にスクリプトがないこと，本文の危ないタグ・URL が消えることを確かめます．E2E テストでも，CSP の違反がブラウザに出たら失敗にします．

### GitHub の設定（管理者が1回だけ行う）

リポジトリの Settings → Advanced Security（古い画面では Code security and analysis）で，次を有効にします．どれも公開リポジトリなら無料です．

1. **Dependency graph**（依存関係のグラフ）
2. **Dependabot alerts**（使っている部品に危ない不具合が見つかったら知らせる）
3. **Dependabot security updates**（危ない不具合を直した版への更新 PR を自動で作る）
4. （任意）**Secret scanning** と **Push protection**（パスワードや鍵をコミットしそうになったら止める）

ふだんの版の更新は `.github/dependabot.yml` の設定で，毎週月曜に npm の部品と GitHub Actions の更新 PR が来ます．PR の E2E テストが成功していることを確かめてからマージします．

### 編集画面に置いた部品（docs/admin/vendor/）を確かめる

`docs/admin/vendor/` の部品（DOMPurify，marked，SortableJS，Cropper.js，yaml）は Dependabot では見られないので，**3か月に1回** と，Dependabot alerts で同じ名前の部品の知らせが来たときに確かめます．

1. [docs/admin/vendor/README.md](docs/admin/vendor/README.md) の表で今の版を見る．
2. `npm view dompurify version` のように最新の版を調べ，各部品の GitHub の Security（例：https://github.com/cure53/DOMPurify/security）で知らせが出ていないか見る．
3. 新しい版があれば，表の入手元から取ってきて入れ替え，表の版を直す．marked は `package.json` の版もそろえる（サイトを作るときと編集画面で同じ変換にするため）．
4. `npm run build` と E2E テスト（`npm run test:e2e`）が成功することを確かめる．

`npm audit` で `cheerio` の部品（`domutils`）の知らせが出ることがあります．ビルドのときに研究室の人が書いた本文を読むだけで，サイトを見る人には届かないため，`cheerio` の新しい版が出たら更新します（2026年12月の時点では，直った版の `cheerio` は出ていません）．
