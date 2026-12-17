# 編集画面のログインの仲立ち（Cloudflare Worker）

研究室サイトの編集画面（`docs/admin/`，公開先は https://pyonp4.github.io/shigei-lab/admin/ ）の「GitHubでログイン」を動かすための小さなプログラムです．

GitHub のログインでは，最後に「秘密の鍵（Client secret）」を使う必要があります．秘密の鍵は誰でも見られるサイトには置けないので，Cloudflare Workers（無料）にこのプログラムを置いて，鍵を預けます．

- プログラム：`worker.js`（1つのファイルだけ）
- 費用：無料（Workers の無料枠は1日10万回まで．ログインは1日に数回）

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

## 編集できる人を増やす
GitHub のリポジトリの「Settings」→「Collaborators」で，研究室メンバーの GitHub アカウントを招待する．招待されていない人はログインできても保存できない（編集画面に「権限がありません」と出る）．

## 困ったとき
- 「戻り先の編集画面が許可されていません」：`ALLOWED_RETURN` の値と，編集画面の URL が合っているか確かめる
- 「ログインをやり直してください」：10分以上たったか，ブラウザが Cookie を止めている．もう一度ログインする
- 「GitHub から合言葉を受け取れませんでした」：`GITHUB_CLIENT_ID` と `GITHUB_CLIENT_SECRET` が合っているか，OAuth App の callback URL が Worker の URL ＋ `/callback` になっているか確かめる
- Client secret をなくした・漏れたとき：OAuth App の画面で新しい secret を作り，`GITHUB_CLIENT_SECRET` を入れ替えて，古い secret を削除する

## 安全のための決まり
- ログインで受け取る合言葉（アクセストークン）は，編集画面のタブを閉じると消える（ブラウザの sessionStorage にだけ置く）
- 合言葉は URL の `#` の後ろで渡すので，サーバーの記録に残らない
- 戻り先は `ALLOWED_RETURN` の場所だけに限る．ログインの途中で別の画面から始まったものは受け付けない
