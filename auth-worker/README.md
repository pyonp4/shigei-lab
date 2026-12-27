# 編集画面のログインの仲立ち（Cloudflare Worker）

研究室サイトの編集画面（`docs/admin/`，公開先は https://pyonp4.github.io/shigei-lab/admin/ ）のログインと，GitHub への読み書きを動かすための小さなプログラムです．ログインIDとパスワードでのログイン（7）と，「GitHubでログイン」（2・[11](#11-github-app-に切り替える)）の両方を受け持ちます．

GitHub の秘密の鍵（GitHub App の秘密鍵や Client secret）は，誰でも見られるサイトには置けません．そこで Cloudflare Workers（無料）にこのプログラムを置いて，鍵を預けます．編集画面（ブラウザ）には GitHub の鍵も合言葉（トークン）も渡さず，GitHub への読み書きは，すべてこの Worker が代わりに行います．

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

### 2. GitHub App を登録する
「GitHubでログイン」と，研究室の GitHub への読み書きに使う GitHub App を作る．手順は [11. GitHub App に切り替える](#11-github-app-に切り替える) の 11-1〜11-3 と同じ（callback URL の `https://shigei-lab-auth.shigei-pluto.workers.dev` は，1-5 で控えた URL にする）．

### 3. Worker に鍵を預ける
Cloudflare の Worker の画面 →「設定（Settings）」→「変数とシークレット（Variables and Secrets）」→「追加（Add）」で，次を入れて「デプロイ（Deploy）」

| 名前 | 種類 | 値 |
|---|---|---|
| `GITHUB_CLIENT_ID` | テキスト | GitHub App の Client ID（11-2） |
| `GITHUB_CLIENT_SECRET` | **シークレット（Secret）** | GitHub App の Client secret（11-2） |
| `GITHUB_APP_PRIVATE_KEY` | **シークレット（Secret）** | GitHub App の秘密鍵（11-2 でダウンロードした .pem ファイルの中身） |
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

#### 個人情報の守り方（保管と，読める人）
送られた内容には名前とメールアドレスが入るので，次のようにしている．フォームの「個人情報の取り扱いについて」にも，利用目的・保管・問い合わせ先を日英で書いてある．

- **自動では消さない．** 編集画面で「削除」を押したときだけ消える（研究室の決まり）．
- **読めるのは，管理者と「お問い合わせ担当」の人だけ．** 編集者は，管理者が編集画面の「アカウント」→「編集」で「お問い合わせ担当にする」にチェックを入れたときだけ読める．ニュースやメンバーの編集ができても，それだけでは読めない．GitHub でログインした人は読めない（ID とパスワードでログインする）．確かめるのは Worker なので，画面を書き換えても読めない．
- 返信し終えて要らなくなったものは，編集画面で削除する（フォームにも「対応が終わって不要になったものは削除します」と書いてある）．

#### 6-1. 担当者と対応状況

管理者は「お問い合わせ」の一覧で担当者を選ぶとその場で保存できる．「担当者なし」で解除する．詳細画面では管理者が担当者と対応状況をまとめて保存できる．お問い合わせを読む権限のある編集者も「未対応」「対応中」「対応完了」を変更できる．詳細を開いて既読にしたり未読に戻したりしても，担当者と対応状況は変わらない．

対応状況・担当者・通知先・送信待ちの記録は SQLite の Durable Object `Inbox` に置く．既存の問い合わせは未対応・担当者なしで表示する．担当者のアカウントを削除したり閲覧権限を外したりすると，担当者なしとして扱う．問い合わせの削除時は，対応状況とその問い合わせの送信待ちも消す．

#### 6-2. Cloudflare Email Sending で通知を送る（#157）

1. Worker と同じ Cloudflare アカウントで，Cloudflare DNS を使っている研究室のドメインを用意する．[Email Sending の設定手順](https://developers.cloudflare.com/email-service/get-started/send-emails/) に従い，Email Service → Email Sending で送信元ドメインを登録する．Cloudflare が追加する DNS レコードを確認し，ドメインの確認が済むまで待つ．
2. [宛先の追加](https://developers.cloudflare.com/api/email-routing/addresses/methods/create/) と [確認状態の取得](https://developers.cloudflare.com/api/email-routing/addresses/methods/list/) に使う API トークンを作る．対象はこのアカウントだけに絞り，Account → Email Routing Addresses → Edit（Write）を許可する．アクセス解析の `CF_API_TOKEN` は読み取り専用のまま使う．
3. Worker の Settings → Variables and Secrets で `CF_EMAIL_TOKEN`（Secret）にそのトークンを入れる．`CF_ACCOUNT_ID`（Text）は同じアカウントの ID を使う．`EMAIL_FROM`（Text）に登録したドメインの送信元アドレス（例 `notice@lab.example.org`）を入れる．`ALLOWED_RETURN` の先頭を公開中の編集画面の URL にする．メールのリンクにはこの URL に `#/inbox` を足したものを使う．
4. [GitHub Actions からデプロイする](#github-actions-からデプロイする) 手順で公開する．`wrangler.production.toml` が `EMAIL`（送信），`INBOX`（Durable Object），毎朝9時（日本時間）の Cron Trigger を設定する．[Cloudflare の Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) は UTC で動くので，`0 0 * * *` を使う．
5. 管理者が「お問い合わせ」→「通知設定」で研究室の通知先を追加する．新しい宛先には Cloudflare が確認メールを送る．受信者が確認リンクを開き，管理者が通知設定を開き直して「確認済み」を確かめる．既に同じアカウントで確認済みの宛先はすぐ使える．無料プランで送れるのは確認済みの宛先だけ．「削除」はこのサイトの通知を止め，Cloudflare 側の宛先登録は残す．
6. テスト用の問い合わせを1件送り，通知先に件数と編集画面へのリンクが届くことを確かめる．通知メールには問い合わせの件名・氏名・連絡先・本文を載せない．

新着は受付直後に送る．受付後に初めて迎える朝9時（日本時間）を0日目とし，3日後・7日後の朝9時に，担当者がいない未対応の問い合わせを段階ごとにまとめる．月曜の朝8時に届いたものは月曜を0日目に，朝9時以降に届いたものは火曜を0日目にする．送信時に宛先を再確認し，確認待ちの宛先には送信しない．送信に失敗した分は次の朝9時に再試行する．担当者が決まったり対応を始めたりしたものは未対応通知の再送から外す．

届かないときは，通知設定の確認状態，送信元ドメイン，`EMAIL_FROM`，`CF_EMAIL_TOKEN` の権限を確認する．Workers Logs の `inbox_notification` には失敗した段階（新着は0，未対応は3・7，宛先確認は `verification`）だけを記録する．

### 7. ログインIDとパスワードでログインできるようにする（Workers KV．無料）
GitHub のアカウントがない人も，ログインIDとパスワードで編集画面に入れるようにする．保存は，この Worker が「研究室の GitHub の鍵」を使って代わりに行う（ブラウザには鍵を渡さない）．

研究室の GitHub の鍵は，GitHub App（2・11）を使う．GitHub App の秘密鍵（`GITHUB_APP_PRIVATE_KEY`）が入っていれば，下の 7-1 と `GITHUB_TOKEN` は要らない．7-1 は，GitHub App に切り替える前のやり方（PAT）として残している．

1. （GitHub App を使うときは飛ばす）研究室用の GitHub の鍵（PAT）を作る
   - GitHub（リポジトリの持ち主のアカウント）の「Settings」→「Developer settings」→「Personal access tokens」→「Fine-grained tokens」→「Generate new token」
   - Token name：`shigei-lab-admin`，Expiration：1年（366 days）
   - Repository access：「Only select repositories」で `pyonp4/shigei-lab` だけ
   - Permissions：Contents を「Read and write」，Actions を「Read-only」（Metadata は自動で Read-only になる）．ほかは付けない
   - 「Generate token」を押し，出てきた鍵（`github_pat_…`）をコピーする．この画面を閉じると二度と見られない．**だれにも送らない**
2. KV（保管庫）を作る
   - 6-1 と同じ手順で，名前 `shigei-lab-accounts` の KV を作る
   - Worker の「バインディング（Bindings）」→「追加」→「KV 名前空間」で，変数名 `ACCOUNTS`，KV 名前空間 `shigei-lab-accounts`
3. Worker の「設定（Settings）」→「変数とシークレット（Variables and Secrets）」に次を入れる
   - （GitHub App を使うときは要らない）`GITHUB_TOKEN`（種類：Secret）：7-1 でコピーした鍵
   - （同じく要らない）`GITHUB_TOKEN_EXPIRES`（種類：Text）：鍵の期限の日付（例：`2027-12-24`）．PAT を使っている間だけ，30日前からダッシュボードに知らせが出る
   - `LOGIN_IP_SECRET`（種類：Secret）：ログイン制限用の鍵．`openssl rand -hex 32` で新しく作り，ほかの鍵と分けて保管する．手元のテストでは別の鍵を `.dev.vars` に入れる
   - `SETUP_CODE`（種類：Secret）：最初の管理者を作るときの合言葉．自分で決めた20文字ほどの文字（例：言葉を4つつなげたもの）
4. [GitHub Actions からデプロイする](#github-actions-からデプロイする) 手順で最新の `worker.js` を公開する
5. 最初の管理者を作る
   - 編集画面（https://pyonp4.github.io/shigei-lab/admin/ ）を開くと「まだ管理者がいません．最初の設定から…」と出るので，「最初の設定」を押す
   - 3 で決めた `SETUP_CODE`，自分のログインID・表示名・パスワード（12文字以上）を入れる
   - 管理者ができたら，`SETUP_CODE` は Worker の設定から削除してよい（管理者が1人でもいる間は，最初の設定は使えない）
6. 編集画面の「アカウント」から，ほかの人を追加する．仮のパスワードが出るので本人に伝える（本人は最初のログインで自分のパスワードに変える）．お問い合わせに返信する人には「お問い合わせ担当にする」にチェックを入れる（6 の「個人情報の守り方」）

### 7-2. パスワードログインの制限（#153）

- `POST /auth/login` は，同じ IP からの要求を Cloudflare の拠点ごとにおおむね60秒に120件まで受け付ける．成功も含む．学内の共有 IP から仮に30人が1分に2回ずつ試す場合の2倍を初期値にした．公開ページの閲覧はこの枠を使わない．
- 全拠点で1つの SQLite 版 Durable Object（`LoginLimiter`）を使う．同じ ID で5回続けて失敗したら，その場で15分ロックする．成功するか，最後の失敗から15分たつと回数は戻る．管理者は「アカウント」の「ロックを解く」で解除できる．
- 同じ IP で直近15分に20回失敗したら，次の試行から止める．ID をまたいで数え，初期設定の合言葉の失敗も含める．成功や管理者の解除で IP の履歴は消えない．最も古い失敗が15分を過ぎると1件分戻る．
- 制限中は429と `Retry-After`（秒）を返す．判定できないときは503で認証を止める．制限の保存先には IP の鍵付きハッシュと ID のハッシュを使い，期限の判定はリクエストごとに行い，期限切れ記録は期限の索引を使って5分刻みのアラームでまとめて削除する．

新しく作るアカウントには作成ごとに識別子を割り当てる．最終ログイン日時は別の KV キーに保存し，セッションを使うたびにアカウントとの対応を確かめる．削除後に同じ ID を登録しても，以前のセッションは使えない．

#### 旧 KV からの切り替えと復旧

1. 利用の少ない時間を選び，編集担当者に停止を知らせる．公開中のバージョンを控え，Cloudflare の「変数とシークレット」に `LOGIN_IP_SECRET` と `LOGIN_PAUSED`（種類：Text，値：`1`）を入れる．この時点では旧コードが動く．
2. [GitHub Actions からデプロイする](#github-actions-からデプロイする) 手順で新しいコードを100%公開する．`v1` を保持したまま `v2` で `LoginLimiter` を作る．`LOGIN_TRY` と `LOGIN_LIMITER` の接続，パスワードログインと初期設定の POST がメンテナンスの503を返すことを確かめる．
3. 旧版で処理中だった要求が終わり，旧 KV への最後の失敗記録から15分以上たつまで待つ．旧 `lock:` と `ipfail:` は最後の書き込みから15分で自然に失効する．個別の失敗時刻がないため移し替えない．
4. `LOGIN_PAUSED` を削除して設定をデプロイする．通常のログインと管理者のアカウント一覧を確認する．初期設定は管理者がいるときは使えない．
5. 障害時は `LOGIN_PAUSED=1` で停止し，鍵・接続・無料枠を確認する．設定を直すか修正版を Actions で公開してから再開する．旧版は停止設定を読まないため，旧版への直接のロールバックは避ける．`v2` と DO を維持し，鍵は再生成せず復元する．鍵が変わると IP の履歴を引き継げない．

#### 制限の確認と調整

「Observability」→「Logs」で問い合わせの時刻に絞り，`loginLimit` ごとに件数を確認する．`rate` は入口の集中，`locked` は ID，`too_many` は IP の失敗，`unavailable` は判定不能．1行は1件の応答で，ロック中の再試行も数える．送信元や ID は記録しないため，時刻と件数で傾向を調べる．正規の利用で `rate` が繰り返し出る場合は，同時に使う人数と試行回数を確認して両方の Wrangler 設定の `LOGIN_TRY` の `limit` を調整し，Actions で公開する．遮断のたびに KV に書き込むことはない．

#### 無料枠の見積もり

- 入口で止まる要求は Worker 1回．照合する要求は Worker 1回と DO 2回（照合前・確定時）．照合前にロックで止まると DO 1回．一覧や解除も各1回で，期限の片付けにはアラームの呼び出しが加わる．
- SQLite は照合中の記録の追加と削除，失敗時の ID と IP の記録，期限切れの削除に書き込みを使う．インデックスの更新も含め，失敗1件につき10行程度を目安にする．
- KV は通常のログイン成功で3回（最終ログインの記録・セッション・操作記録），通常の失敗で1回（操作記録）．保存1回につき操作記録1回，セッションの延長にも最大5分に1回の書き込みがある．
- 例として1日に成功10件，通常の失敗20件，お問い合わせ100件なら，この分の KV は約150回，DO は約160回にアラーム分が加わる．お問い合わせの確認を通って上限で断った分も DO を使う．失敗が増えたら先に KV の書き込みを確認する．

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

Worker 全体の呼び出し回数やエラーの数は，同じ画面の「Metrics（メトリクス）」で見られる．

### 無料枠と，使い切ったときの動き
無料枠は，どれも毎日 UTC の0時（日本時間の9時）に戻る．公開サイト（GitHub Pages）は Cloudflare を使っていないので，どれを使い切っても見られる．

| 仕組み | 無料枠（1日） | 主な使い道 | 使い切ったとき |
|---|---|---|---|
| Workers | 呼び出し10万回，1回あたりの計算10ミリ秒 | ログイン・保存・アクセス解析・お問い合わせ | Worker が動かない．フォームは「送信できませんでした」とメールを案内する．編集画面には入れない |
| Workers KV | 読み込み10万回，書き込み1000回，削除1000回，一覧1000回 | お問い合わせの保存（1件で1回），ログイン（7-2），保存（1回で1回ほど），既読・削除 | 書き込みを使い切ると，フォームは `save_failed` で断ってメールを案内する．ログインもできなくなる |
| Durable Objects（SQLite） | リクエスト10万回，13,000 GB秒，読み込み500万行，書き込み10万行 | お問い合わせとログイン制限で共有 | フォームは `quota_unavailable`，パスワードログインは503 |
| Rate Limiting | 料金なし | 送信元ごとの制限 | ― |
| Turnstile | 料金なし | ロボット対策 | ― |
| Workers Logs | 20万行・3日間 | お問い合わせとログイン制限の記録 | 記録が残らないだけで，受け付けは続く |

使っている量は，Cloudflare の「Workers & Pages」の一覧の右側（使用量），各 KV の「Metrics」，「Durable Objects」の `ContactQuota` と `LoginLimiter` の画面で見られる．1日100件の上限（9）があるので，お問い合わせだけで KV の書き込みを使い切ることはない．

アカウント全体の合計と各クラスの使用量を見比べる．[Durable Objects の料金と無料枠](https://developers.cloudflare.com/durable-objects/platform/pricing/)

### 設定の一覧
デプロイ（GitHub Actions）で変わるものと，Cloudflare の画面で入れて残しておくものがある．

| 名前 | 種類 | 入れる場所 | 説明 |
|---|---|---|---|
| `MESSAGES`・`ACCOUNTS` | KV | `wrangler.production.toml` | お問い合わせ（6）・アカウント（7）の保管庫 |
| `LOGIN_TRY`・`LOGIN_LIMITER` | Rate Limiting・Durable Object | `wrangler.production.toml` | パスワードログインの制限（7-2） |
| `LOGIN_IP_SECRET`・`LOGIN_PAUSED` | Secret・Text | Cloudflare | IP の識別用の鍵・切り替え中の停止設定（7-2） |
| `CONTACT_TRY`・`CONTACT_SEND` | Rate Limiting | `wrangler.production.toml` | 送信元ごとの制限（9） |
| `CONTACT_QUOTA` | Durable Object | `wrangler.production.toml` | 1日の受付件数（9） |
| Workers Logs | 記録 | `wrangler.production.toml` | 上の記録 |
| `GITHUB_CLIENT_ID`・`ALLOWED_RETURN` | Text | Cloudflare の画面 | GitHub でログイン・GitHub App（2，3，11） |
| `GITHUB_CLIENT_SECRET` | Secret | Cloudflare の画面 | GitHub でログイン（3，11） |
| `GITHUB_APP_PRIVATE_KEY` | Secret | Cloudflare の画面 | GitHub App の秘密鍵．研究室の GitHub への読み書き（3，11） |
| `GITHUB_APP_ID` | Text | Cloudflare の画面 | （なくてもよい）GitHub App の App ID．入れないときは `GITHUB_CLIENT_ID` で名乗る（11） |
| `CF_ACCOUNT_ID`・`CF_SITE_TAG`・`SITE_HOST` | Text | Cloudflare の画面 | アクセス解析（5）．`CF_ACCOUNT_ID` は通知にも使う |
| `CF_EMAIL_TOKEN`・`EMAIL_FROM` | Secret・Text | Cloudflare の画面 | 宛先の確認・送信元（6-2） |
| `EMAIL`・`INBOX` | Email Sending・Durable Object | `wrangler.production.toml` | お問い合わせの通知・対応状況（6-2） |
| `CF_API_TOKEN` | Secret | Cloudflare の画面 | アクセス解析（5） |
| `GITHUB_TOKEN` | Secret | Cloudflare の画面 | GitHub App に切り替える前の鍵（PAT）．`GITHUB_APP_PRIVATE_KEY` があるときは使わない（7，11） |
| `GITHUB_TOKEN_EXPIRES` | Text | Cloudflare の画面 | PAT の期限（7）．GitHub App に切り替えたら消す |
| `PBKDF2_ITER` | Text | Cloudflare の画面 | パスワードの計算回数（7） |
| `TURNSTILE_SECRET_KEY` | Secret | Cloudflare の画面 | ロボット対策（8） |
| `TURNSTILE_HOSTNAMES` | Text | Cloudflare の画面 | ロボット対策（8） |
| `CONTACT_DAILY_LIMIT` | Text | Cloudflare の画面 | 1日の上限（9） |
| `CLOUDFLARE_ACCOUNT_ID`・`CLOUDFLARE_API_TOKEN` | Secret | GitHub の `cloudflare-production` | デプロイ用（[GitHub Actions からデプロイする](#github-actions-からデプロイする)） |

Worker の名前（`shigei-lab-auth`）と URL（`https://shigei-lab-auth.shigei-pluto.workers.dev`）は，デプロイしても変わらない．

## 11. GitHub App に切り替える
「GitHubでログイン」の OAuth App と，研究室用の鍵（PAT，`GITHUB_TOKEN`）の2つを，GitHub App 1つにまとめる．GitHub App は研究室のリポジトリ（`pyonp4/shigei-lab`）だけに入れ，権限も編集画面に要るものだけにする．PAT と違って期限がないので，1年ごとに作り直す手間もなくなる．

**秘密鍵（.pem），Client secret，PAT は，だれにも送らない．** 研究室の人にも，チャットにも，Claude などの AI にも送らない．入れる先は，GitHub と Cloudflare の画面だけ．

### 11-0. 先に Worker を新しくする
GitHub App を使える `worker.js` が `main` に入っていることを確かめ，[GitHub Actions からデプロイする](#github-actions-からデプロイする) の「コードの更新方法」で公開する．
新しい Worker は，`GITHUB_APP_PRIVATE_KEY` が入るまでは，これまでどおり PAT（`GITHUB_TOKEN`）で保存する．なので，この時点ではだれの使い方も変わらない．

### 11-1. GitHub App を作る
1. GitHub にリポジトリの持ち主（`pyonp4`）でログインし，右上のアイコン →「Settings」→ 左の一番下「Developer settings」→「GitHub Apps」→「New GitHub App」
2. 次のように入れる（書いていない欄は，そのままにする）

| 欄 | 入れるもの |
|---|---|
| GitHub App name | `shigei-lab-editor`（GitHub 全体で重ならない名前にする必要がある．「already taken」と出たら `shigei-lab-editor-pyonp4` などにする．ログインのときの画面に出る名前） |
| Description | （なくてもよい）`重井研究室のサイトの編集画面` |
| Homepage URL | `https://pyonp4.github.io/shigei-lab/` |
| Callback URL | `https://shigei-lab-auth.shigei-pluto.workers.dev/callback`（最後の `/callback` を忘れない） |
| Expire user authorization tokens | チェックを入れたまま |
| Request user authorization (OAuth) during installation | チェックを外したまま |
| Enable Device Flow | チェックを外したまま |
| Setup URL | 空のまま |
| Webhook の「Active」 | **チェックを外す**（Webhook は使わない．外すと Webhook URL は要らなくなる） |

3. 「Permissions」の「Repository permissions」で，次の3つだけを変える．ほかは「No access」のまま．「Organization permissions」「Account permissions」も，すべて「No access」のまま

| 権限 | 選ぶもの | 何に使うか |
|---|---|---|
| Contents | **Read and write** | ファイルを読む・保存する（コミットを作り，`main` を進める）・最近の更新を見る |
| Actions | **Read-only** | ダッシュボードの「サイトへの反映」（GitHub Actions の結果）を見る |
| Metadata | Read-only（自動で付く．変えられない） | リポジトリの基本の情報 |

4. 「Where can this GitHub App be installed?」は **「Only on this account」** を選ぶ
5. 「Create GitHub App」を押す

PKCE（ログインの途中で合言葉を横取りされないようにする仕組み）は，Worker が自動で使う．GitHub App の画面で設定するものはない．

### 11-2. Client ID・Client secret・秘密鍵を控える
作った GitHub App の画面（「General」）で，次の3つを控える．

1. 「Client ID」（`Iv23li…` のような英数字）．公開されても困らない値
2. 「Client secrets」の「Generate a new client secret」を押し，出てきた Client secret をコピーする．**この画面を閉じると二度と見られない**ので，すぐ 11-4 で Cloudflare に入れる
3. 下のほうの「Private keys」の「Generate a private key」を押す．秘密鍵のファイル（`shigei-lab-editor.2026-12-24.private-key.pem` のような名前）がダウンロードされる

「App ID」（数字）も同じ画面に出るが，入れなくてよい（入れるときは 11-4 の `GITHUB_APP_ID`）．

### 11-3. 研究室のリポジトリだけにインストールする
1. GitHub App の画面の左のメニュー「Install App」→ `pyonp4` の横の「Install」
2. **「Only select repositories」** を選び，`pyonp4/shigei-lab` だけを選ぶ（「All repositories」にはしない）
3. 出てきた権限（Contents の読み書き，Actions と Metadata の読み取り）を確かめて「Install」

### 11-4. Cloudflare に入れる
Cloudflare の「Workers & Pages」→ `shigei-lab-auth` →「設定（Settings）」→「変数とシークレット（Variables and Secrets）」で，次のようにする．入れ終わったら「デプロイ（Deploy）」を押す（ここでの「デプロイ」は設定を保存するだけで，コードは変わらない．コードの更新は GitHub Actions だけで行う）．

| 名前 | 種類 | 入れるもの |
|---|---|---|
| `GITHUB_CLIENT_ID` | テキスト（Text） | 今ある値を，11-2-1 の Client ID に書き換える（鉛筆のボタン「編集」） |
| `GITHUB_CLIENT_SECRET` | **シークレット（Secret）** | 今ある値を，11-2-2 の Client secret に入れ替える |
| `GITHUB_APP_PRIVATE_KEY` | **シークレット（Secret）** | 「追加（Add）」で新しく作る．11-2-3 の .pem ファイルをメモ帳で開き，`-----BEGIN RSA PRIVATE KEY-----` の行から `-----END RSA PRIVATE KEY-----` の行まで，すべてをコピーして貼る |
| `GITHUB_APP_ID` | テキスト | （なくてもよい）App ID の数字 |

- 種類は必ず「シークレット（Secret）」にする（「テキスト」にすると，画面に鍵がそのまま出てしまう）．
- 貼ったときに改行が消えたり空白に変わったりしても，Worker はそのまま読める．
- 貼り終えたら，ダウンロードした .pem ファイルは削除してよい（なくしたときは，11-2-3 でいつでも作り直せる）．パソコンに残すなら，だれにも見られない場所に置く．

### 11-5. 動くか確かめる
1. 編集画面（https://pyonp4.github.io/shigei-lab/admin/ ）に，管理者のログインIDとパスワードでログインする
2. ダッシュボードの「やること」の下に「GitHub への保存に使っている鍵：GitHub App」と出ることを確かめる．「最近の更新」と「サイトへの反映」が出れば，読み込みは動いている
   - 「個人用アクセストークン（PAT）」と出るときは，`GITHUB_APP_PRIVATE_KEY` が入っていない（名前の打ち間違いも確かめる）
3. 何か1つ保存する（次に載せるニュースを追加する，など）．「保存しました」と出て，ダッシュボードの「最近の更新」に出ることを確かめる
4. ログアウトし，ログインの画面の「GitHubでログイン」を押す．GitHub に「Authorize shigei-lab-editor」（11-1 の名前）と出たら「Authorize」を押す．編集画面のダッシュボードに戻ってくれば成功
5. うまくいかないときは，下の「困ったとき」の GitHub App の項目を見る．すぐに元に戻したいときは，Cloudflare で `GITHUB_APP_PRIVATE_KEY` を削除すると，PAT での保存に戻る（PAT を消す前なら）

### 11-6. 古い OAuth App と PAT を消す
11-5 がすべてうまくいってから行う．

1. 古い OAuth App を削除する：GitHub の「Settings」→「Developer settings」→「OAuth Apps」→ 古いもの（`重井研究室 編集画面`）→ 左の「Advanced」→「Delete application」．これで，古い OAuth App で出した合言葉もすべて使えなくなる
2. Cloudflare の「変数とシークレット」で，`GITHUB_TOKEN` と `GITHUB_TOKEN_EXPIRES` を削除して「デプロイ」
3. PAT を無効にする：GitHub の「Settings」→「Developer settings」→「Personal access tokens」→「Fine-grained tokens」→ `shigei-lab-admin` →「Delete」（削除すると，その鍵はもう使えない）
4. もう一度，11-5 の 2〜3 を確かめる

### GitHub でログインできる人と，外すとき
- 「GitHubでログイン」で入れるのは，ログインのときに研究室のリポジトリに書き込める人（リポジトリの「Settings」→「Collaborators」に入っている人と持ち主）だけ．入った人は「編集者」になり，お問い合わせ・アカウント・操作の記録は使えない．
- 書き込めるかどうかは，ログインのときだけ確かめる．Collaborators から外しても，その人がログイン中なら，次のログインまで（何もしなければ8時間，長くてもログインから24時間）は使える．すぐに止めたいときは，Cloudflare の「Workers KV」→ `shigei-lab-accounts` で，`gsess:<GitHub のユーザー名（小文字）>:` で始まるものを削除する．
- GitHub の秘密鍵が漏れたかもしれないときは，GitHub App の画面の「Private keys」で新しい鍵を作って `GITHUB_APP_PRIVATE_KEY` を入れ替え，古い鍵を「Delete」する．

## 12. 編集画面を Worker と同じ場所に置かない理由（#110）
編集画面を Worker（`workers.dev`）から配信し，ログインを HttpOnly の Cookie にする構成も考えたが，**採らない**ことにした．今のまま，編集画面は GitHub Pages（`https://pyonp4.github.io/shigei-lab/admin/`）に置き，ログインの合言葉は sessionStorage に置いて `Authorization` ヘッダーで送る．

理由：
- 編集画面の URL が変わり，みんなのブックマークや案内を直す必要がある．
- 編集画面を少し直すたびに，Worker のデプロイ（GitHub Actions）が要るようになる．今は `main` に入れれば GitHub Pages に出る．
- 守りたいことは，今の形でも満たせる．GitHub の鍵や合言葉はブラウザに置かず Worker の中だけにある（ブラウザが持つのは，Worker の合言葉だけ．期限は何もしないまま8時間・最長24時間で，ログアウトすると Worker 側でも消える）．ページに入り込んだスクリプトに合言葉を読まれる心配は，Content Security Policy（CSP．別の作業で入れる）で小さくする．
- Cookie を使わないので，CSRF（ほかのサイトから勝手にお願いを送られること）の対策も要らない．Worker は，許可した編集画面（`ALLOWED_RETURN`）以外からのお願いを断る．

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

GitHub のアカウントで入ってもらうときは，GitHub のリポジトリの「Settings」→「Collaborators」で招待する（「GitHubでログイン」で編集者として入れる）．外すときも同じ画面で外す．外した人も，ログイン中なら最長24時間は使える（11 の「GitHub でログインできる人と，外すとき」）．

## 困ったとき
- 「戻り先の編集画面が許可されていません」：`ALLOWED_RETURN` の値と，編集画面の URL が合っているか確かめる
- 「ログインをやり直してください」：10分以上たったか，ブラウザが Cookie を止めている．もう一度ログインする
- 「GitHub から合言葉を受け取れませんでした」：`GITHUB_CLIENT_ID` と `GITHUB_CLIENT_SECRET` が同じ GitHub App のものか，GitHub App の Callback URL が `https://shigei-lab-auth.shigei-pluto.workers.dev/callback` になっているか確かめる
- GitHub で「The redirect_uri is not associated with this application」と出る：GitHub App の Callback URL を上と同じにする
- 「…書き込む権限がないか，GitHub App がこのリポジトリにインストールされていません」：その人がリポジトリの Collaborators に入っているか，GitHub App が `pyonp4/shigei-lab` にインストールされているか（11-3）確かめる
- 編集画面に「GitHub でのログインをやり直してください」と出る：GitHub から戻ってから60秒以上たったか，同じ画面をもう一度開いた．もう一度「GitHubでログイン」を押す
- 保存や読み込みで「GitHub App が研究室のリポジトリ（…）にインストールされていません」：11-3 をやり直す
- 「GitHub App の秘密鍵（GITHUB_APP_PRIVATE_KEY）が読めません」：.pem ファイルの中身を，BEGIN の行から END の行まで欠けずに貼ったか確かめる．だめなら 11-2-3 で鍵を作り直して入れ替える
- 「GitHub App として GitHub に入れませんでした」：`GITHUB_CLIENT_ID`（または `GITHUB_APP_ID`）と `GITHUB_APP_PRIVATE_KEY` が同じ GitHub App のものか確かめる．GitHub App の画面で秘密鍵を削除していないかも確かめる
- 「GitHub App の合言葉をもらえませんでした」：GitHub App の Permissions が 11-1-3 のとおりか確かめる．Permissions を変えたときは，GitHub の「Settings」→「Applications」→「Installed GitHub Apps」で，変更の承認（Review request）が出ていないか確かめる
- アクセス解析に「Cloudflare からアクセス数を読めませんでした（…）」と出る：（…）の中に Cloudflare からの理由が出る．`CF_ACCOUNT_ID` と，API トークンの権限が「Account Analytics：Read」になっているか確かめる
- アクセス解析の数字が 0 のまま：サイトのページに 5-6 のタグが入っているか，`CF_SITE_TAG` の値が合っているか確かめる（迷ったら `CF_SITE_TAG` を消す）
- 編集画面のメニューに「お問い合わせ」が出ない・「読む権限がありません」と出る：管理者と「お問い合わせ担当」の人だけが読める（6）．管理者に「アカウント」→「編集」で「お問い合わせ担当にする」を付けてもらう．GitHub でログインしているときは，ログインIDとパスワードでログインし直す
- 編集画面の「お問い合わせ」に「準備がまだです」と出る：Worker のバインディングの変数名が `MESSAGES`（大文字）になっているか，貼り替えた後に「デプロイ」したか確かめる
- フォームで送ると「送信できませんでした」と出る：Worker に `TURNSTILE_SECRET_KEY` が入っているか，値が Turnstile のウィジェットの Secret key と合っているか確かめる（違うと Cloudflare に確かめられず，受け付けない）
- フォームで送ると「ロボットではないことの確認ができませんでした」と何度も出る：ウィジェットのホスト名と `TURNSTILE_HOSTNAMES` に，サイトのホスト名（`pyonp4.github.io`）が入っているか確かめる．`docs/contact.html` の `data-sitekey` が，`TURNSTILE_SECRET_KEY` と同じウィジェットのものかも確かめる
- フォームに「確認を読み込めませんでした」と出る：見ている人のブラウザや通信が `challenges.cloudflare.com` を止めている．メールでの問い合わせを案内しているので，そのままでよい
- Turnstile の Secret key が漏れたとき：ウィジェットの設定画面で Secret key を作り直し，`TURNSTILE_SECRET_KEY` を入れ替える
- ログインで「ID とパスワードのログインの準備（ACCOUNTS）がまだです」：バインディングの変数名が `ACCOUNTS`（大文字）になっているか，貼り替えた後に「デプロイ」したか確かめる
- 保存で「GitHub に保存する鍵（GITHUB_APP_PRIVATE_KEY か GITHUB_TOKEN）がまだ入っていません」：11 の手順で GitHub App を入れる
- 保存で「研究室用の GitHub の鍵が切れているか間違っています」（PAT を使っている間）：11 の手順で GitHub App に切り替えるか，7-1 の手順で鍵を作り直し，`GITHUB_TOKEN` と `GITHUB_TOKEN_EXPIRES` を入れ直す
- 保存で「Resource not accessible by personal access token」：鍵の Permissions で Contents が「Read and write」になっているか確かめる
- フォームで送ると「続けて送られました」と出る：同じ送信元から1分に2件目を送った．1分待てば送れる（9）
- フォームに「今日のお問い合わせの受け付けは終わりました」と出る：1日の上限（9）に達した．日本時間の9時に再開する．よく起きるなら，編集画面の「お問い合わせ」に届いたものがいたずらでないか確かめ，`CONTACT_DAILY_LIMIT` を見直す
- お問い合わせで「準備がまだです」（501）が出る：Cloudflare の画面の「コードを編集」で貼り替えた可能性がある．GitHub Actions の「Cloudflare Worker のデプロイ」をもう一度実行する
- デプロイで KV の ID についてのエラーが出る：`wrangler.production.toml` の `MESSAGES_KV_ID`・`ACCOUNTS_KV_ID` を，Cloudflare の「Workers KV」の一覧にある ID に書き換えたか確かめる
- デプロイで「Authentication error」や権限のエラーが出る：`CLOUDFLARE_API_TOKEN` の権限に「アカウント → Workers Scripts → 編集」があるか確かめる．KV についての権限のエラーなら，同じトークンに「アカウント → Workers KV Storage → 編集」を足す
- ログインで「Error 1102」（Worker の計算時間が長すぎる）が出る：`PBKDF2_ITER`（種類：Text）に `50000` を入れてデプロイし，もう一度試す（パスワードは次のログインで自動的に作り直される）
- 管理者が全員パスワードを忘れた：`SETUP_CODE` を入れ直しても，管理者が残っていると最初の設定は使えない．Cloudflare の「Workers KV」→ `shigei-lab-accounts` で，管理者の `user:<ログインID>` を削除してから，7-5 をやり直す
- 研究室用の鍵が漏れたかもしれないとき：GitHub の「Fine-grained tokens」でその鍵を削除（Revoke）し，新しい鍵を作って `GITHUB_TOKEN` を入れ替える
- Client secret をなくした・漏れたとき：GitHub App の画面で新しい secret を作り，`GITHUB_CLIENT_SECRET` を入れ替えて，古い secret を削除する
- GitHub App の秘密鍵が漏れたかもしれないとき：GitHub App の画面の「Private keys」で新しい鍵を作り，`GITHUB_APP_PRIVATE_KEY` を入れ替えて，古い鍵を「Delete」する

## 安全のための決まり
- GitHub の鍵（GitHub App の秘密鍵，Client secret，PAT）は Worker の Secret にだけ置く．GitHub への読み書きは，すべて Worker の `/gh` が代わりに行い，編集画面は api.github.com に直接送らない
- GitHub App の合言葉（installation access token）は，このリポジトリだけ・決めた権限（Contents の読み書き，Actions と Metadata の読み取り）だけのものを Worker がその都度もらい，1時間で切れる．Worker のメモリにだけ置き，KV には置かない
- 「GitHubでログイン」は，state（偽のログインの戻りを見分ける乱数）と PKCE（S256）を使う．state・PKCE の値・戻り先は，Worker の `/callback` にだけ送られる Cookie（HttpOnly・Secure・SameSite=Lax，10分）に置く．戻り先は `ALLOWED_RETURN` の場所だけに限る
- GitHub から受け取った合言葉は，その人と書き込む権限を確かめたらすぐに GitHub 側でも無効にして捨てる．保存しない・編集画面に渡さない・URL に載せない．編集画面には，1回だけ・60秒だけ使える引換券（`#ghcode=…`）を URL の `#` の後ろ（サーバーの記録に残らない）で渡し，編集画面はすぐに URL から消して `/auth/github` で Worker の合言葉（`sg_…`）に替える
- Worker の API が受け付けるのは，Worker の合言葉（`sl_…`・`sg_…`）だけ．GitHub の合言葉そのものは受け付けない
- 編集画面が覚えるのは Worker の合言葉だけで，タブを閉じると消える（sessionStorage）．前の仕組みで残った GitHub の合言葉は，開いたときに消す
- GitHub でログインした人の合言葉（`sg_…`）も，ID とパスワードの人と同じく，何もしないまま8時間・ログインから最長24時間で切れ，ログアウトで Worker 側でも消える．KV には合言葉のハッシュだけを置く．GitHub でログインした人は編集者で，お問い合わせ・アカウント・操作の記録・パスワードの変更は使えない．保存の作者は，GitHub のユーザー名と GitHub の noreply のメールアドレスになる
- お問い合わせ（`/messages`）は，ID とパスワードでログインした管理者と「お問い合わせ担当」の人だけが読める（一覧・中身・既読・削除のすべて．Worker が毎回確かめる）．GitHub でログインした人や，担当でない編集者は 403 で断る
- お問い合わせは自動では消さない．編集画面で削除したときだけ消える（6）
- 編集画面に返すのは画面に出すものだけ（一覧は名前・件名・日時・既読，中身はそれにメールアドレス・本文）．エラーの返事に入力した内容は入れない．Workers Logs には名前・メールアドレス・本文・トークン・IP アドレスを残さない（10）
- フォームは JavaScript が動いたときだけ使える．JavaScript が動かないときや通信が切れたときも，入力した内容が URL に付いて送られることはない（`method="post"` で，入力欄は最初は使えないようにしてある）．JavaScript が動かないときはメールを案内する
- フォームからの受け付け（`/contact`）は，`ALLOWED_RETURN` と同じサイトのページからだけ受け付け，同じところから1分に1回まで，サイト全体で1日100件までにする（9）
- お問い合わせは，入力の形（文字の種類・長さ・メールアドレス）と，Turnstile の確認の結果（本物か，期限内で未使用か，許可したホスト名のお問い合わせフォームで作られたものか）を確かめてから保管庫に入れる．どれかが合わないもの，Cloudflare に確かめられないものは，保管庫に何も書かずに断る
- Turnstile の Secret key は Worker の Secret にだけ置く．サイトに書くのは公開してよいサイトキーだけ
- ID とパスワードのログイン：パスワードはそのまま保存せず，PBKDF2（SHA-256，10万回）で混ぜたものだけを KV に置く．同じ ID で5回続けて間違えると15分ロック，同じところ（IP）からは15分に20回まで．ID がないときも，パスワードが違うときと同じ答え・同じ時間にして，ID があるかどうかを分からなくしている
- ログイン中の合言葉（`sl_…`）は，何もしないまま8時間，ログインから最長24時間で切れる．KV には合言葉のハッシュだけを置く．パスワードを変えると，その人のほかのログインもすべて切れる
- `/gh` は，編集画面が使う GitHub の操作（ファイルを読む，main に保存する，最近の更新と反映の状況を見る）だけを通す．`main` 以外のブランチ，強制的な上書き（force），`.github/` と `auth-worker/` の書き換えは断る．書いた人（author）は，送られてきた名前ではなく，ログインしている人の表示名にする
- だれが，いつ，何をしたか（ログイン・通常の失敗・保存・アカウントの変更）は KV に1年間残り，管理者が編集画面の「操作の記録」で見られる
- アクセス数（`/stats`）は，編集画面にログインしている人（Worker の合言葉を持っている人）にだけ返す．Cloudflare の API トークンは Worker の中にだけ置き，編集画面には渡さない
