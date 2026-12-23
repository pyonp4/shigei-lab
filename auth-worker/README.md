# 編集画面のログインの仲立ち（Cloudflare Worker）

研究室サイトの編集画面（`docs/admin/`，公開先は https://pyonp4.github.io/shigei-lab/admin/ ）の「GitHubでログイン」を動かすための小さなプログラムです．

GitHub のログインでは，最後に「秘密の鍵（Client secret）」を使う必要があります．秘密の鍵は誰でも見られるサイトには置けないので，Cloudflare Workers（無料）にこのプログラムを置いて，鍵を預けます．

- プログラム：`worker.js`（1つのファイルだけ）
- 費用：無料（Workers の無料枠は1日10万回まで．ログインは1日に数回）

## GitHub Actions からデプロイする

すでに作成した Worker（`shigei-lab-auth`）のコードを GitHub から更新できる．公開リポジトリの標準ランナーを使うため，GitHub Actions も無料で利用できる．

### デプロイ用の鍵を登録する（1回だけ）

1. Cloudflare のアカウントの API トークン画面から，デプロイ専用の API トークンを新しく作る．対象は `shigei-lab-auth`，権限は Workers の `Editor`（旧権限の場合は対象アカウントの `Workers Scripts: Edit`）とする．アクセス解析用の `CF_API_TOKEN` とは別の鍵を使う．
2. GitHub の [Settings → Environments](https://github.com/pyonp4/shigei-lab/settings/environments) で `cloudflare-production` を開く．なければ作成し，Deployment branches and tags を `Selected branches and tags` にして，ブランチ `main` のみ許可する．
3. Environment secrets に次の2つを登録する．

   | 名前 | 値 |
   |---|---|
   | `CLOUDFLARE_ACCOUNT_ID` | Worker のある Cloudflare アカウントの ID |
   | `CLOUDFLARE_API_TOKEN` | 1 で作ったデプロイ専用の API トークン |

### コードの更新方法

1. `auth-worker/worker.js` の変更を PR にして，確認後に `main` にマージする．
2. GitHub の [Actions](https://github.com/pyonp4/shigei-lab/actions) で「Cloudflare Worker のデプロイ」を開く．
3. 「Run workflow」でブランチ `main` を選んで実行する．
4. Actions で成功（緑のチェック）を確認する．

ワークフローは手動実行したときだけ動く．Cloudflare API の [バージョン更新機能](https://developers.cloudflare.com/api/workers/versions/latest/methods/edit/) を使い，ログイン用の秘密情報，アクセス解析の設定，お問い合わせ用の KV などの既存設定を引き継いでコードを更新する．

最新バージョンが公開中のバージョンと異なる場合や，複数バージョンにアクセスを振り分けている場合はデプロイを中止する．エラーが出たら Cloudflare の Deployments 画面から公開中のバージョンと最新バージョンを確認する．更新後に問題が起きた場合も，Deployments 画面から以前のバージョンに戻せる．

## 最初の設定（1回だけ）

### 1. Cloudflare に Worker を作る
1. https://dash.cloudflare.com/ でアカウントを作ってログインする（研究室の共有メールで作るのがおすすめ）
2. 左のメニューの「Workers & Pages」→「作成（Create）」→「Worker を作成（Create Worker）」
3. 名前を `shigei-lab-auth` にして「デプロイ（Deploy）」
4. 「コードを編集（Edit code）」を開き，中身をすべて消して `worker.js` の中身を貼り付け，「デプロイ（Deploy）」
5. Worker の URL（例：`https://shigei-lab-auth.○○○.workers.dev`）を控える

### 2. GitHub に OAuth App を登録する
1. GitHub の右上のアイコン →「Settings」→ 左の一番下「Developer settings」→「OAuth Apps」→「New OAuth App」
   （研究室の Organization に移したときは，Organization の Settings → Developer settings で作る）
2. 次のように入れて「Register application」
   - Application name：`重井研究室 編集画面`
   - Homepage URL：`https://pyonp4.github.io/shigei-lab/`
   - Authorization callback URL：`https://shigei-lab-auth.○○○.workers.dev/callback`（1-5 の URL の後ろに `/callback`）
3. 表示された「Client ID」を控える
4. 「Generate a new client secret」を押し，表示された「Client secret」を控える（この画面を閉じると二度と見られない）

### 3. Worker に鍵を預ける
Cloudflare の Worker の画面 →「設定（Settings）」→「変数とシークレット（Variables and Secrets）」→「追加（Add）」で，次の3つを入れて「デプロイ（Deploy）」

| 名前 | 種類 | 値 |
|---|---|---|
| `GITHUB_CLIENT_ID` | テキスト | 2-3 の Client ID |
| `GITHUB_CLIENT_SECRET` | **シークレット（Secret）** | 2-4 の Client secret |
| `ALLOWED_RETURN` | テキスト | `https://pyonp4.github.io/shigei-lab/admin/` |

手元のパソコンでも試すときは，`ALLOWED_RETURN` をカンマでつないで `https://pyonp4.github.io/shigei-lab/admin/,http://localhost:8765/docs/admin/` にする．

### 4. 編集画面に Worker の場所を書く
`docs/admin/js/config.js` の `authUrl` を，1-5 の URL に書き換える（最後に `/` は付けない）．

### 5. アクセス数を見られるようにする（Cloudflare Web Analytics．無料）
編集画面の「ダッシュボード」と「アクセス解析」に，サイトの訪問数やよく見られているページを出すための設定．Cookie を使わず，個人を特定する情報は集めない．

1. Cloudflare の左のメニュー「Web Analytics」（「分析とログ」の中にあることもある）→「サイトを追加（Add a site）」
   - ホスト名に `pyonp4.github.io` を入れて「完了（Done）」
   - 表示された「JS Snippet」の中の `token` の値（英数字）を控える．これは公開してよい値で，サイトの各ページに入れる
2. 右上の人のアイコン →「マイプロフィール（My Profile）」→「API トークン（API Tokens）」→「トークンを作成する（Create Token）」→ 一番下の「カスタムトークンを作成（Create Custom Token）」
   - トークン名：`shigei-lab-analytics`
   - アクセス許可：「アカウント（Account）」「アカウント分析（Account Analytics）」「読み取り（Read）」の1行だけ
   - 「概要に進む」→「トークンを作成」．表示されたトークンを控える（この画面を閉じると二度と見られない）
3. アカウント ID を控える．Cloudflare のアドレスバーの `dash.cloudflare.com/` の後ろの32文字（アカウントのホームの右側の「アカウント ID」にも出ている）
4. Worker の「設定」→「変数とシークレット」に次を追加して「デプロイ」

| 名前 | 種類 | 値 |
|---|---|---|
| `CF_ACCOUNT_ID` | テキスト | 5-3 のアカウント ID |
| `CF_API_TOKEN` | **シークレット（Secret）** | 5-2 の API トークン |
| `CF_SITE_TAG` | テキスト | （なくてもよい）Web Analytics のサイトの Site tag．入れないときは `pyonp4.github.io` へのアクセスを数える |

5. [GitHub Actions からデプロイする](#github-actions-からデプロイする) 手順で最新の `worker.js` を公開する（Actions を設定する前は，Worker の「コードを編集」で貼り替えて「デプロイ」する）
6. 5-1 の `token` を，サイトの各ページの `</body>` の前に入れる（`docs/*.html`．編集画面 `docs/admin/` には入れない）

```html
<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "5-1 の token"}'></script>
```

数え始めるのは 6 をサイトに反映してから．それより前の数字は出ない．数字は Cloudflare に6か月分残る．

### 6. お問い合わせフォームを使えるようにする（Workers KV．無料）
サイトのお問い合わせページ（contact.html）のフォームから送られた内容を，Cloudflare の保管庫（KV）に入れ，編集画面の「お問い合わせ」で読めるようにする．

1. Cloudflare の左のメニュー「ストレージとデータベース（Storage & databases）」→「Workers KV」→「作成（Create instance / Create namespace）」
   - 名前：`shigei-lab-messages`
2. Worker（`shigei-lab-auth`）の「設定（Settings）」→「バインディング（Bindings）」→「追加（Add）」→「KV 名前空間（KV namespace）」
   - 変数名（Variable name）：`MESSAGES`
   - KV 名前空間：6-1 で作った `shigei-lab-messages`
   - 「デプロイ（Deploy）」
3. [GitHub Actions からデプロイする](#github-actions-からデプロイする) 手順で最新の `worker.js` を公開する（Actions を設定する前は，Worker の「コードを編集」で貼り替えて「デプロイ」する）

無料枠は，書き込みが1日1000回まで（お問い合わせ1件で2回使う）．送られた内容には名前とメールアドレスが入るので，返信し終えて要らなくなったものは編集画面で削除する．

## 編集できる人を増やす
GitHub のリポジトリの「Settings」→「Collaborators」で，研究室メンバーの GitHub アカウントを招待する．招待されていない人はログインできても保存できない（編集画面に「権限がありません」と出る）．

## 困ったとき
- 「戻り先の編集画面が許可されていません」：`ALLOWED_RETURN` の値と，編集画面の URL が合っているか確かめる
- 「ログインをやり直してください」：10分以上たったか，ブラウザが Cookie を止めている．もう一度ログインする
- 「GitHub から合言葉を受け取れませんでした」：`GITHUB_CLIENT_ID` と `GITHUB_CLIENT_SECRET` が合っているか，OAuth App の callback URL が Worker の URL ＋ `/callback` になっているか確かめる
- アクセス解析に「Cloudflare からアクセス数を読めませんでした（…）」と出る：（…）の中に Cloudflare からの理由が出る．`CF_ACCOUNT_ID` と，API トークンの権限が「Account Analytics：Read」になっているか確かめる
- アクセス解析の数字が 0 のまま：サイトのページに 5-6 のタグが入っているか，`CF_SITE_TAG` の値が合っているか確かめる（迷ったら `CF_SITE_TAG` を消す）
- 編集画面の「お問い合わせ」に「準備がまだです」と出る：Worker のバインディングの変数名が `MESSAGES`（大文字）になっているか，貼り替えた後に「デプロイ」したか確かめる
- Client secret をなくした・漏れたとき：OAuth App の画面で新しい secret を作り，`GITHUB_CLIENT_SECRET` を入れ替えて，古い secret を削除する

## 安全のための決まり
- ログインで受け取る合言葉（アクセストークン）は，編集画面のタブを閉じると消える（ブラウザの sessionStorage にだけ置く）
- 合言葉は URL の `#` の後ろで渡すので，サーバーの記録に残らない
- 戻り先は `ALLOWED_RETURN` の場所だけに限る．ログインの途中で別の画面から始まったものは受け付けない
- お問い合わせ（`/messages`）も，リポジトリに保存できる人の合言葉を持っているときだけ読める．フォームからの受け付け（`/contact`）は，`ALLOWED_RETURN` と同じサイトのページからだけ受け付け，同じところから1分に1回までにする
- アクセス数（`/stats`）は，リポジトリに保存できる人の合言葉を持っているときだけ返す．Cloudflare の API トークンは Worker の中にだけ置き，編集画面には渡さない
