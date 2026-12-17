// 研究室サイトの編集画面（docs/admin/）の「GitHubでログイン」を仲立ちする Cloudflare Worker
//
// GitHub のログインでは，最後に「秘密の鍵（Client secret）」を使って合言葉（アクセストークン）を受け取る必要がある．
// 秘密の鍵はサイト（誰でも見られる）に置けないので，この Worker が預かって代わりに受け取る．
//
//   /login?return=<編集画面のURL>  … GitHub のログイン画面へ送る
//   /callback                       … GitHub から戻ってきたら合言葉を受け取り，編集画面へ返す（URL の # の後ろに付ける）
//
// Cloudflare の設定（Settings → Variables and Secrets）に次の3つを入れる
//   GITHUB_CLIENT_ID      … GitHub の OAuth App の Client ID
//   GITHUB_CLIENT_SECRET  … GitHub の OAuth App の Client secret（種類は Secret にする）
//   ALLOWED_RETURN        … 戻ってよい編集画面の場所（カンマ区切り）
//                            例：https://pyonp4.github.io/shigei-lab/admin/,http://localhost:8765/admin/

const STATE_COOKIE = "shigei_lab_login";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/login") return login(url, env);
    if (url.pathname === "/callback") return callback(request, url, env);
    return new Response("shigei-lab login helper", { headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};

const allowedReturns = (env) =>
  String(env.ALLOWED_RETURN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

// 戻り先が許可した編集画面の中かどうか
const isAllowedReturn = (env, ret) => allowedReturns(env).some((base) => ret === base || ret.startsWith(base));

const page = (message, status = 400) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><title>ログイン</title><p style="font-family:sans-serif">${message}</p>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } }
  );

function login(url, env) {
  const ret = url.searchParams.get("return") || "";
  if (!isAllowedReturn(env, ret)) return page("戻り先の編集画面が許可されていません．");
  const state = crypto.randomUUID();
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", `${url.origin}/callback`);
  authorize.searchParams.set("scope", "public_repo");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("allow_signup", "false");
  // 本人がログインを始めたことを確かめるため，state と戻り先を10分だけ覚えておく
  const cookie = `${STATE_COOKIE}=${encodeURIComponent(JSON.stringify({ state, ret }))}; Path=/callback; Max-Age=600; HttpOnly; Secure; SameSite=Lax`;
  return new Response(null, { status: 302, headers: { location: authorize.toString(), "set-cookie": cookie } });
}

async function callback(request, url, env) {
  const clear = `${STATE_COOKIE}=; Path=/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
  let saved = null;
  const raw = (request.headers.get("cookie") || "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${STATE_COOKIE}=`));
  try {
    saved = raw ? JSON.parse(decodeURIComponent(raw.slice(STATE_COOKIE.length + 1))) : null;
  } catch {
    saved = null;
  }
  const code = url.searchParams.get("code");
  if (!saved || !code || url.searchParams.get("state") !== saved.state || !isAllowedReturn(env, saved.ret)) {
    return page("ログインをやり直してください（時間が経ちすぎたか，別の画面から始まりました）．");
  }

  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: `${url.origin}/callback`,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.access_token) return page("GitHub から合言葉を受け取れませんでした．もう一度ログインしてください．");

  // 合言葉は URL の # の後ろに付けて返す（# の後ろはサーバーに送られない）
  const back = `${saved.ret.split("#")[0]}#token=${encodeURIComponent(data.access_token)}`;
  return new Response(null, {
    status: 302,
    headers: { location: back, "set-cookie": clear, "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}
