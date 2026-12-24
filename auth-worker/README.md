# 編集画面のログインの仲立ち（Cloudflare Worker）

研究室サイトの編集画面（`docs/admin/`，公開先は https://pyonp4.github.io/shigei-lab/admin/ ）のログインを動かすための小さなプログラムです．ログインIDとパスワードでのログイン（7）と，これまでの「GitHubでログイン」の両方を受け持ちます．

GitHub のログインでは，最後に「秘密の鍵（Client secret）」を使う必要があります．秘密の鍵は誰でも見られるサイトには置けないので，Cloudflare Workers（無料）にこのプログラムを置いて，鍵を預けます．

- プログラム：`worker.js`（1つのファイルだけ）
- 費用：無料（Workers の無料枠は1日10万回まで．ログインは1日に数回）

## GitHub Actions からデプロイする

すでに作成した Worker（`shigei-lab-auth`）を GitHub から更新できる．公開リポジトリの標準ランナーを使うため，GitHub Actions も無料で利用できる．

**Worker の更新は，この方法だけで行う．** Cloudflare の画面の「コードを編集」で貼り替えると，お問い合わせの送りすぎを止める仕組み（9）がつながらず，お問い合わせを受け付けなくなる．

### デプロイ用の鍵を登録する（1回だけ）

1. Cloudflare のアカウントの API トークン画面から，デプロイ専用の API トークンを新しく作る．対象は `shigei-lab-auth`，権限は Workers の `Editor`（旧権限の場合は対象アカウントの `Workers Scripts: Edit`）とする．アクセス解析用の `CF_API_TOKEN` とは別の鍵を使う．
2. GitHub の [Settings → Environments](https://github.com/pyonp4/shigei-lab/settings/environments) で `cloudflare-production` を開く．なければ作成し，Deployment branches and tags を `Selected branches and tags` にして，ブランチ `main` のみ許可する．
3. Environment secrets に次の2つを登録する．

   | 名前 | 値 |
   |---|---|
   | `CLOUDFLARE_ACCOUNT_ID` | Worker のある Cloudflare アカウントの ID |
   | `CLOUDFLARE_API_TOKEN` | 1 で作ったデプロイ専用の API トークン |

4. `auth-worker/wrangler.production.toml` の `MESSAGES_KV_ID` と `ACCOUNTS_KV_ID` を，保管庫（KV）の ID に書き換えて `main` に入れる．ID は Cloudflare の「ストレージとデータベース」→「Workers KV」の一覧で，`shigei-lab-messages`（`MESSAGES`）と `shigei-lab-accounts`（`ACCOUNTS`）の横に出る32文字の英数字．鍵ではないので，リポジトリに書いてよい．

### コードの更新方法

1. `auth-worker/worker.js` の変更を PR にして，確認後に `main` にマージする．
2. GitHub の [Actions](https://github.com/pyonp4/shigei-lab/actions) で「Cloudflare Worker のデプロイ」を開く．
3. 「Run workflow」でブランチ `main` を選んで実行する．
4. Actions で成功（緑のチェック）を確認する．

ワークフローは手動実行したときだけ動く．`worker.js` のテストを動かしてから，`wrangler.production.toml` の設定で `wrangler deploy` する．

- 鍵（Secret）と文字の変数（Text）は，Cloudflare の画面で入れたものがそのまま残る（`keep_vars = true`）．
- 保管庫（KV）・頻度制限・Durable Object のつなぎ方（バインディング）は，`wrangler.production.toml` に書いたものだけになる．Cloudflare の画面でバインディングを足しても次のデプロイで消えるので，足すときは `wrangler.production.toml` に書く．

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
3. [GitHub Actions からデプロイする](#github-actions-からデプロイする) 手順で最新の `worker.js` を公開する

無料枠は，書き込みが1日1000回まで（お問い合わせ1件で1回使う．受け付ける件数は 9 の上限で1日100件まで）．

#### 個人情報の守り方（保管期間と，読める人）
送られた内容には名前とメールアドレスが入るので，次のようにしている．フォームの「個人情報の取り扱いについて」にも，利用目的・保管期間・問い合わせ先を日英で書いてある．

- **保管期間は，受け付けた日から180日．** 保存するときに KV の期限（expiration）を付けるので，期限が来ると自動で消える．既読・未読を切り替えても期限は延びない（いつも受け付けた時刻から数える）．
- **期限の付いていない古いもの**（この仕組みより前に届いたもの）は，毎日1回，日本時間の3時に Worker が自動で片付ける（Cron Triggers．`wrangler.production.toml` の `[triggers]`）．1回に消すのは200件まで．編集画面で一覧や中身を開いたときにも，期限を過ぎたものは出さずに消す．
- 日数を変えるときは，Worker の「変数とシークレット」に `CONTACT_RETENTION_DAYS`（種類：Text，30〜730）を入れる．入れないときは180．短くすると，次の片付けで古いものから消える．長くしても，すでに付いた期限は延びない．**変えたときは `docs/contact.html` の「180日」も書き換える．**
- **読めるのは，管理者と「お問い合わせ担当」の人だけ．** 編集者は，管理者が編集画面の「アカウント」→「編集」で「お問い合わせ担当にする」にチェックを入れたときだけ読める．ニュースやメンバーの編集ができても，それだけでは読めない．GitHub でログインした人は読めない（ID とパスワードでログインする）．確かめるのは Worker なので，画面を書き換えても読めない．
- 返信し終えて要らなくなったものは，180日を待たずに編集画面で削除してよい．

### 7. ログインIDとパスワードでログインできるようにする（Workers KV．無料）
GitHub のアカウントがない人も，ログインIDとパスワードで編集画面に入れるようにする．保存は，この Worker が「研究室用の GitHub の鍵」を使って代わりに行う（ブラウザには鍵を渡さない）．

1. 研究室用の GitHub の鍵を作る
   - GitHub（リポジトリの持ち主のアカウント）の「Settings」→「Developer settings」→「Personal access tokens」→「Fine-grained tokens」→「Generate new token」
   - Token name：`shigei-lab-admin`，Expiration：1年（366 days）
   - Repository access：「Only select repositories」で `pyonp4/shigei-lab` だけ
   - Permissions：Contents を「Read and write」，Actions を「Read-only」（Metadata は自動で Read-only になる）．ほかは付けない
   - 「Generate token」を押し，出てきた鍵（`github_pat_…`）をコピーする．この画面を閉じると二度と見られない．**だれにも送らない**
2. KV（保管庫）を作る
   - 6-1 と同じ手順で，名前 `shigei-lab-accounts` の KV を作る
   - Worker の「バインディング（Bindings）」→「追加」→「KV 名前空間」で，変数名 `ACCOUNTS`，KV 名前空間 `shigei-lab-accounts`
3. Worker の「設定（Settings）」→「変数とシークレット（Variables and Secrets）」に次を入れる
   - `GITHUB_TOKEN`（種類：Secret）：7-1 でコピーした鍵
   - `GITHUB_TOKEN_EXPIRES`（種類：Text）：鍵の期限の日付（例：`2027-12-24`）．30日前からダッシュボードに知らせが出る
   - `SETUP_CODE`（種類：Secret）：最初の管理者を作るときの合言葉．自分で決めた20文字ほどの文字（例：言葉を4つつなげたもの）
4. [GitHub Actions からデプロイする](#github-actions-からデプロイする) 手順で最新の `worker.js` を公開する
5. 最初の管理者を作る
   - 編集画面（https://pyonp4.github.io/shigei-lab/admin/ ）を開くと「まだ管理者がいません．最初の設定から…」と出るので，「最初の設定」を押す
   - 3 で決めた `SETUP_CODE`，自分のログインID・表示名・パスワード（12文字以上）を入れる
   - 管理者ができたら，`SETUP_CODE` は Worker の設定から削除してよい（管理者が1人でもいる間は，最初の設定は使えない）
6. 編集画面の「アカウント」から，ほかの人を追加する．仮のパスワードが出るので本人に伝える（本人は最初のログインで自分のパスワードに変える）．お問い合わせに返信する人には「お問い合わせ担当にする」にチェックを入れる（6 の「個人情報の守り方」）

無料枠の書き込み（1日1000回）は，ログイン1回で4回ほど，保存1回で1回ほど使う．研究室の使い方なら足りる．

### 8. お問い合わせフォームのロボット対策（Cloudflare Turnstile．無料）
フォームに「ロボットではないこと」の確認欄を出し，合格したものだけを受け付ける．確認欄は，ふつうの人にはほとんど何もさせずに済む「マネージド（Managed）」にする．
**この設定が済むまで，フォームからは送れない**（Worker が「準備がまだです」と断り，サイトにはメールアドレスへの案内が出る）．

1. Cloudflare の左のメニュー「Turnstile」→「ウィジェットを追加（Add widget）」
   - ウィジェット名：`shigei-lab-contact`
   - ホスト名：`pyonp4.github.io`（パスの `/shigei-lab/` は付けない）
   - ウィジェットモード：マネージド（Managed）
   - 事前クリアランス（Pre-clearance）：なし
2. 表示された2つの鍵を控える
   - サイトキー（Site key）：公開してよい値．`docs/contact.html` の `<form id="contact-form">` の `data-sitekey` に書く
   - シークレットキー（Secret key）：**公開しない**．サイトやリポジトリには書かない
3. **先にサイトを反映する**（`data-sitekey` を書いた `docs/contact.html` と `docs/js/main.js` を `main` に入れ，GitHub Pages に出るのを待つ）
   - 古い Worker は確認欄の結果を見ないので，この間もフォームから送れる
   - 逆の順番にすると，サイトが反映されるまでフォームから送れなくなる
4. Worker の「設定」→「変数とシークレット」に次を追加して「デプロイ」

| 名前 | 種類 | 値 |
|---|---|---|
| `TURNSTILE_SECRET_KEY` | **シークレット（Secret）** | 8-2 の Secret key |
| `TURNSTILE_HOSTNAMES` | テキスト | （なくてもよい）フォームを置いてよいホスト名（カンマ区切り）．入れないときは `pyonp4.github.io` |

5. [GitHub Actions からデプロイする](#github-actions-からデプロイする) 手順で最新の `worker.js` を公開する
6. 公開サイトのお問い合わせページから1件送り，編集画面の「お問い合わせ」に届くことを確かめる

`TURNSTILE_ALLOW_TEST_KEYS` は手元で試すときだけのもの．**本番の Worker には入れない**（入れると，誰でも手に入るテスト用の鍵で確認を通れてしまう）．

#### サイトの場所が変わったとき
リポジトリを研究室の Organization に移したときや，独自ドメインにしたときは，次の3つに新しいホスト名を足す．
- Turnstile のウィジェットの「ホスト名の管理（Hostname Management）」
- Worker の `TURNSTILE_HOSTNAMES`
- Worker の `ALLOWED_RETURN`（お問い合わせも，ここに書いたサイトのページからだけ受け付ける）

### 9. お問い合わせの送りすぎを止める（Rate Limiting と Durable Objects．無料）
自動で大量に送られても，保管庫（KV）の無料枠を使い切らないようにする．どれも `wrangler.production.toml` に書いてあり，GitHub Actions のデプロイで入る（Cloudflare の画面での設定は要らない）．

| 仕組み | 名前 | 決まり |
|---|---|---|
| 送る試みの制限 | `CONTACT_TRY` | 同じ送信元（IP）から1分に5回まで．超えたものは Siteverify も KV も使わずに断る |
| 送信の制限 | `CONTACT_SEND` | 同じ送信元から，ロボット対策に通った送信を1分に1回まで |
| 1日の受付件数 | `CONTACT_QUOTA` | サイト全体で1日100件まで．日付は UTC（日本時間の9時）で切り替わる |

- 断ったときは 429 を返し，サイトには「1分ほどたってから」または「日本時間の9時に再開します」と，メールでの問い合わせを日英で案内する．入力した内容は消えない．
- 送信元ごとの回数を変えるときは，`wrangler.production.toml` の `[[ratelimits]]` の `limit`（回数）と `period`（10 か 60 秒）を書き換えて `main` に入れ，デプロイする．
- 1日の上限は，Worker の「変数とシークレット」に `CONTACT_DAILY_LIMIT`（種類：Text，1〜10000）を入れると変えられる．入れないときは100．
- 1日の受付件数は，SQLite の Durable Object（`ContactQuota`）1つで数える．Worker が入れ替わっても消えず，同時に送られても上限を超えない．枠をとった後で保存に失敗しても枠は戻さない（やり直しで書き込みが増えすぎないように）．同じ確認の印（トークン）を2回使ったものもここで断る．
- 送信元ごとの制限は，Cloudflare の拠点ごとに数えるおおよそのもの．大学のネットワークのように同じ IP を使う人どうしは枠を分け合うので，同じ建物から1分以内に2人が送ると，2人目は1分待つことになる．
- どれかの仕組みにつながらないときは，保存せずに断る（「準備がまだです」または「いまは受け付けられません」）．

無料枠の内訳（1日）：
- KV の書き込み：受け付け1件で1回（100件なら100回）．これとは別に，編集画面で既読にする・削除する・ログインするなどでも使う（上限は1日1000回）．
- Durable Objects：受け付け1件で，リクエスト1回と SQLite の書き込み数行．無料枠（リクエスト10万回，書き込み10万行）に十分収まる．
- Rate Limiting：KV も Durable Objects も使わない．

## 10. 見張り方と無料枠（運用）
月額0円のまま続けるために，ときどき（月に1回ほど，またはお問い合わせが急に増えたとき）次を見る．

### お問い合わせの記録（Workers Logs）
Worker は，お問い合わせ1件ごとに，結果の理由を1行だけ Workers Logs に残す（無料プランで1日20万行まで，3日間残る）．名前・メールアドレス・本文・トークン・IP アドレス・鍵は残さない．

見る場所：Cloudflare の「Workers & Pages」→ `shigei-lab-auth` →「Observability（可観測性）」→「Logs」（または「Events」）．`result` の値で絞り込んだり，`result` ごとに数えたりできる．

| `result` | 意味 | 見たときにすること |
|---|---|---|
| `accepted` | 受け付けた（`used` はその日の何件目か，`limit` は上限） | なし |
| `invalid` | 入力の誤り（`fields` はどの欄か．中身は残さない） | なし |
| `captcha` | ロボット対策で不合格 | 急に増えたらロボットが来ている．断れているのでそのままでよい |
| `token_reused` | 同じ確認の印（トークン）の2回目 | なし |
| `honeypot`・`too_fast` | 隠し欄に入力がある，開いてすぐ送られた（ロボットらしいので，受け取ったふりをして捨てた） | なし |
| `rate_try`・`rate_send` | 同じ送信元からの送りすぎ（9） | なし |
| `daily_limit` | 1日の上限に達した（9） | よく出るなら，届いたものを確かめて `CONTACT_DAILY_LIMIT` を見直す |
| `captcha_unavailable` | Cloudflare の Turnstile に確かめられない | 続くなら `TURNSTILE_SECRET_KEY` を確かめる（8） |
| `limit_unavailable`・`quota_unavailable` | 頻度制限・1日の受付枠の仕組みが動かない | 続くなら Actions のデプロイをやり直す．Durable Objects の無料枠も確かめる |
| `save_failed` | KV に保存できない | KV の無料枠（書き込み1日1000回）を使い切った可能性．日本時間の9時に戻る |
| `not_configured` | 設定が足りない | Cloudflare の画面で貼り替えていないか確かめ，Actions のデプロイをやり直す |
| `origin`・`bad_request`・`too_long`・`error` | ほかのサイトから，形のおかしいもの，予期しない失敗 | `error` が続くときだけ調べる |

毎日1回（日本時間の3時）の自動の片付け（6）は，`{"event":"contact_cleanup","deleted":3,"left":0,"days":180}` のような1行を残す．`deleted` は消した数，`left` は上限（200件）を超えたので次の回に回した数，`days` は保管期間．名前やキーは残さない．この行が毎日出ていなければ，Actions のデプロイをやり直す．

Worker 全体の呼び出し回数やエラーの数は，同じ画面の「Metrics（メトリクス）」で見られる．

### 無料枠と，使い切ったときの動き
無料枠は，どれも毎日 UTC の0時（日本時間の9時）に戻る．公開サイト（GitHub Pages）は Cloudflare を使っていないので，どれを使い切っても見られる．

| 仕組み | 無料枠（1日） | 主な使い道 | 使い切ったとき |
|---|---|---|---|
| Workers | 呼び出し10万回，1回あたりの計算10ミリ秒 | ログイン・保存・アクセス解析・お問い合わせ | Worker が動かない．フォームは「送信できませんでした」とメールを案内する．編集画面には入れない |
| Workers KV | 読み込み10万回，書き込み1000回，削除1000回，一覧1000回 | お問い合わせの保存（1件で1回），ログイン（1回で4回ほど），保存（1回で1回ほど），既読・削除，毎日の片付け（一覧は1000件ごとに1回，削除は1日200件まで） | 書き込みを使い切ると，フォームは `save_failed` で断ってメールを案内する．ログインもできなくなる |
| Cron Triggers | 料金なし | 毎日の片付け（6） | ― |
| Durable Objects（SQLite） | リクエスト10万回，書き込み10万行 | 1日の受付件数（1件で1回，数行） | フォームは `quota_unavailable` で断ってメールを案内する |
| Rate Limiting | 料金なし | 送信元ごとの制限 | ― |
| Turnstile | 料金なし | ロボット対策 | ― |
| Workers Logs | 20万行・3日間 | お問い合わせの記録 | 記録が残らないだけで，受け付けは続く |

使っている量は，Cloudflare の「Workers & Pages」の一覧の右側（使用量），各 KV の「Metrics」，「Durable Objects」の `ContactQuota` の画面で見られる．1日100件の上限（9）があるので，お問い合わせだけで KV の書き込みを使い切ることはない．

### 設定の一覧
デプロイ（GitHub Actions）で変わるものと，Cloudflare の画面で入れて残しておくものがある．

| 名前 | 種類 | 入れる場所 | 説明 |
|---|---|---|---|
| `MESSAGES`・`ACCOUNTS` | KV | `wrangler.production.toml` | お問い合わせ（6）・アカウント（7）の保管庫 |
| `CONTACT_TRY`・`CONTACT_SEND` | Rate Limiting | `wrangler.production.toml` | 送信元ごとの制限（9） |
| `CONTACT_QUOTA` | Durable Object | `wrangler.production.toml` | 1日の受付件数（9） |
| Workers Logs | 記録 | `wrangler.production.toml` | 上の記録 |
| `[triggers]`（Cron Triggers） | 定時の実行 | `wrangler.production.toml` | 保管期間を過ぎたお問い合わせの片付け（6）．毎日 UTC 18時（日本時間3時） |
| `GITHUB_CLIENT_ID`・`ALLOWED_RETURN` | Text | Cloudflare の画面 | GitHub でログイン（2，3） |
| `GITHUB_CLIENT_SECRET` | Secret | Cloudflare の画面 | GitHub でログイン（3） |
| `CF_ACCOUNT_ID`・`CF_SITE_TAG`・`SITE_HOST` | Text | Cloudflare の画面 | アクセス解析（5） |
| `CF_API_TOKEN` | Secret | Cloudflare の画面 | アクセス解析（5） |
| `GITHUB_TOKEN` | Secret | Cloudflare の画面 | ID とパスワードのログインでの保存（7） |
| `GITHUB_TOKEN_EXPIRES`・`PBKDF2_ITER` | Text | Cloudflare の画面 | 鍵の期限・パスワードの計算回数（7） |
| `TURNSTILE_SECRET_KEY` | Secret | Cloudflare の画面 | ロボット対策（8） |
| `TURNSTILE_HOSTNAMES` | Text | Cloudflare の画面 | ロボット対策（8） |
| `CONTACT_DAILY_LIMIT` | Text | Cloudflare の画面 | 1日の上限（9） |
| `CONTACT_RETENTION_DAYS` | Text | Cloudflare の画面 | （なくてもよい）お問い合わせの保管期間（6）．30〜730日，入れないときは180日 |
| `CLOUDFLARE_ACCOUNT_ID`・`CLOUDFLARE_API_TOKEN` | Secret | GitHub の `cloudflare-production` | デプロイ用（[GitHub Actions からデプロイする](#github-actions-からデプロイする)） |

Worker の名前（`shigei-lab-auth`）と URL（`https://shigei-lab-auth.shigei-pluto.workers.dev`）は，デプロイしても変わらない．

## 手元で試す（お問い合わせフォーム）
自分のパソコンの中で Worker を動かし，フォームから送ってみる．Cloudflare へのログインは要らない．保管庫も手元の仮のもの（`auth-worker/.wrangler/`）になり，本番のお問い合わせには入らない．確認欄には Cloudflare 公式のテスト用の鍵を使う．

1. `auth-worker/.dev.vars.example` を同じ場所に `.dev.vars` という名前でコピーする（Git には入らない）
2. ターミナルを2つ開き，それぞれで動かす

```
# 1つ目：サイトを表示する（リポジトリの一番上で）
python3 -m http.server 8765

# 2つ目：Worker を動かす（http://localhost:8787 で待つ）
cd auth-worker
npx wrangler dev
```

3. ブラウザで次を開き，フォームから送る．手元で開いたときは，既定で同じホストのポート8787の Worker に送る

```
http://localhost:8765/docs/contact.html
```

- `localhost`（または `127.0.0.1`）で開いたときは，確認欄が自動でテスト用の鍵になる（欄に「テスト専用です」と出る）
- Worker のポートなどが異なる場合は，`?endpoint=http://localhost:8787/contact` のように送り先を指定できる．`127.0.0.1` で開く場合は，`.dev.vars` の `ALLOWED_RETURN` のホスト名も合わせる
- `?endpoint=` と下の `?turnstile=` は手元で開いたときだけ効く．公開サイトでは無視する（よそのリンクから送り先を変えられないようにするため）
- 失敗するときを試すには，次のように変える

| 試したいこと | 変えるところ |
|---|---|
| 確認欄が不合格になる | URL に `?turnstile=fail` を付ける |
| 確認欄でチェックボックスを押させる | URL に `?turnstile=interactive` を付ける |
| Worker で認証が通らない | `.dev.vars` の `TURNSTILE_SECRET_KEY` を `2x0000000000000000000000000000000AA` にして `npx wrangler dev` をやり直す |
| トークンが使用済み | 同じく `3x0000000000000000000000000000000AA` にする |

続けて送ると「1分ほどたってから」と断られる（同じところからは1分に1回まで）．

Worker の受け付けの決まりとフォームの送信処理は，自動のテストでも確かめられる（リポジトリの一番上で実行する．Node.js があればよい）．

```
node --test auth-worker/worker.test.mjs scripts/contact-form.test.mjs
```

## 編集できる人を増やす
編集画面の「アカウント」（管理者だけに出る）で「アカウントを追加」を押す．ログインID・表示名・役割（編集者／管理者）を入れると仮のパスワードが出るので，本人に伝える．お問い合わせを読んで返信する人だけ「お問い合わせ担当にする」にチェックを入れる（あとから「編集」でも付け外しできる．付け外しは「操作の記録」に残る）．

（切り替えの間だけ）GitHub でログインする人は，これまでどおり GitHub のリポジトリの「Settings」→「Collaborators」で招待する．

## 困ったとき
- 「戻り先の編集画面が許可されていません」：`ALLOWED_RETURN` の値と，編集画面の URL が合っているか確かめる
- 「ログインをやり直してください」：10分以上たったか，ブラウザが Cookie を止めている．もう一度ログインする
- 「GitHub から合言葉を受け取れませんでした」：`GITHUB_CLIENT_ID` と `GITHUB_CLIENT_SECRET` が合っているか，OAuth App の callback URL が Worker の URL ＋ `/callback` になっているか確かめる
- アクセス解析に「Cloudflare からアクセス数を読めませんでした（…）」と出る：（…）の中に Cloudflare からの理由が出る．`CF_ACCOUNT_ID` と，API トークンの権限が「Account Analytics：Read」になっているか確かめる
- アクセス解析の数字が 0 のまま：サイトのページに 5-6 のタグが入っているか，`CF_SITE_TAG` の値が合っているか確かめる（迷ったら `CF_SITE_TAG` を消す）
- 編集画面のメニューに「お問い合わせ」が出ない・「読む権限がありません」と出る：管理者と「お問い合わせ担当」の人だけが読める（6）．管理者に「アカウント」→「編集」で「お問い合わせ担当にする」を付けてもらう．GitHub でログインしているときは，ログインIDとパスワードでログインし直す
- 編集画面の「お問い合わせ」に「準備がまだです」と出る：Worker のバインディングの変数名が `MESSAGES`（大文字）になっているか，貼り替えた後に「デプロイ」したか確かめる
- フォームで送ると「送信できませんでした」と出る：Worker に `TURNSTILE_SECRET_KEY` が入っているか，値が Turnstile のウィジェットの Secret key と合っているか確かめる（違うと Cloudflare に確かめられず，受け付けない）
- フォームで送ると「ロボットではないことの確認ができませんでした」と何度も出る：ウィジェットのホスト名と `TURNSTILE_HOSTNAMES` に，サイトのホスト名（`pyonp4.github.io`）が入っているか確かめる．`docs/contact.html` の `data-sitekey` が，`TURNSTILE_SECRET_KEY` と同じウィジェットのものかも確かめる
- フォームに「確認を読み込めませんでした」と出る：見ている人のブラウザや通信が `challenges.cloudflare.com` を止めている．メールでの問い合わせを案内しているので，そのままでよい
- Turnstile の Secret key が漏れたとき：ウィジェットの設定画面で Secret key を作り直し，`TURNSTILE_SECRET_KEY` を入れ替える
- ログインで「ID とパスワードのログインの準備（ACCOUNTS）がまだです」：バインディングの変数名が `ACCOUNTS`（大文字）になっているか，貼り替えた後に「デプロイ」したか確かめる
- 保存で「GitHub に保存する鍵（GITHUB_TOKEN）がまだ入っていません」「研究室用の GitHub の鍵が切れているか間違っています」：7-1 の手順で鍵を作り直し，`GITHUB_TOKEN` と `GITHUB_TOKEN_EXPIRES` を入れ直す
- 保存で「Resource not accessible by personal access token」：鍵の Permissions で Contents が「Read and write」になっているか確かめる
- フォームで送ると「続けて送られました」と出る：同じ送信元から1分に2件目を送った．1分待てば送れる（9）
- フォームに「今日のお問い合わせの受け付けは終わりました」と出る：1日の上限（9）に達した．日本時間の9時に再開する．よく起きるなら，編集画面の「お問い合わせ」に届いたものがいたずらでないか確かめ，`CONTACT_DAILY_LIMIT` を見直す
- お問い合わせで「準備がまだです」（501）が出る：Cloudflare の画面の「コードを編集」で貼り替えた可能性がある．GitHub Actions の「Cloudflare Worker のデプロイ」をもう一度実行する
- デプロイで KV の ID についてのエラーが出る：`wrangler.production.toml` の `MESSAGES_KV_ID`・`ACCOUNTS_KV_ID` を，Cloudflare の「Workers KV」の一覧にある ID に書き換えたか確かめる
- デプロイで「Authentication error」や権限のエラーが出る：`CLOUDFLARE_API_TOKEN` の権限に「アカウント → Workers Scripts → 編集」があるか確かめる．KV についての権限のエラーなら，同じトークンに「アカウント → Workers KV Storage → 編集」を足す
- ログインで「Error 1102」（Worker の計算時間が長すぎる）が出る：`PBKDF2_ITER`（種類：Text）に `50000` を入れてデプロイし，もう一度試す（パスワードは次のログインで自動的に作り直される）
- 管理者が全員パスワードを忘れた：`SETUP_CODE` を入れ直しても，管理者が残っていると最初の設定は使えない．Cloudflare の「Workers KV」→ `shigei-lab-accounts` で，管理者の `user:<ログインID>` を削除してから，7-5 をやり直す
- 研究室用の鍵が漏れたかもしれないとき：GitHub の「Fine-grained tokens」でその鍵を削除（Revoke）し，新しい鍵を作って `GITHUB_TOKEN` を入れ替える
- Client secret をなくした・漏れたとき：OAuth App の画面で新しい secret を作り，`GITHUB_CLIENT_SECRET` を入れ替えて，古い secret を削除する

## 安全のための決まり
- ログインで受け取る合言葉（アクセストークン）は，編集画面のタブを閉じると消える（ブラウザの sessionStorage にだけ置く）
- 合言葉は URL の `#` の後ろで渡すので，サーバーの記録に残らない
- 戻り先は `ALLOWED_RETURN` の場所だけに限る．ログインの途中で別の画面から始まったものは受け付けない
- お問い合わせ（`/messages`）は，ID とパスワードでログインした管理者と「お問い合わせ担当」の人だけが読める（一覧・中身・既読・削除のすべて．Worker が毎回確かめる）．GitHub でログインした人や，担当でない編集者は 403 で断る
- お問い合わせは受け付けた日から180日（`CONTACT_RETENTION_DAYS`）で自動で消える．既読にしても延びない．期限の付いていない古いものは毎日の片付けで消す（6）
- 編集画面に返すのは画面に出すものだけ（一覧は名前・件名・日時・既読，中身はそれにメールアドレス・本文）．エラーの返事に入力した内容は入れない．Workers Logs には名前・メールアドレス・本文・トークン・IP アドレスを残さない（10）
- フォームは JavaScript が動いたときだけ使える．JavaScript が動かないときや通信が切れたときも，入力した内容が URL に付いて送られることはない（`method="post"` で，入力欄は最初は使えないようにしてある）．JavaScript が動かないときはメールを案内する
- フォームからの受け付け（`/contact`）は，`ALLOWED_RETURN` と同じサイトのページからだけ受け付け，同じところから1分に1回まで，サイト全体で1日100件までにする（9）
- お問い合わせは，入力の形（文字の種類・長さ・メールアドレス）と，Turnstile の確認の結果（本物か，期限内で未使用か，許可したホスト名のお問い合わせフォームで作られたものか）を確かめてから保管庫に入れる．どれかが合わないもの，Cloudflare に確かめられないものは，保管庫に何も書かずに断る
- Turnstile の Secret key は Worker の Secret にだけ置く．サイトに書くのは公開してよいサイトキーだけ
- ID とパスワードのログイン：パスワードはそのまま保存せず，PBKDF2（SHA-256，10万回）で混ぜたものだけを KV に置く．同じ ID で5回続けて間違えると15分ロック，同じところ（IP）からは15分に20回まで．ID がないときも，パスワードが違うときと同じ答え・同じ時間にして，ID があるかどうかを分からなくしている
- ログイン中の合言葉（`sl_…`）は，何もしないまま8時間，ログインから最長24時間で切れる．KV には合言葉のハッシュだけを置く．パスワードを変えると，その人のほかのログインもすべて切れる
- `/gh` は，編集画面が使う GitHub の操作（ファイルを読む，main に保存する，最近の更新と反映の状況を見る）だけを通す．`main` 以外のブランチ，強制的な上書き（force），`.github/` と `auth-worker/` の書き換えは断る．書いた人（author）は，送られてきた名前ではなく，ログインしている人の表示名にする
- だれが，いつ，何をしたか（ログイン・失敗・保存・アカウントの変更）は KV に1年間残り，管理者が編集画面の「操作の記録」で見られる
- アクセス数（`/stats`）は，リポジトリに保存できる人の合言葉を持っているときだけ返す．Cloudflare の API トークンは Worker の中にだけ置き，編集画面には渡さない
