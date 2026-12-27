// 研究室サイトの編集画面（docs/admin/）のログインと，GitHub への読み書きを仲立ちする Cloudflare Worker
//
// 編集画面（ブラウザ）には GitHub の鍵やトークンを渡さない．GitHub への読み書きは，すべてこの Worker が
// 「研究室の GitHub の鍵」で代わりに行う（/gh/…）．編集画面が持つのは，この Worker のログインの合言葉（セッション）だけ．
//
// ログインの方法は2つ．どちらも，合言葉は sessionStorage に置き，Authorization ヘッダーで送る（Cookie は使わない）
//   ・ログインIDとパスワード … /auth/login で合言葉（sl_…）を受け取る
//   ・GitHubでログイン      … GitHub App でログインし，この Worker が GitHub の合言葉を確かめてすぐ捨て，代わりに合言葉（sg_…）を作る
//
//   /login?return=<編集画面のURL>  … GitHub のログイン画面へ送る（state と PKCE を使う．戻り先は ALLOWED_RETURN の中だけ）
//   /callback                       … GitHub から戻ってきたら，その人がリポジトリに書き込めるか確かめ，GitHub の合言葉は捨てる．
//                                     編集画面へは，1回だけ・60秒だけ使える引換券（#ghcode=…）を付けて戻す
//   /auth/github                    … 編集画面が引換券を送ると，ログインの合言葉（sg_…）を返す
//
// Cloudflare の設定（Settings → Variables and Secrets）に次を入れる（手順は auth-worker/README.md）
//   GITHUB_CLIENT_ID        … GitHub App の Client ID（種類は Text か Secret）
//   GITHUB_CLIENT_SECRET    … GitHub App の Client secret（種類は Secret にする）
//   GITHUB_APP_PRIVATE_KEY  … GitHub App の秘密鍵（.pem の中身をそのまま．種類は Secret にする）
//                              入っていないときは，これまでどおり GITHUB_TOKEN（PAT）で読み書きする
//   GITHUB_APP_ID           … （なくてもよい）GitHub App の App ID．入れないときは GITHUB_CLIENT_ID を使う
//   ALLOWED_RETURN          … 戻ってよい編集画面の場所（カンマ区切り）
//                              例：https://pyonp4.github.io/shigei-lab/admin/,http://localhost:8765/admin/
//
// アクセス数（Cloudflare Web Analytics）を編集画面に出すときは，さらに次を入れる
//   CF_ACCOUNT_ID   … Cloudflare のアカウント ID（32文字）
//   CF_API_TOKEN    … 「Account Analytics：Read」だけを許した API トークン（種類は Secret にする）
//   CF_SITE_TAG     … （なくてもよい）Web Analytics のサイトの Site tag．ないときは SITE_HOST で絞り込む
//   SITE_HOST       … （なくてもよい）サイトのホスト名．入れないときは pyonp4.github.io
//   GITHUB_REPO     … （なくてもよい）読み書きするリポジトリ．入れないときは pyonp4/shigei-lab
//
//   /stats?days=30  … アクセス数を返す．リポジトリに保存できる人（編集画面にログインした人）だけが見られる
//
// お問い合わせフォームを使うときは，Cloudflare の KV（保管庫）を作り，この Worker に次の名前でつなぐ（Bindings）
//   MESSAGES        … お問い合わせを入れておく KV
//
//   /contact        … サイトのお問い合わせフォームから送られた内容を受け取り，MESSAGES に入れる
//   /messages       … お問い合わせの一覧・中身・既読・対応状況・削除（管理者と「お問い合わせ担当」の人だけ）
//   /notifications  … 通知先の一覧・追加・削除（担当者の割り当てと同じく管理者だけ）
//
// お問い合わせは自動では消さない．編集画面で「削除」したときだけ消える
//
// お問い合わせのロボット対策（Cloudflare Turnstile）に，さらに次を入れる
//   TURNSTILE_SECRET_KEY      … Turnstile のウィジェットの Secret key（種類は Secret にする）．ないときは受け付けない
//   TURNSTILE_HOSTNAMES       … （なくてもよい）フォームを置いてよいホスト名（カンマ区切り）．入れないときは pyonp4.github.io
//   TURNSTILE_ALLOW_TEST_KEYS … 手元で試すときだけ 1 にする（公式のテスト用キーの結果を通す）．本番では入れない
//
// お問い合わせの送りすぎを止める仕組み．どれも auth-worker/wrangler.production.toml に書いてあり，
// GitHub Actions の「Cloudflare Worker のデプロイ」で入る（Cloudflare の画面では作れない）．ないときは受け付けない
//   CONTACT_TRY    … 同じ送信元から送る試みを 1分に5回まで（Rate Limiting）
//   CONTACT_SEND   … 同じ送信元から，ロボット対策に通った送信を 1分に1回まで（Rate Limiting）
//   CONTACT_QUOTA  … サイト全体の 1日の受付件数を数える（Durable Object，下の ContactQuota）
//   CONTACT_DAILY_LIMIT … （なくてもよい）1日に受け付ける件数．入れないときは 100．日付は UTC（日本時間の9時に切り替わる）

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/login") return login(url, env);
    if (url.pathname === "/callback") return callback(request, url, env);
    if (url.pathname === "/stats") return stats(request, url, env);
    if (url.pathname === "/contact") return contact(request, env, ctx);
    if (url.pathname === "/notifications") return notifications(request, env);
    if (url.pathname === "/messages" || url.pathname.startsWith("/messages/")) return messages(request, url, env);
    if (url.pathname.startsWith("/auth/")) return auth(request, url, env);
    if (url.pathname === "/accounts" || url.pathname.startsWith("/accounts/")) return accounts(request, url, env);
    if (url.pathname === "/log") return auditLog(request, url, env);
    if (url.pathname.startsWith("/gh/")) return githubProxy(request, url, env);
    return new Response("shigei-lab login helper", { headers: { "content-type": "text/plain; charset=utf-8" } });
  },
  async scheduled(event, env) {
    await inboxStore(env, "schedule");
  },
};

const allowedReturns = (env) =>
  String(env.ALLOWED_RETURN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

// 戻り先が許可した編集画面の中かどうか
const isAllowedReturn = (env, ret) => allowedReturns(env).some((base) => ret === base || ret.startsWith(base));

// Worker が返す HTML は，この短いお知らせだけ．スクリプトも外の読み込みも使わないので，CSP ですべて止める（#100）
const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// 文字を HTML に入れてよい形にする
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const page = (message, status = 400, back = "") =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>ログイン</title><div style="font-family:sans-serif;max-width:40em;margin:3em auto;line-height:1.8"><p>${escapeHtml(message)}</p>${
      back ? `<p><a href="${escapeHtml(back)}">編集画面に戻る</a></p>` : ""
    }</div>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": PAGE_CSP, "x-content-type-options": "nosniff" } }
  );

// ===== GitHubでログイン =====
// GitHub App（または切り替え前の OAuth App）のユーザー認可を使う．どちらも同じ GitHub の画面・同じやりとりで動くので，
// 切り替えは Cloudflare の GITHUB_CLIENT_ID・GITHUB_CLIENT_SECRET を入れ替えるだけでよい
//   1. /login：state（偽のログインの戻りを見分ける乱数）と PKCE の code_verifier を作り，Cookie（/callback にだけ送られる，10分）に置く
//   2. /callback：state を比べ，code と code_verifier で GitHub の合言葉を受け取る．その人と，リポジトリに書き込めるか（push）を確かめ，
//      GitHub の合言葉はすぐに無効にして捨てる（保存しない・返さない）
//   3. 1回だけ・60秒だけ使える引換券を作り，編集画面の URL の # の後ろ（#ghcode=…）に付けて戻す．合言葉そのものは URL に載せない
//   4. 編集画面は引換券を /auth/github に送り，この Worker の合言葉（sg_…）を受け取る
// リポジトリに書き込めるかは，ログインのときだけ確かめる．共同編集者（Collaborators）から外した人も，ログイン中の合言葉は
// 最長24時間（何もしなければ8時間）使える．すぐに止めたいときは README の「困ったとき」を参照
const STATE_COOKIE = "shigei_lab_login";
const GH_CODE_TTL = 60; // 引換券の期限（秒）．KV の期限の最短も60秒

async function pkceChallenge(verifier) {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verifier))));
}

async function login(url, env) {
  const ret = url.searchParams.get("return") || "";
  if (!isAllowedReturn(env, ret)) return page("戻り先の編集画面が許可されていません．");
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.ACCOUNTS) {
    return page("GitHub でのログインの準備がまだです．ログインIDとパスワードでログインしてください．", 501, ret);
  }
  const state = b64url(randomBytes(32));
  const verifier = b64url(randomBytes(32));
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", `${url.origin}/callback`);
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("code_challenge", await pkceChallenge(verifier));
  authorize.searchParams.set("code_challenge_method", "S256");
  authorize.searchParams.set("allow_signup", "false");
  // 本人がログインを始めたことを確かめるため，state・PKCE の code_verifier・戻り先を10分だけ覚えておく
  const cookie = `${STATE_COOKIE}=${encodeURIComponent(JSON.stringify({ state, verifier, ret }))}; Path=/callback; Max-Age=600; HttpOnly; Secure; SameSite=Lax`;
  return new Response(null, { status: 302, headers: { location: authorize.toString(), "set-cookie": cookie, "cache-control": "no-store" } });
}

const ghHeaders = (token) => ({
  accept: "application/vnd.github+json",
  authorization: `Bearer ${token}`,
  "user-agent": "shigei-lab-admin",
  "x-github-api-version": "2022-11-28",
});

async function callback(request, url, env) {
  const clear = `${STATE_COOKIE}=; Path=/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
  const fail = (message, back = "") => {
    const res = page(message, 400, back);
    res.headers.set("set-cookie", clear);
    return res;
  };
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
  const state = url.searchParams.get("state") || "";
  if (
    !saved ||
    typeof saved.state !== "string" ||
    typeof saved.verifier !== "string" ||
    typeof saved.ret !== "string" ||
    !sameText(state, saved.state) ||
    !isAllowedReturn(env, saved.ret)
  ) {
    return fail("ログインをやり直してください（時間が経ちすぎたか，別の画面から始まりました）．");
  }
  const back = saved.ret.split("#")[0];
  if (url.searchParams.get("error")) return fail("GitHub でのログインが取り消されました．", back);
  if (!code) return fail("ログインをやり直してください（時間が経ちすぎたか，別の画面から始まりました）．", back);
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.ACCOUNTS) return fail("GitHub でのログインの準備がまだです．", back);

  let token = "";
  try {
    const res = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json", "user-agent": "shigei-lab-admin" },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        code_verifier: saved.verifier,
        redirect_uri: `${url.origin}/callback`,
      }),
    });
    const data = await res.json().catch(() => ({}));
    token = typeof data.access_token === "string" ? data.access_token : "";
  } catch {
    token = "";
  }
  if (!token) return fail("GitHub から合言葉を受け取れませんでした．もう一度ログインしてください．", back);

  // その人と，研究室のリポジトリに書き込めるかを確かめる．終わったら GitHub の合言葉は無効にして捨てる
  let gh = null;
  let canPush = false;
  try {
    const [u, r] = await Promise.all([
      fetch("https://api.github.com/user", { headers: ghHeaders(token) }),
      fetch(`https://api.github.com/repos/${repoOf(env)}`, { headers: ghHeaders(token) }),
    ]);
    const user = u.ok ? await u.json().catch(() => null) : null;
    const repo = r.ok ? await r.json().catch(() => null) : null;
    if (user && typeof user.login === "string" && GH_LOGIN.test(user.login.toLowerCase()) && Number.isInteger(user.id)) {
      gh = { login: user.login, id: user.id, name: typeof user.name === "string" ? user.name : "" };
    }
    canPush = repo?.permissions?.push === true;
  } catch {
    gh = null;
  }
  await revokeGithubToken(env, token);
  token = "";
  if (!gh) return fail("GitHub のアカウントを確かめられませんでした．もう一度ログインしてください．", back);
  if (!canPush) {
    await writeLog(env, githubLogName(gh.login), "login_fail", "リポジトリに書き込む権限がない");
    return fail(
      `${gh.login} さんは，研究室のリポジトリ（${repoOf(env)}）に書き込む権限がないか，GitHub App がこのリポジトリにインストールされていません．リポジトリの共同編集者（Collaborators）に入っているか確かめるか，ログインIDとパスワードでログインしてください．`,
      back
    );
  }

  // 引換券を作る．KV には引換券のハッシュだけを置き，1回使ったら消す
  const ticket = b64url(randomBytes(32));
  await env.ACCOUNTS.put(`ghcode:${await sha256(ticket)}`, JSON.stringify({ ...gh, at: Date.now() }), { expirationTtl: GH_CODE_TTL });
  return new Response(null, {
    status: 302,
    headers: { location: `${back}#ghcode=${ticket}`, "set-cookie": clear, "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}

// GitHub の合言葉を，GitHub 側でも使えないようにする（うまくいかなくても，この Worker は合言葉を持たない）
async function revokeGithubToken(env, token) {
  try {
    await fetch(`https://api.github.com/applications/${encodeURIComponent(env.GITHUB_CLIENT_ID)}/token`, {
      method: "DELETE",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}`,
        "content-type": "application/json",
        "user-agent": "shigei-lab-admin",
        "x-github-api-version": "2022-11-28",
      },
      body: JSON.stringify({ access_token: token }),
    });
  } catch {
    /* 何もしない */
  }
}

// ===== アクセス数 =====

// 編集画面（ALLOWED_RETURN と同じ場所）からだけ読めるようにする
function corsHeaders(request, env) {
  const origin = request.headers.get("origin") || "";
  const allowed = allowedReturns(env).some((base) => {
    try {
      return new URL(base).origin === origin;
    } catch {
      return false;
    }
  });
  return allowed
    ? {
        "access-control-allow-origin": origin,
        "access-control-allow-headers": "authorization, content-type, accept, x-github-api-version",
        "access-control-allow-methods": "GET, POST, PATCH, DELETE",
        "access-control-max-age": "600",
        vary: "origin",
      }
    : { vary: "origin" };
}

const json = (request, env, data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...corsHeaders(request, env) },
  });

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const DAY = 24 * 60 * 60 * 1000;
const JST = 9 * 60 * 60 * 1000;
const jstDate = (ms) => new Date(ms + JST).toISOString().slice(0, 10);

async function stats(request, url, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  const who = await authorize(request, env);
  if (who instanceof Response) return who;
  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) {
    return json(request, env, { error: "not_configured", message: "アクセス数の設定（CF_ACCOUNT_ID・CF_API_TOKEN）がまだです" }, 501);
  }

  const days = Math.min(90, Math.max(1, parseInt(url.searchParams.get("days") || "30", 10) || 30));
  // 日本時間の今日を最後の日として，days 日分．比べるために，その前の days 日分も数える
  const now = Date.now();
  const todayStart = Date.parse(`${jstDate(now)}T00:00:00+09:00`);
  const from = todayStart - (days - 1) * DAY;
  const prevFrom = from - days * DAY;

  try {
    const current = await queryRange(env, from, now);
    let prev = null;
    try {
      prev = (await queryRange(env, prevFrom, from, { totalsOnly: true })).totals;
    } catch {
      prev = null; // 古すぎて読めないときなどは，比べずに出す
    }
    // 日ごと（日本時間）にまとめ，アクセスのない日も 0 として並べる
    const daily = [];
    for (let t = from; t <= todayStart; t += DAY) daily.push({ date: jstDate(t), views: 0, visits: 0 });
    const byDate = new Map(daily.map((d) => [d.date, d]));
    for (const hr of current.hours) {
      const d = byDate.get(jstDate(Date.parse(hr.time)));
      if (d) {
        d.views += hr.views;
        d.visits += hr.visits;
      }
    }
    return json(request, env, {
      days,
      from: jstDate(from),
      to: jstDate(now),
      updated: new Date(now).toISOString(),
      totals: current.totals,
      prev,
      daily,
      pages: top(current.pages),
      referrers: top(current.referrers),
      devices: top(current.devices),
      countries: top(current.countries),
    });
  } catch (e) {
    return json(request, env, { error: "cloudflare", message: `Cloudflare からアクセス数を読めませんでした（${e.message}）` }, 502);
  }
}

// 名前ごとの数を多い順に並べる（上位20）
const top = (map) =>
  [...map]
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.views - a.views || b.visits - a.visits)
    .slice(0, 20);

// [start, end) の間を30日ずつに分けて数え，合わせる
async function queryRange(env, start, end, { totalsOnly = false } = {}) {
  const out = { totals: { views: 0, visits: 0 }, hours: [], pages: new Map(), referrers: new Map(), devices: new Map(), countries: new Map() };
  const add = (map, key, g) => {
    const v = map.get(key) || { views: 0, visits: 0 };
    v.views += g.count || 0;
    v.visits += g.sum?.visits || 0;
    map.set(key, v);
  };
  for (let s = start; s < end; s += 30 * DAY) {
    const e = Math.min(end, s + 30 * DAY);
    const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
    const acc = await graphql(env, rangeQuery(env, iso(s), iso(e), totalsOnly));
    for (const g of acc.total || []) {
      out.totals.views += g.count || 0;
      out.totals.visits += g.sum?.visits || 0;
    }
    if (totalsOnly) continue;
    for (const g of acc.hours || []) out.hours.push({ time: g.dimensions.datetimeHour, views: g.count || 0, visits: g.sum?.visits || 0 });
    for (const g of acc.pages || []) add(out.pages, g.dimensions.requestPath || "/", g);
    for (const g of acc.referrers || []) add(out.referrers, g.dimensions.refererHost || "", g);
    for (const g of acc.devices || []) add(out.devices, g.dimensions.deviceType || "", g);
    for (const g of acc.countries || []) add(out.countries, g.dimensions.countryName || "", g);
  }
  return out;
}

const quote = (s) => JSON.stringify(String(s));
function rangeQuery(env, start, end, totalsOnly) {
  const site = env.CF_SITE_TAG
    ? `{ siteTag: ${quote(env.CF_SITE_TAG)} }`
    : `{ requestHost: ${quote(env.SITE_HOST || "pyonp4.github.io")} }`;
  const filter = `{ AND: [{ datetime_geq: ${quote(start)}, datetime_lt: ${quote(end)} }, { bot: 0 }, ${site}] }`;
  const group = (alias, dim, limit, order) =>
    `${alias}: rumPageloadEventsAdaptiveGroups(filter: ${filter}, limit: ${limit}, orderBy: [${order}]) { count sum { visits } dimensions { ${dim} } }`;
  return `{ viewer { accounts(filter: { accountTag: ${quote(env.CF_ACCOUNT_ID)} }) {
    total: rumPageloadEventsAdaptiveGroups(filter: ${filter}, limit: 1) { count sum { visits } }
    ${
      totalsOnly
        ? ""
        : [
            group("hours", "datetimeHour", 1000, "datetimeHour_ASC"),
            group("pages", "requestPath", 100, "count_DESC"),
            group("referrers", "refererHost", 50, "sum_visits_DESC"),
            group("devices", "deviceType", 10, "sum_visits_DESC"),
            group("countries", "countryName", 20, "sum_visits_DESC"),
          ].join("\n    ")
    }
  } } }`;
}

async function graphql(env, query) {
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const data = await res.json().catch(() => ({}));
  if (data.errors?.length) throw new Error(data.errors.map((e) => e.message).join(" / "));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const acc = data.data?.viewer?.accounts?.[0];
  if (!acc) throw new Error("アカウントが見つかりません．CF_ACCOUNT_ID とトークンの権限を確かめてください");
  return acc;
}

// ===== お問い合わせ =====

const LIMITS = { name: 100, email: 200, subject: 100, message: 5000 };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// 1行の欄には制御文字（改行を含む）を，本文には改行・タブ以外の制御文字を入れさせない
const CONTROL_LINE = /[\u0000-\u001f\u007f]/;
const CONTROL_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const TURNSTILE_ACTION = "contact";
const TURNSTILE_TOKEN_MAX = 2048;
// 新しいものが先に並ぶよう，キーは「大きな数 − 時刻」で始める（KV はキーの順に並ぶ）
const messageKey = (now) => `msg:${String(9999999999999 - now).padStart(13, "0")}:${crypto.randomUUID()}`;
const isMessageKey = (k) => /^msg:\d{13}:[0-9a-f-]{36}$/.test(k);
const summary = (m) => ({ at: m.at, name: m.name.slice(0, 40), subject: m.subject.slice(0, 60), read: !!m.read });

// キーの数字から受け付けた時刻を戻す（at がない古いものに使う）
const keyTime = (key) => 9999999999999 - Number(String(key).slice(4, 17));

// 受付後に初めて迎える日本時間の朝9時（UTC 0時）を0日目とする
const reminderDays = (id, now) => Math.floor(now / DAY) - Math.floor(keyTime(id) / DAY) - 1;

// サイトのフォームから受け取る．結果は理由ごとに Workers Logs に1行残す（下の contactLog）
async function contact(request, env, ctx) {
  const note = {};
  let res;
  try {
    res = await receiveContact(request, env, note, ctx);
  } catch {
    note.result = "error";
    res = contactUnavailable(request, env);
  }
  if (request.method === "POST") await contactLog(res, note);
  return res;
}

// お問い合わせ1件の結果を，Workers Logs に JSON で1行残す．
// 名前・メールアドレス・本文・トークン・IP アドレスは残さない．残すのは結果の理由と，件数などの数字だけ
//   result … accepted（受け付けた）／ invalid（入力の誤り）／ captcha（ロボット対策で不合格）／ token_reused（同じトークンの2回目）
//            rate_try・rate_send（送信元ごとの頻度制限）／ daily_limit（1日の上限）／ honeypot・too_fast（ロボットらしいので捨てた）
//            captcha_unavailable（Siteverify に確かめられない）／ limit_unavailable・quota_unavailable（制限の仕組みが動かない）
//            save_failed（KV に保存できない．無料枠を使い切ったときなど）／ origin・bad_request・too_long・not_configured・error
async function contactLog(res, note) {
  let result = note.result;
  if (!result) {
    try {
      result = (await res.clone().json()).error || "unknown";
    } catch {
      result = "unknown";
    }
  }
  const line = { event: "contact", result, status: res.status };
  if (note.fields) line.fields = note.fields;
  if (Number.isInteger(note.used)) line.used = note.used;
  if (Number.isInteger(note.limit)) line.limit = note.limit;
  console.log(JSON.stringify(line));
}

async function receiveContact(request, env, note, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  if (request.method !== "POST") return json(request, env, { error: "method" }, 405);
  if (!corsHeaders(request, env)["access-control-allow-origin"]) return json(request, env, { error: "origin", message: "このページからは送れません" }, 403);
  if (!env.MESSAGES || !env.TURNSTILE_SECRET_KEY || !env.CONTACT_TRY || !env.CONTACT_SEND || !env.CONTACT_QUOTA) {
    return json(request, env, { error: "not_configured", message: "お問い合わせの受け付けの準備がまだです" }, 501);
  }

  // 同じ送信元からの試みは 1分に5回まで．Siteverify や KV を使う前に止める
  const ip = request.headers.get("cf-connecting-ip") || "";
  const tried = await underLimit(env.CONTACT_TRY, ip);
  if (tried === null) return (note.result = "limit_unavailable"), contactUnavailable(request, env);
  if (!tried) return (note.result = "rate_try"), contactTooMany(request, env);

  const text = await request.text();
  if (text.length > 20000) return json(request, env, { error: "too_long", message: "内容が長すぎます" }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json(request, env, { error: "bad_request", message: "送れませんでした" }, 400);
  // ロボット対策：人には見えない欄に何か入っている，または開いてすぐ送られたものは，受け取ったふりをして捨てる
  if (body.website || !(Number(body.elapsed) >= 3000)) {
    note.result = body.website ? "honeypot" : "too_fast";
    return json(request, env, { ok: true });
  }

  const m = {};
  const bad = [];
  for (const k of Object.keys(LIMITS)) {
    m[k] = typeof body[k] === "string" ? body[k].trim() : "";
    const control = k === "message" ? CONTROL_TEXT : CONTROL_LINE;
    if (!m[k] || m[k].length > LIMITS[k] || control.test(m[k])) bad.push(k);
  }
  if (!EMAIL.test(m.email)) bad.push("email");
  if (bad.length) {
    note.fields = [...new Set(bad)];
    return json(request, env, { error: "invalid", fields: note.fields, message: "入力に足りないところがあります" }, 400);
  }

  // ロボット対策：Turnstile の合格の印（トークン）を Cloudflare に確かめる．通らないものは保存しない
  const token = typeof body.token === "string" ? body.token : "";
  const verdict = token && token.length <= TURNSTILE_TOKEN_MAX ? await verifyTurnstile(token, ip, env) : "failed";
  if (verdict === "unavailable") return json(request, env, { error: "captcha_unavailable", message: "ロボットではないことを確かめられませんでした" }, 502);
  if (verdict !== "ok") return json(request, env, { error: "captcha", message: "ロボットではないことの確認ができませんでした．もう一度確認してから送ってください" }, 403);

  // 同じ送信元から，ロボット対策に通った送信は 1分に1回まで
  const sent = await underLimit(env.CONTACT_SEND, ip);
  if (sent === null) return (note.result = "limit_unavailable"), contactUnavailable(request, env);
  if (!sent) return (note.result = "rate_send"), contactTooMany(request, env);

  // サイト全体の 1日の受付枠を1件分とる．同じトークンを2回使ったものもここで断る．
  // 枠をとった後に保存に失敗しても，枠は戻さない（やり直しで書き込みが増えすぎないように）
  const quota = await reserveQuota(env, await sha256(token));
  if (!quota) return (note.result = "quota_unavailable"), contactUnavailable(request, env);
  note.used = quota.used;
  note.limit = dailyLimit(env);
  if (quota.reason === "reused") return (note.result = "token_reused"), json(request, env, { error: "captcha", message: "ロボットではないことの確認ができませんでした．もう一度確認してから送ってください" }, 403);
  if (!quota.ok) {
    const retryAfter = Math.max(1, Math.ceil((quota.resetAt - Date.now()) / 1000));
    return withRetry(json(request, env, { error: "daily_limit", retryAfter, resetAt: new Date(quota.resetAt).toISOString(), message: "今日の受け付けは終わりました．日本時間の9時に再開します" }, 429), retryAfter);
  }

  const now = Date.now();
  const page = typeof body.page === "string" ? body.page.slice(0, 200) : "";
  const record = { ...m, at: new Date(now).toISOString(), lang: body.lang === "en" ? "en" : "ja", page, read: false };
  try {
    const key = messageKey(now);
    await inboxStore(env, "receive", { id: key, record });
    const sending = inboxStore(env, "new", { id: key }).catch(() => notificationFailure("new"));
    if (ctx) ctx.waitUntil(sending);
    else await sending;
  } catch {
    // KV の無料枠（書き込み1日1000回）を使い切ったときなど．サイトにはメールでの問い合わせを案内する
    return (note.result = "save_failed"), contactUnavailable(request, env);
  }
  note.result = "accepted";
  return json(request, env, { ok: true });
}

// 頻度制限（Rate Limiting）を1回分使う．true … まだ使える，false … 使いすぎ，null … 確かめられない（保存しない）
// 制限は Cloudflare の拠点ごとに数えるおおよそのもの．同じ IP を使う人（大学のネットワークなど）は枠を分け合う
// https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
async function underLimit(limiter, ip) {
  try {
    const { success } = await limiter.limit({ key: ip || "unknown" });
    return typeof success === "boolean" ? success : null;
  } catch {
    return null;
  }
}

const RETRY_SECONDS = 60;
const withRetry = (res, seconds) => {
  res.headers.set("retry-after", String(seconds));
  return res;
};
const contactTooMany = (request, env) =>
  withRetry(json(request, env, { error: "too_many", retryAfter: RETRY_SECONDS, message: "続けて送られました．1分ほどたってから送ってください" }, 429), RETRY_SECONDS);
const contactUnavailable = (request, env) => json(request, env, { error: "unavailable", message: "いまは受け付けられません．メールで問い合わせてください" }, 503);

const DAILY_LIMIT_DEFAULT = 100;
const dailyLimit = (env) => {
  const n = Number(env.CONTACT_DAILY_LIMIT);
  return Number.isInteger(n) && n >= 1 && n <= 10000 ? n : DAILY_LIMIT_DEFAULT;
};

// サイト全体の受付枠を ContactQuota（1つだけ）に頼む．{ ok, reason, resetAt } か，頼めなかったときは null
async function reserveQuota(env, tokenHash) {
  try {
    const stub = env.CONTACT_QUOTA.get(env.CONTACT_QUOTA.idFromName("site"));
    const res = await stub.fetch("https://contact-quota/reserve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ limit: dailyLimit(env), token: tokenHash }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data.ok === "boolean" ? data : null;
  } catch {
    return null;
  }
}

// サイト全体の 1日の受付件数を数える Durable Object（SQLite に記録するので，Worker が入れ替わっても消えない）
// 1つの Durable Object は1件ずつ順に処理し，枠の確認と確保を1つのトランザクションで行うので，同時に送られても上限を超えない
// 日付は Cloudflare の無料枠と同じく UTC で切り替える（日本時間の9時）
const QUOTA_TOKEN_TTL = 10 * 60 * 1000; // Turnstile のトークンは5分で切れるので，それより長く覚えておく
export class ContactQuota {
  constructor(ctx) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, used INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL)");
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/reserve") return new Response("not found", { status: 404 });
    let body;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const limit = body?.limit;
    const token = body?.token;
    if (!Number.isInteger(limit) || limit < 1 || typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) {
      return new Response("bad request", { status: 400 });
    }
    return Response.json(this.reserve(limit, token, Date.now()));
  }

  reserve(limit, token, now) {
    const day = new Date(now).toISOString().slice(0, 10);
    const resetAt = Date.parse(`${day}T00:00:00Z`) + 24 * 60 * 60 * 1000;
    return this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM tokens WHERE expires <= ?", now);
      if (this.sql.exec("SELECT hash FROM tokens WHERE hash = ?", token).toArray().length) return { ok: false, reason: "reused", resetAt };
      const used = this.sql.exec("SELECT used FROM days WHERE day = ?", day).toArray()[0]?.used ?? 0;
      if (used >= limit) return { ok: false, reason: "full", used, resetAt };
      this.sql.exec("INSERT INTO days (day, used) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET used = used + 1", day);
      this.sql.exec("INSERT INTO tokens (hash, expires) VALUES (?, ?)", token, now + QUOTA_TOKEN_TTL);
      return { ok: true, used: used + 1, resetAt };
    });
  }
}

// Turnstile のトークンを Siteverify API で確かめる
//   "ok"          … 合格．許可したホスト名のページで，お問い合わせ用（action が contact）に作られたもの
//   "failed"      … 不合格（偽物・期限切れ・使用済み・ほかのページや用途のもの）．確認をやり直してもらう
//   "unavailable" … Cloudflare とうまく話せない，または Secret key が違う．メールで問い合わせてもらう
// https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
const turnstileHostnames = (env) =>
  String(env.TURNSTILE_HOSTNAMES || "pyonp4.github.io")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

async function verifyTurnstile(token, ip, env) {
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET_KEY);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  let data;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return "unavailable";
    data = await res.json();
  } catch {
    return "unavailable";
  }
  if (!data || typeof data !== "object") return "unavailable";
  if (data.success !== true) {
    const codes = Array.isArray(data["error-codes"]) ? data["error-codes"] : [];
    return codes.some((c) => ["missing-input-secret", "invalid-input-secret", "internal-error"].includes(c)) ? "unavailable" : "failed";
  }
  // 公式のテスト用キーの結果は，ホスト名が example.com で action もない．手元で試すときだけ通す
  if (data.metadata?.result_with_testing_key) return env.TURNSTILE_ALLOW_TEST_KEYS === "1" ? "ok" : "failed";
  if (!turnstileHostnames(env).includes(String(data.hostname || "").toLowerCase())) return "failed";
  if (data.action !== TURNSTILE_ACTION) return "failed";
  return "ok";
}

// 編集画面から読む・既読にする・消す．管理者と「お問い合わせ担当」の人だけ（authorize の inbox）
// 返すのは画面に出すものだけにする（一覧は名前・件名・日時・既読，中身はそれにメールアドレス・本文・言葉）
const messageDetail = (id, r) => ({ id, at: r.at, name: r.name, email: r.email, subject: r.subject, message: r.message, lang: r.lang === "en" ? "en" : "ja", read: !!r.read });
const notFound = (request, env) => json(request, env, { error: "not_found", message: "見つかりません（削除された可能性があります）" }, 404);

async function messages(request, url, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  const who = await authorize(request, env, { inbox: true });
  if (who instanceof Response) return who;
  if (!env.MESSAGES) return json(request, env, { error: "not_configured", message: "お問い合わせの保管庫（MESSAGES）がまだつながっていません" }, 501);

  const id = decodeURIComponent(url.pathname.slice("/messages/".length));
  const admin = who.user.role === "admin";
  if (url.pathname === "/messages") {
    if (request.method !== "GET") return json(request, env, { error: "method" }, 405);
    const items = [];
    let cursor;
    do {
      const page = await env.MESSAGES.list({ prefix: "msg:", cursor });
      for (const k of page.keys) {
        if (!isMessageKey(k.name)) continue;
        const m = k.metadata || {};
        items.push({ id: k.name, at: m.at || new Date(keyTime(k.name)).toISOString(), name: String(m.name || ""), subject: String(m.subject || ""), read: !!m.read });
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor && items.length < 2000);
    const states = await inboxStore(env, "states", { ids: items.map((m) => m.id) });
    const users = (await listUsers(env)).filter(canReadInbox);
    for (const m of items) Object.assign(m, workflow(states[m.id], users));
    return json(request, env, { items, unread: items.filter((i) => !i.read).length, ...assigneeOptions(admin, users) });
  }
  if (!isMessageKey(id)) return notFound(request, env);
  if (request.method === "DELETE") {
    await inboxStore(env, "delete", { id });
    return json(request, env, { ok: true });
  }
  if (request.method !== "GET" && request.method !== "PATCH") return json(request, env, { error: "method" }, 405);
  if (request.method === "PATCH") {
    const body = await readBody(request);
    const invalid = () => json(request, env, { error: "invalid", message: "変更内容を確かめてください" }, 400);
    if (!body || !Object.keys(body).length || Object.keys(body).some((key) => !["read", "status", "assignee"].includes(key))) return invalid();
    if ("read" in body && typeof body.read !== "boolean") return invalid();
    if ("status" in body && !["open", "working", "done"].includes(body.status)) return invalid();
    if ("assignee" in body) {
      if (!admin) return json(request, env, { error: "forbidden", message: "担当者を変更できるのは管理者だけです" }, 403);
      if (body.assignee !== null) {
        const user = typeof body.assignee === "string" && await getUser(env, body.assignee);
        if (!canReadInbox(user)) return invalid();
        body.generation = user.generation || user.created;
      }
    }
    const result = await inboxStore(env, "change", { id, body });
    if (!result) return notFound(request, env);
    return json(request, env, { id, ...result });
  }
  const raw = await env.MESSAGES.get(id);
  if (!raw) return notFound(request, env);
  const states = await inboxStore(env, "states", { ids: [id] });
  const users = (await listUsers(env)).filter(canReadInbox);
  return json(request, env, { ...messageDetail(id, JSON.parse(raw)), ...workflow(states[id], users), ...assigneeOptions(admin, users) });
}

function assigneeOptions(admin, users) {
  return admin ? { assignees: users.map(({ id, name }) => ({ id, name })) } : {};
}

function workflow(state, users) {
  const user = users.find((u) => u.id === state?.assignee && (u.generation || u.created) === state.generation);
  return { status: state?.status || "open", assignee: user?.id || null, assigneeName: user?.name || null };
}

async function inboxStore(env, action, data = {}) {
  const stub = env.INBOX.get(env.INBOX.idFromName("site"));
  const res = await stub.fetch("https://inbox/" + action, { method: "POST", body: JSON.stringify(data) });
  if (!res.ok) throw new Error("inbox unavailable");
  return res.json();
}

async function notifications(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  const who = await authorize(request, env, { admin: true });
  if (who instanceof Response) return who;
  const method = request.method;
  if (!["GET", "POST", "DELETE"].includes(method)) return json(request, env, { error: "method" }, 405);
  const email = method === "GET" ? "" : (await readBody(request))?.email;
  if (method !== "GET" && (typeof email !== "string" || email.length > LIMITS.email || !EMAIL.test(email) || CONTROL_LINE.test(email))) {
    return json(request, env, { error: "invalid", message: "メールアドレスを確かめてください" }, 400);
  }
  try {
    const items = await inboxStore(env, "recipients", { method, email });
    return json(request, env, { items });
  } catch {
    return json(request, env, { error: "unavailable", message: "通知先を確認できませんでした．Cloudflare の設定を確かめてください" }, 503);
  }
}

// Cloudflare の確認済み宛先を毎回照合する．確認メールは Cloudflare が送る
async function destinations(env, email) {
  if (!env.CF_ACCOUNT_ID || !env.CF_EMAIL_TOKEN) throw new Error("email not configured");
  const url = new URL("https://api.cloudflare.com/client/v4/accounts/" + env.CF_ACCOUNT_ID + "/email/routing/addresses");
  const headers = { authorization: "Bearer " + env.CF_EMAIL_TOKEN, "content-type": "application/json" };
  const addresses = new Map();
  for (let page = 1; ; page++) {
    url.searchParams.set("page", page);
    const res = await fetch(url, { headers });
    const data = await res.json();
    if (!res.ok || !data.success || !Array.isArray(data.result)) throw new Error("addresses unavailable");
    for (const item of data.result) addresses.set(item.email, typeof item.verified === "string" && !!item.verified);
    if (page >= (data.result_info?.total_pages || 1)) break;
  }
  if (email && !addresses.has(email)) {
    const res = await fetch(url.origin + url.pathname, { method: "POST", headers, body: JSON.stringify({ email }) });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error("address unavailable");
    addresses.set(email, false);
  }
  return addresses;
}

const notificationFailure = (stage) => console.log(JSON.stringify({ event: "inbox_notification", result: "failed", stage }));

// 1つの Durable Object で担当・通知先・送信待ちを管理する．メールの送信と設定変更を順番に処理する
export class Inbox {
  constructor(ctx, env) {
    this.env = env;
    this.sql = ctx.storage.sql;
    this.storage = ctx.storage;
    this.queue = Promise.resolve();
    this.sql.exec("CREATE TABLE IF NOT EXISTS workflow (id TEXT PRIMARY KEY, status TEXT DEFAULT 'open', assignee TEXT, generation TEXT, stage INTEGER DEFAULT 0)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS recipients (email TEXT PRIMARY KEY)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS pending (id TEXT, email TEXT, stage INTEGER, PRIMARY KEY (id, email, stage))");
  }

  async fetch(request) {
    const action = new URL(request.url).pathname.slice(1);
    const data = await request.json();
    const task = this.queue.then(() => this.process(action, data));
    this.queue = task.catch(() => {});
    return Response.json(await task);
  }

  async process(action, { id, ids, record, body, email, method }) {
    if (action === "states") {
      const states = {};
      const rows = this.sql.exec(
        "SELECT id, status, assignee, generation FROM workflow WHERE id IN (SELECT value FROM json_each(?))",
        JSON.stringify(ids)
      );
      for (const row of rows.toArray()) states[row.id] = row;
      return states;
    }
    if (action === "receive") {
      await this.env.MESSAGES.put(id, JSON.stringify(record), { metadata: summary(record) });
      this.storage.transactionSync(() => {
        this.sql.exec("INSERT INTO workflow (id) VALUES (?)", id);
        this.enqueue(id, 0);
      });
    }
    if (action === "delete") {
      await this.env.MESSAGES.delete(id);
      this.sql.exec("DELETE FROM pending WHERE id = ?", id);
      this.sql.exec("DELETE FROM workflow WHERE id = ?", id);
    }
    if (action === "change") return this.change(id, body);
    if (action === "recipients") return this.recipients(method, email);
    if (action === "schedule") await this.schedule();
    if (action === "new" || action === "schedule") await this.deliver(id);
    return { ok: true };
  }

  async change(id, body) {
    const raw = await this.env.MESSAGES.get(id);
    if (!raw) return null;
    const record = JSON.parse(raw);
    if ("read" in body && body.read !== !!record.read) {
      record.read = body.read;
      await this.env.MESSAGES.put(id, JSON.stringify(record), { metadata: summary(record) });
    }
    if ("status" in body || "assignee" in body) {
      this.storage.transactionSync(() => {
        const stage = reminderDays(id, Date.now()) > 7 ? 7 : 0;
        this.sql.exec("INSERT OR IGNORE INTO workflow (id, stage) VALUES (?, ?)", id, stage);
        if ("status" in body) this.sql.exec("UPDATE workflow SET status = ? WHERE id = ?", body.status, id);
        if ("assignee" in body) this.sql.exec("UPDATE workflow SET assignee = ?, generation = ? WHERE id = ?", body.assignee, body.generation || null, id);
        if (body.assignee || (body.status && body.status !== "open")) this.sql.exec("DELETE FROM pending WHERE id = ? AND stage > 0", id);
      });
    }
    const { generation, ...result } = body;
    return result;
  }

  async recipients(method, email) {
    if (method === "DELETE") {
      this.sql.exec("DELETE FROM recipients WHERE email = ?", email);
      this.sql.exec("DELETE FROM pending WHERE email = ?", email);
    }
    const recipients = this.sql.exec("SELECT email FROM recipients ORDER BY email").toArray();
    if (!recipients.length && method !== "POST") return [];
    const addresses = await destinations(this.env, method === "POST" ? email : null);
    if (method === "POST" && !recipients.some((r) => r.email === email)) {
      this.sql.exec("INSERT INTO recipients VALUES (?)", email);
      recipients.push({ email });
    }
    return recipients.map(({ email }) => ({ email, verified: addresses.get(email) === true }));
  }

  enqueue(id, stage) {
    this.sql.exec("INSERT INTO pending SELECT ?, email, ? FROM recipients", id, stage);
  }

  async schedule() {
    const now = Date.now();
    // 導入前に届いたものも，まだ通知時期を迎えていない分は対象にする
    const recent = await this.env.MESSAGES.list({ prefix: "msg:" });
    const ids = recent.keys.map((k) => k.name).filter((id) => isMessageKey(id) && reminderDays(id, now) <= 7);
    this.sql.exec("INSERT OR IGNORE INTO workflow (id) SELECT value FROM json_each(?)", JSON.stringify(ids));
    const rows = this.sql.exec("SELECT * FROM workflow WHERE status = 'open' AND stage < 7").toArray();
    const users = rows.some((row) => row.assignee) ? (await listUsers(this.env)).filter(canReadInbox) : [];
    this.storage.transactionSync(() => {
      for (const row of rows) {
        const days = reminderDays(row.id, now);
        const stage = days >= 7 ? 7 : days >= 3 ? 3 : 0;
        if (stage <= row.stage) continue;
        if (!workflow(row, users).assignee) this.enqueue(row.id, stage);
        this.sql.exec("UPDATE workflow SET stage = ? WHERE id = ?", stage, row.id);
      }
    });
  }

  async deliver(id) {
    const pending = id
      ? this.sql.exec("SELECT * FROM pending WHERE id = ? AND stage = 0", id).toArray()
      : this.sql.exec("SELECT * FROM pending").toArray();
    if (!pending.length) return;
    let addresses;
    try {
      addresses = await destinations(this.env);
    } catch {
      notificationFailure("verification");
      return;
    }
    for (const email of new Set(pending.map((p) => p.email))) {
      const items = pending.filter((p) => p.email === email);
      if (!addresses.get(email)) {
        this.sql.exec("DELETE FROM pending WHERE email = ?", email);
        continue;
      }
      for (const stage of [0, 3, 7]) {
        const batch = items.filter((p) => p.stage === stage);
        if (!batch.length) continue;
        const subject = stage ? "未対応のお問い合わせ（受付から" + stage + "日）" : "新着のお問い合わせ";
        const link = allowedReturns(this.env)[0];
        const text = subject + "が" + batch.length + "件あります．\n" + link + "#/inbox";
        try {
          if (!this.env.EMAIL_FROM || !link) throw new Error("email not configured");
          await this.env.EMAIL.send({ from: this.env.EMAIL_FROM, to: email, subject, text });
        } catch {
          notificationFailure(stage);
          continue;
        }
        this.storage.transactionSync(() => {
          for (const p of batch) this.sql.exec("DELETE FROM pending WHERE id = ? AND email = ? AND stage = ?", p.id, email, stage);
        });
      }
    }
  }
}

// ===== ID とパスワードのログイン =====
//
// Cloudflare の KV（保管庫）をもう1つ作り，この Worker に次の名前でつなぐ（Bindings）
//   ACCOUNTS        … アカウント・ログイン中の合言葉（セッション）・GitHub ログインの引換券・操作の記録を入れておく KV
// Settings → Variables and Secrets に次を入れる
//   GITHUB_TOKEN          … （GitHub App に切り替える前だけ）研究室用の GitHub の鍵（Fine-grained personal access token．種類は Secret）
//                            GITHUB_APP_PRIVATE_KEY が入っているときは使わない
//   GITHUB_TOKEN_EXPIRES  … （なくてもよい）その鍵の期限（例：2027-12-24）．PAT を使っている間だけ，近づくとダッシュボードに出る
//   SETUP_CODE            … 最初の管理者を作るときだけ使う合言葉（種類は Secret にする．作ったら消してよい）
//   PBKDF2_ITER           … （なくてもよい）パスワードを混ぜる回数．入れないときは 100000
//
//   /auth/login      … ID とパスワードを確かめ，合言葉（sl_…）を返す
//   /auth/github     … GitHub でログインした人の引換券を，合言葉（sg_…）に替える
//   /auth/logout     … 合言葉を消す（sl_…・sg_… のどちらも）
//   /auth/me         … ログインしている人と，研究室の GitHub の鍵の種類（GitHub App か PAT か）
//   /auth/password   … 自分のパスワードを変える
//   /auth/setup      … 最初の管理者を作る（管理者が1人もいないときだけ）
//   /accounts        … アカウントの一覧・追加・変更・削除（管理者だけ）
//   /log             … 操作の記録（管理者だけ）
//   /gh/repos/…      … GitHub への読み書きを，研究室の GitHub の鍵（GitHub App か PAT）で代わりに行う（決めた操作だけ．
//                       ID とパスワードの人も，GitHub でログインした人も同じ）

const HOUR = 60 * 60 * 1000;
const SESSION_IDLE = 8 * HOUR; // 何もしないまま8時間で切れる
const SESSION_MAX = 24 * HOUR; // ログインから最長24時間
const LOCK_AFTER = 5; // 同じ ID で続けて5回間違えたら
const LOCK_SECONDS = 15 * 60; // 15分ロック
const IP_LIMIT = 20; // 同じところ（IP）からは15分に20回まで
const ID_RULE = /^[a-z0-9_-]{3,32}$/;
const ROLES = { admin: "管理者", editor: "編集者" };
// お問い合わせを読めるのは，管理者と「お問い合わせ担当」（inbox）を付けた人だけ
const canReadInbox = (u) => !!u && !u.mustChange && (u.role === "admin" || u.inbox === true);
const COMMON_PASSWORDS = new Set([
  "password", "password1", "password12", "password123", "password1234", "passw0rd", "123456789012", "1234567890ab",
  "qwertyuiop", "qwertyuiop12", "qwerty123456", "iloveyou1234", "abcdefghijkl", "abc123456789", "aaaaaaaaaaaa",
  "letmein12345", "welcome12345", "administrator", "admin1234567", "shigeilab", "shigei-lab", "shigeilab123",
]);

const enc = new TextEncoder();
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const bearer = (request) => (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
const originOk = (request, env) => !!corsHeaders(request, env)["access-control-allow-origin"];
const preflight = (request, env) => new Response(null, { status: 204, headers: corsHeaders(request, env) });

// 時間の差で中身を推測されないよう，最後まで比べる
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ===== パスワード =====
const iterations = (env) => Math.min(100000, Math.max(10000, parseInt(env.PBKDF2_ITER || "100000", 10) || 100000));
async function hashPassword(password, salt, iter) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: iter }, key, 256);
  return hex(new Uint8Array(bits));
}
async function makeHash(password, env) {
  const salt = hex(randomBytes(16));
  const iter = iterations(env);
  return { salt, iter, hash: await hashPassword(password, salt, iter) };
}
const checkPassword = async (user, password) => sameText(await hashPassword(password, user.salt, user.iter), user.hash);

function passwordProblem(password, id) {
  if (typeof password !== "string" || password.length < 12) return "パスワードは12文字以上にしてください";
  if (password.length > 64) return "パスワードは64文字以下にしてください";
  const lower = password.toLowerCase();
  if (lower === id || lower.includes(id)) return "ログインIDを含むパスワードは使えません";
  if (/^(.)\1+$/.test(password) || COMMON_PASSWORDS.has(lower)) return "よく使われるパスワードは使えません．ほかのものにしてください";
  return "";
}

// 仮のパスワード（まぎらわしい 0 O 1 l I を除いた16文字）
function tempPassword() {
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  while (out.length < 16) {
    for (const b of randomBytes(32)) {
      if (b < 256 - (256 % chars.length) && out.length < 16) out += chars[b % chars.length];
    }
  }
  return out;
}

// ===== アカウント =====
const getUser = async (env, id) => {
  const raw = ID_RULE.test(id) ? await env.ACCOUNTS.get(`user:${id}`) : null;
  return raw ? JSON.parse(raw) : null;
};
const putUser = (env, u) =>
  env.ACCOUNTS.put(`user:${u.id}`, JSON.stringify(u), {
    metadata: { generation: u.generation, name: u.name, role: u.role, inbox: !!u.inbox, created: u.created, lastLogin: u.lastLogin || null, mustChange: !!u.mustChange },
  });
const loginRecordKey = (u) => `last-login:${u.id}:${u.generation || u.created}`;
const publicUser = (u) => ({ id: u.id, name: u.name, role: u.role, inbox: !!u.inbox, mustChange: !!u.mustChange });
async function listUsers(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.ACCOUNTS.list({ prefix: "user:", cursor });
    for (const k of page.keys) out.push({ id: k.name.slice(5), ...(k.metadata || {}) });
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return out;
}
const adminCount = async (env) => (await listUsers(env)).filter((u) => u.role === "admin").length;
const nameProblem = (name) => (!name || name.length > 40 ? "表示名は1〜40文字で入れてください" : "");

// ===== セッション（ログイン中の合言葉） =====
// ID とパスワードのとき：sl_<ID>.<乱数>，KV の鍵は sess:<ID>:<ハッシュ>
// GitHub のとき       ：sg_<GitHub のユーザー名（小文字）>.<乱数>，KV の鍵は gsess:<ユーザー名>:<ハッシュ>
// KV には合言葉そのものではなく，そのハッシュを鍵として置く．どちらも何もしないまま8時間，ログインから最長24時間で切れる
const GH_LOGIN = /^[a-z0-9](?:[a-z0-9-]{0,38})$/;
const SESSION_TOKEN = /^(sl|sg)_([a-z0-9_-]{1,39})\.[A-Za-z0-9_-]{43}$/;
const sessionKey = async (id, token) => `sess:${id}:${await sha256(token)}`;
const githubSessionKey = async (login, token) => `gsess:${login}:${await sha256(token)}`;
// 操作の記録に残す名前（GitHub でログインした人は，ID とパスワードの人と見分けられるようにする）
const githubLogName = (login) => `github:${String(login).toLowerCase()}`;
const logName = (s) => (s.via === "github" ? githubLogName(s.user.id) : s.user.id);

async function newSession(env, user) {
  const id = user.id;
  const token = `sl_${id}.${b64url(randomBytes(32))}`;
  const now = Date.now();
  await env.ACCOUNTS.put(await sessionKey(id, token), JSON.stringify({ created: now, seen: now, generation: user.generation, credential: user.salt }), { expirationTtl: SESSION_IDLE / 1000 });
  return token;
}
// GitHub でログインした人のセッション．GitHub の合言葉は持たず，名前と番号だけを覚える
async function newGithubSession(env, gh) {
  const login = gh.login.toLowerCase();
  const token = `sg_${login}.${b64url(randomBytes(32))}`;
  const now = Date.now();
  const record = { created: now, seen: now, login: gh.login, id: gh.id, name: String(gh.name || "").slice(0, 40) };
  await env.ACCOUNTS.put(await githubSessionKey(login, token), JSON.stringify(record), { expirationTtl: SESSION_IDLE / 1000 });
  return token;
}
// GitHub でログインした人は，いつも「編集者」（お問い合わせ・アカウント・操作の記録は使えない）
const githubUser = (s) => ({ id: s.login.toLowerCase(), name: s.name || s.login, role: "editor", inbox: false, mustChange: false, githubLogin: s.login, githubId: s.id });
const publicGithubUser = (u) => ({ id: u.id, name: u.name, role: "editor", inbox: false, mustChange: false, github: u.githubLogin });

async function readSession(request, env) {
  const token = bearer(request);
  const m = token.match(SESSION_TOKEN);
  if (!m) return null;
  const via = m[1] === "sg" ? "github" : "password";
  if (via === "password" ? !ID_RULE.test(m[2]) : !GH_LOGIN.test(m[2])) return null;
  const key = via === "github" ? await githubSessionKey(m[2], token) : await sessionKey(m[2], token);
  const raw = await env.ACCOUNTS.get(key);
  if (!raw) return null;
  const s = JSON.parse(raw);
  const now = Date.now();
  const user = via === "github" ? (typeof s.login === "string" && Number.isInteger(s.id) ? githubUser(s) : null) : await getUser(env, m[2]);
  const stale = via === "password" && user && (s.generation !== user.generation || (s.credential && s.credential !== user.salt));
  if (!user || stale || now - s.created > SESSION_MAX || now - s.seen > SESSION_IDLE) {
    await env.ACCOUNTS.delete(key);
    return null;
  }
  // 使うたびに期限を延ばす（書き込みを減らすため，5分に1回だけ）
  if (now - s.seen > 5 * 60 * 1000) {
    s.seen = now;
    const ttl = Math.max(60, Math.floor(Math.min(SESSION_IDLE, SESSION_MAX - (now - s.created)) / 1000));
    await env.ACCOUNTS.put(key, JSON.stringify(s), { expirationTtl: ttl });
  }
  return { user, key, via };
}
async function deleteSessions(env, id) {
  let cursor;
  do {
    const page = await env.ACCOUNTS.list({ prefix: `sess:${id}:`, cursor });
    await Promise.all(page.keys.map((k) => env.ACCOUNTS.delete(k.name)));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
}

// 編集画面からのお願いが，ログインしている人のものか確かめる
//   admin: 管理者だけ  password: ID とパスワードでログインした人だけ  allowMustChange: 仮のパスワードのままでもよい
//   inbox: お問い合わせを読める人だけ（管理者と「お問い合わせ担当」．ID とパスワードでログインした人に限る）
// 受け付けるのは，この Worker の合言葉（sl_…・sg_…）だけ．GitHub の合言葉そのものは受け付けない
const INBOX_ONLY = "お問い合わせは，管理者と「お問い合わせ担当」の人だけが読めます";
async function authorize(request, env, { admin = false, password = false, allowMustChange = false, inbox = false } = {}) {
  const token = bearer(request);
  if (!token) return json(request, env, { error: "login", message: "ログインしてください" }, 401);
  if (!SESSION_TOKEN.test(token)) return json(request, env, { error: "login", message: "ログインしてください（この合言葉は使えません）" }, 401);
  if (!env.ACCOUNTS) return json(request, env, { error: "not_configured", message: "ログインの準備（ACCOUNTS）がまだです" }, 501);
  const s = await readSession(request, env);
  if (!s) return json(request, env, { error: "login", message: "ログインの期限が切れました．もう一度ログインしてください" }, 401);
  if (s.via === "github") {
    if (inbox) return json(request, env, { error: "forbidden", message: `${INBOX_ONLY}．ログインIDとパスワードでログインしてください` }, 403);
    if (admin || password) return json(request, env, { error: "forbidden", message: "ログインIDとパスワードでログインした人だけが使えます" }, 403);
    return s;
  }
  if (s.user.mustChange && !allowMustChange) return json(request, env, { error: "must_change", message: "先にパスワードを変えてください" }, 403);
  if (admin && s.user.role !== "admin") return json(request, env, { error: "forbidden", message: "管理者だけが使えます" }, 403);
  if (inbox && !canReadInbox(s.user)) return json(request, env, { error: "forbidden", message: INBOX_ONLY }, 403);
  return s;
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > 20000) return null;
  try {
    const data = JSON.parse(text);
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

// 全拠点で1つの DO を使う．照合中の要求は attempts に置き，解除・削除時に無効にする．
// ID は最後の失敗から15分，IP は失敗ごとに15分．初期設定は IP だけを数える．
const LOCK_MS = LOCK_SECONDS * 1000;
const CLEANUP_INTERVAL = 5 * 60 * 1000;
const cleanupTime = (expires) => Math.ceil(expires / CLEANUP_INTERVAL) * CLEANUP_INTERVAL;

export class LoginLimiter {
  constructor(ctx) {
    this.storage = ctx.storage;
    this.sql = this.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS failures (id TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS ip_failures (ip TEXT NOT NULL, expires INTEGER NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS ip_window ON ip_failures(ip, expires)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS attempts (attempt TEXT PRIMARY KEY, id TEXT, ip TEXT NOT NULL, expires INTEGER NOT NULL)");
    for (const table of ["attempts", "failures", "ip_failures"]) {
      this.sql.exec(`CREATE INDEX IF NOT EXISTS ${table}_expires ON ${table}(expires)`);
    }
  }

  async fetch(request) {
    const { action, id, ip, attempt, success } = await request.json();
    if (action === "list") {
      const rows = this.sql.exec("SELECT id FROM failures WHERE count >= ? AND expires > ?", LOCK_AFTER, Date.now()).toArray();
      return Response.json({ locked: rows.map((row) => row.id) });
    }
    if (action === "clear") {
      this.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM failures WHERE id = ?", id);
        this.sql.exec("DELETE FROM attempts WHERE id = ?", id);
      });
      return Response.json({ ok: true });
    }
    // 通信が途切れた照合も，次のアクセスがなくても片付ける．
    const alarm = await this.storage.getAlarm();
    const result = this.storage.transactionSync(() => {
      const time = Date.now();
      if (action === "begin") {
        const blocked = this.blocked(id, ip, time);
        if (blocked) return blocked;
        const key = crypto.randomUUID();
        this.sql.exec("INSERT INTO attempts VALUES (?, ?, ?, ?)", key, id, ip, time + LOCK_MS);
        return { attempt: key };
      }
      if (action !== "finish" || typeof success !== "boolean") throw new Error("invalid action");
      const pending = this.sql.exec("SELECT id, ip FROM attempts WHERE attempt = ? AND expires > ?", attempt, time).toArray()[0];
      if (!pending) return { error: "unavailable" };
      this.sql.exec("DELETE FROM attempts WHERE attempt = ?", attempt);
      const blocked = this.blocked(pending.id, pending.ip, time);
      if (blocked) return blocked;
      if (success) {
        if (pending.id !== null) this.sql.exec("DELETE FROM failures WHERE id = ?", pending.id);
        return { ok: true };
      }
      const expires = time + LOCK_MS;
      this.sql.exec("INSERT INTO ip_failures VALUES (?, ?)", pending.ip, expires);
      if (pending.id !== null) {
        this.sql.exec(
          "INSERT INTO failures VALUES (?, 1, ?) ON CONFLICT(id) DO UPDATE SET count = CASE WHEN expires <= ? THEN 1 ELSE count + 1 END, expires = excluded.expires",
          pending.id, expires, time
        );
      }
      // 5回目の ID ロックはその場で知らせる．IP 制限は次の試行から適用する．
      if (pending.id !== null && this.lockedUntil(pending.id, time)) {
        return { error: "locked", retry: LOCK_SECONDS, justLocked: true };
      }
      return { ok: true };
    });
    if (alarm === null && (result.attempt || action === "finish")) {
      await this.storage.setAlarm(cleanupTime(Date.now() + LOCK_MS));
    }
    return Response.json(result);
  }

  lockedUntil(id, now) {
    return this.sql.exec("SELECT expires FROM failures WHERE id = ? AND count >= ? AND expires > ?", id, LOCK_AFTER, now).toArray()[0]?.expires;
  }

  blocked(id, ip, now) {
    const until = id === null ? null : this.lockedUntil(id, now);
    if (until) return { error: "locked", retry: Math.ceil((until - now) / 1000) };
    const window = this.sql.exec("SELECT count(*) AS total, min(expires) AS first FROM ip_failures WHERE ip = ? AND expires > ?", ip, now).toArray()[0];
    if (window.total >= IP_LIMIT) return { error: "too_many", retry: Math.ceil((window.first - now) / 1000) };
    return null;
  }

  async alarm() {
    const now = Date.now();
    const next = this.storage.transactionSync(() => {
      let earliest = Infinity;
      for (const table of ["attempts", "failures", "ip_failures"]) {
        this.sql.exec(`DELETE FROM ${table} WHERE expires <= ?`, now);
        const { expires } = this.sql.exec(`SELECT min(expires) AS expires FROM ${table}`).toArray()[0];
        if (expires !== null) earliest = Math.min(earliest, expires);
      }
      return earliest;
    });
    if (Number.isFinite(next)) await this.storage.setAlarm(cleanupTime(next));
  }
}

async function loginLimit(env, data) {
  try {
    const ns = env.LOGIN_LIMITER;
    const stub = ns.get(ns.idFromName("site"));
    const res = await stub.fetch("https://limiter/", { method: "POST", body: JSON.stringify(data) });
    if (res.ok) return await res.json();
  } catch {
    // 制限を確認できないときは認証を通さない．例外の中身は記録しない．
  }
  return null;
}

function loginUnavailable(request, env) {
  console.log(JSON.stringify({ loginLimit: "unavailable" }));
  return json(request, env, { error: "unavailable", message: "ただいまログインの制限を確認できません．しばらくしてからもう一度試してください．" }, 503);
}

function loginBlocked(request, env, result) {
  const messages = {
    rate: "このネットワークからのログインが集中しています．1分ほど待ってから，もう一度ログインしてください．",
    locked: result?.justLocked
      ? "このログインIDを15分間ロックしました．15分後にもう一度試してください．急ぐ場合は編集画面の管理者に連絡してください．"
      : "このログインIDはロック中です．しばらくしてからもう一度試してください．急ぐ場合は編集画面の管理者に連絡してください．",
    too_many: "このネットワークからの失敗が続いています．15分ほど待ってから，もう一度試してください．",
  };
  const error = result?.error;
  if (!Object.hasOwn(messages, error) || !Number.isInteger(result.retry) || result.retry < 1) return loginUnavailable(request, env);
  console.log(JSON.stringify({ loginLimit: error }));
  return withRetry(json(request, env, { error, message: messages[error] }, 429), result.retry);
}

async function loginIp(request, env) {
  const ip = request.headers.get("cf-connecting-ip");
  if (!ip || !env.LOGIN_IP_SECRET) return null;
  try {
    const key = await crypto.subtle.importKey("raw", enc.encode(env.LOGIN_IP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(ip))));
  } catch {
    return null;
  }
}

async function beginLogin(request, env, ip, id = null) {
  const result = await loginLimit(env, { action: "begin", ip, id: id === null ? null : await sha256(id) });
  return typeof result?.attempt === "string" ? result.attempt : loginBlocked(request, env, result);
}

async function finishLogin(request, env, attempt, success) {
  const result = await loginLimit(env, { action: "finish", attempt, success });
  return result?.ok === true ? null : loginBlocked(request, env, result);
}

async function clearLogin(env, id) {
  const result = await loginLimit(env, { action: "clear", id: await sha256(id) });
  return result?.ok === true;
}

// ===== 操作の記録 =====
const LOG_DAYS = 365;
async function writeLog(env, who, action, detail = "") {
  const now = Date.now();
  const key = `log:${String(9999999999999 - now).padStart(13, "0")}:${hex(randomBytes(4))}`;
  await env.ACCOUNTS.put(key, "", {
    expirationTtl: LOG_DAYS * 24 * 3600,
    metadata: { at: new Date(now).toISOString(), who: String(who).slice(0, 50), action, detail: String(detail).slice(0, 120) },
  });
}

// ===== /auth/… =====
async function auth(request, url, env) {
  if (request.method === "OPTIONS") return preflight(request, env);
  if (!env.ACCOUNTS) return json(request, env, { error: "not_configured", message: "ID とパスワードのログインの準備（ACCOUNTS）がまだです" }, 501);
  if (request.method !== "GET" && !originOk(request, env)) return json(request, env, { error: "origin", message: "この画面からは使えません" }, 403);
  const path = url.pathname;

  if (request.method === "POST" && (path === "/auth/login" || path === "/auth/setup") && env.LOGIN_PAUSED === "1") {
    return json(request, env, { error: "unavailable", message: "ただいまメンテナンス中です．しばらくしてからもう一度試してください．" }, 503);
  }
  if (path === "/auth/login" && request.method === "POST") return passwordLogin(request, env);
  if (path === "/auth/github" && request.method === "POST") return githubExchange(request, env);
  if (path === "/auth/setup" && request.method === "GET") {
    return json(request, env, { needed: !!env.SETUP_CODE && (await adminCount(env)) === 0 });
  }
  if (path === "/auth/setup" && request.method === "POST") return setup(request, env);
  if (path === "/auth/logout" && request.method === "POST") {
    const s = await readSession(request, env);
    if (s) {
      await env.ACCOUNTS.delete(s.key);
      await writeLog(env, logName(s), "logout");
    }
    return json(request, env, { ok: true });
  }
  if (path === "/auth/me" && request.method === "GET") {
    const who = await authorize(request, env, { allowMustChange: true });
    if (who instanceof Response) return who;
    const githubKey = githubKeyKind(env);
    return json(request, env, {
      user: who.via === "github" ? publicGithubUser(who.user) : publicUser(who.user),
      via: who.via,
      // 研究室の GitHub の鍵：app（GitHub App）／ pat（PAT）／ none（まだない）．PAT の期限は PAT を使っているときだけ返す
      githubKey,
      githubTokenExpires: githubKey === "pat" ? env.GITHUB_TOKEN_EXPIRES || null : null,
    });
  }
  if (path === "/auth/password" && request.method === "POST") return changePassword(request, env);
  return json(request, env, { error: "not_found", message: "見つかりません" }, 404);
}

async function passwordLogin(request, env) {
  const ip = await loginIp(request, env);
  if (!ip) return loginUnavailable(request, env);
  const allowed = await underLimit(env.LOGIN_TRY, ip);
  if (allowed === null) return loginUnavailable(request, env);
  if (!allowed) return loginBlocked(request, env, { error: "rate", retry: RETRY_SECONDS });
  const body = await readBody(request);
  if (!body) return json(request, env, { error: "bad_request", message: "ログインIDとパスワードを入れてください" }, 400);
  const id = String(body.id || "").trim().toLowerCase().slice(0, 64);
  const password = String(body.password || "");
  const attempt = await beginLogin(request, env, ip, id);
  if (attempt instanceof Response) return attempt;
  const user = await getUser(env, id);
  // ID がないときも同じだけ時間をかけ，ID があるかどうかを見分けられないようにする
  const record = user ? JSON.parse(await env.ACCOUNTS.get(loginRecordKey(user))) : null;
  const upgraded = record?.credential === user?.salt ? record?.upgraded : null;
  const ok = user ? await checkPassword(upgraded || user, password) : (await hashPassword(password, "no-such-user", iterations(env)), false);
  const denied = await finishLogin(request, env, attempt, ok);
  if (denied) return denied;
  if (!ok) {
    await writeLog(env, ID_RULE.test(id) ? id : "（不正なID）", "login_fail");
    return json(request, env, { error: "wrong", message: "ログインIDかパスワードが違います" }, 401);
  }
  // 古い照合結果が戻っても，削除済み・再登録済みのアカウント本体を書き戻さない．
  const updated = (upgraded || user).iter === iterations(env) ? upgraded : await makeHash(password, env);
  await env.ACCOUNTS.put(loginRecordKey(user), JSON.stringify({
    at: new Date().toISOString(), credential: user.salt, upgraded: updated,
  }));
  const current = await getUser(env, id);
  if (!current || current.generation !== user.generation) {
    await env.ACCOUNTS.delete(loginRecordKey(user));
    return json(request, env, { error: "login", message: "アカウントが変更されました．もう一度ログインしてください．" }, 401);
  }
  if (current.salt !== user.salt) {
    return json(request, env, { error: "login", message: "パスワードが変更されました．もう一度ログインしてください．" }, 401);
  }
  const token = await newSession(env, user);
  await writeLog(env, id, "login");
  return json(request, env, { token, user: publicUser(user) });
}

// GitHub でログインした人が，引換券（#ghcode=…）をこの Worker の合言葉（sg_…）に引き換える．引換券は1回だけ・60秒だけ使える
async function githubExchange(request, env) {
  const body = await readBody(request);
  const code = typeof body?.code === "string" ? body.code : "";
  const again = () => json(request, env, { error: "ghcode", message: "GitHub でのログインをやり直してください（時間が経ちすぎたか，すでに使われました）" }, 400);
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return again();
  const key = `ghcode:${await sha256(code)}`;
  const raw = await env.ACCOUNTS.get(key);
  if (!raw) return again();
  await env.ACCOUNTS.delete(key);
  let gh;
  try {
    gh = JSON.parse(raw);
  } catch {
    return again();
  }
  if (!(Date.now() - gh.at <= GH_CODE_TTL * 1000) || typeof gh.login !== "string" || !Number.isInteger(gh.id)) return again();
  const token = await newGithubSession(env, gh);
  await writeLog(env, githubLogName(gh.login), "login", "GitHub でログイン");
  const s = { created: Date.now(), login: gh.login, id: gh.id, name: gh.name };
  return json(request, env, { token, user: publicGithubUser(githubUser(s)) });
}

async function setup(request, env) {
  if (!env.SETUP_CODE) return json(request, env, { error: "not_configured", message: "最初の設定は使えません（SETUP_CODE が入っていません）" }, 403);
  const ip = await loginIp(request, env);
  if (!ip) return loginUnavailable(request, env);
  const attempt = await beginLogin(request, env, ip);
  if (attempt instanceof Response) return attempt;
  // 管理者がいるときや入力が読めないときは，合言葉の失敗に数えず照合を終える．
  const exists = (await adminCount(env)) > 0;
  const body = exists ? null : await readBody(request);
  const valid = !body || sameText(await sha256(String(body.code || "")), await sha256(env.SETUP_CODE));
  const denied = await finishLogin(request, env, attempt, valid);
  if (denied) return denied;
  if (exists) return json(request, env, { error: "exists", message: "管理者はもういます．ログインしてください" }, 409);
  if (!body) return json(request, env, { error: "bad_request", message: "入力が読めませんでした" }, 400);
  if (!valid) {
    await writeLog(env, "（最初の設定）", "setup_fail");
    return json(request, env, { error: "wrong_code", message: "最初の設定の合言葉（SETUP_CODE）が違います" }, 401);
  }
  const id = String(body.id || "").trim().toLowerCase();
  const name = String(body.name || "").trim();
  const problem = !ID_RULE.test(id)
    ? "ログインIDは半角の英小文字・数字・「-」「_」で3〜32文字にしてください"
    : nameProblem(name) || passwordProblem(String(body.password || ""), id);
  if (problem) return json(request, env, { error: "invalid", message: problem }, 400);
  const user = { id, generation: crypto.randomUUID(), name, role: "admin", created: new Date().toISOString(), lastLogin: new Date().toISOString(), mustChange: false, ...(await makeHash(String(body.password), env)) };
  if (!(await clearLogin(env, id))) return loginUnavailable(request, env);
  await putUser(env, user);
  await writeLog(env, id, "setup", `${name}（管理者）`);
  return json(request, env, { token: await newSession(env, user), user: publicUser(user) });
}

async function changePassword(request, env) {
  const who = await authorize(request, env, { password: true, allowMustChange: true });
  if (who instanceof Response) return who;
  const body = await readBody(request);
  if (!body) return json(request, env, { error: "bad_request", message: "入力が読めませんでした" }, 400);
  const user = who.user;
  if (!(await checkPassword(user, String(body.current || "")))) {
    await writeLog(env, user.id, "password_fail");
    return json(request, env, { error: "wrong_current", message: "今のパスワードが違います" }, 400);
  }
  const next = String(body.next || "");
  const problem = next === body.current ? "今と同じパスワードは使えません" : passwordProblem(next, user.id);
  if (problem) return json(request, env, { error: "weak", message: problem }, 400);
  Object.assign(user, await makeHash(next, env), { mustChange: false });
  await putUser(env, user);
  // ほかの端末でのログインもすべて切り，この画面には新しい合言葉を渡す
  await deleteSessions(env, user.id);
  await writeLog(env, user.id, "password_change");
  return json(request, env, { token: await newSession(env, user), user: publicUser(user) });
}

// ===== /accounts（管理者だけ） =====
async function accounts(request, url, env) {
  if (request.method === "OPTIONS") return preflight(request, env);
  if (!env.ACCOUNTS) return json(request, env, { error: "not_configured", message: "ID とパスワードのログインの準備（ACCOUNTS）がまだです" }, 501);
  if (request.method !== "GET" && !originOk(request, env)) return json(request, env, { error: "origin", message: "この画面からは使えません" }, 403);
  const who = await authorize(request, env, { admin: true });
  if (who instanceof Response) return who;
  const me = who.user.id;

  if (url.pathname === "/accounts") {
    if (request.method === "GET") {
      const users = await listUsers(env);
      const result = await loginLimit(env, { action: "list" });
      if (!Array.isArray(result?.locked)) return loginUnavailable(request, env);
      const locked = new Set(result.locked);
      const items = await Promise.all(
        users.map(async (u) => {
          const record = JSON.parse(await env.ACCOUNTS.get(loginRecordKey(u)));
          return { ...publicUser(u), created: u.created, lastLogin: record?.at || u.lastLogin, locked: locked.has(await sha256(u.id)) };
        })
      );
      items.sort((a, b) => String(a.created).localeCompare(String(b.created)));
      return json(request, env, { items, me });
    }
    if (request.method === "POST") {
      const body = await readBody(request);
      if (!body) return json(request, env, { error: "bad_request", message: "入力が読めませんでした" }, 400);
      const id = String(body.id || "").trim().toLowerCase();
      const name = String(body.name || "").trim();
      const role = String(body.role || "editor");
      const problem = !ID_RULE.test(id)
        ? "ログインIDは半角の英小文字・数字・「-」「_」で3〜32文字にしてください"
        : nameProblem(name) || (!ROLES[role] ? "役割を選んでください" : "") || (body.inbox !== undefined && typeof body.inbox !== "boolean" ? "お問い合わせ担当の指定が読めませんでした" : "");
      if (problem) return json(request, env, { error: "invalid", message: problem }, 400);
      if (await getUser(env, id)) return json(request, env, { error: "exists", message: "このログインIDはもう使われています" }, 409);
      const password = tempPassword();
      const inbox = body.inbox === true;
      const user = { id, generation: crypto.randomUUID(), name, role, inbox, created: new Date().toISOString(), lastLogin: null, mustChange: true, ...(await makeHash(password, env)) };
      if (!(await clearLogin(env, id))) return loginUnavailable(request, env);
      await putUser(env, user);
      await writeLog(env, me, "account_create", `${id}（${name}・${ROLES[role]}${inbox ? "・お問い合わせ担当" : ""}）`);
      return json(request, env, { user: publicUser(user), password });
    }
    return json(request, env, { error: "method" }, 405);
  }

  const id = decodeURIComponent(url.pathname.slice("/accounts/".length));
  const user = await getUser(env, id);
  if (!user) return json(request, env, { error: "not_found", message: "そのアカウントは見つかりません" }, 404);
  const lastAdmin = async () => user.role === "admin" && (await adminCount(env)) <= 1;

  if (request.method === "PATCH") {
    const body = await readBody(request);
    if (!body) return json(request, env, { error: "bad_request", message: "入力が読めませんでした" }, 400);
    const changes = [];
    if (body.name !== undefined) {
      const name = String(body.name).trim();
      const problem = nameProblem(name);
      if (problem) return json(request, env, { error: "invalid", message: problem }, 400);
      if (name !== user.name) changes.push(`表示名を「${name}」に`);
      user.name = name;
    }
    if (body.role !== undefined && body.role !== user.role) {
      if (!ROLES[body.role]) return json(request, env, { error: "invalid", message: "役割を選んでください" }, 400);
      if (await lastAdmin()) return json(request, env, { error: "last_admin", message: "管理者が1人もいなくなるので，変えられません" }, 400);
      user.role = body.role;
      changes.push(`役割を${ROLES[body.role]}に`);
    }
    if (body.inbox !== undefined) {
      if (typeof body.inbox !== "boolean") return json(request, env, { error: "invalid", message: "お問い合わせ担当の指定が読めませんでした" }, 400);
      if (body.inbox !== !!user.inbox) changes.push(body.inbox ? "お問い合わせ担当にする" : "お問い合わせ担当から外す");
      user.inbox = body.inbox;
    }
    if (body.unlock) {
      if (!(await clearLogin(env, id))) return loginUnavailable(request, env);
      changes.push("ロックを解除");
    }
    let password = null;
    if (body.resetPassword) {
      password = tempPassword();
      Object.assign(user, await makeHash(password, env), { mustChange: true });
      await deleteSessions(env, id);
      changes.push("仮のパスワードを出し直し");
    }
    await putUser(env, user);
    if (changes.length) await writeLog(env, me, "account_update", `${id}：${changes.join("，")}`);
    return json(request, env, { user: publicUser(user), password });
  }
  if (request.method === "DELETE") {
    if (id === me) return json(request, env, { error: "self", message: "自分のアカウントは削除できません．ほかの管理者に頼んでください" }, 400);
    if (await lastAdmin()) return json(request, env, { error: "last_admin", message: "管理者が1人もいなくなるので，削除できません" }, 400);
    if (!(await clearLogin(env, id))) return loginUnavailable(request, env);
    await env.ACCOUNTS.delete(`user:${id}`);
    await env.ACCOUNTS.delete(loginRecordKey(user));
    await deleteSessions(env, id);
    await writeLog(env, me, "account_delete", `${id}（${user.name}）`);
    return json(request, env, { ok: true });
  }
  return json(request, env, { error: "method" }, 405);
}

// ===== /log（管理者だけ） =====
async function auditLog(request, url, env) {
  if (request.method === "OPTIONS") return preflight(request, env);
  if (!env.ACCOUNTS) return json(request, env, { error: "not_configured", message: "ID とパスワードのログインの準備（ACCOUNTS）がまだです" }, 501);
  const who = await authorize(request, env, { admin: true });
  if (who instanceof Response) return who;
  const limit = Math.min(1000, Math.max(1, parseInt(url.searchParams.get("limit") || "300", 10) || 300));
  const page = await env.ACCOUNTS.list({ prefix: "log:", limit });
  return json(request, env, { items: page.keys.map((k) => ({ id: k.name, ...(k.metadata || {}) })) });
}

// ===== 研究室の GitHub の鍵 =====
// GitHub への読み書きに使う鍵は，次のどちらか（ブラウザには渡さない）
//   app … GitHub App（GITHUB_APP_PRIVATE_KEY があるとき）．秘密鍵で署名した JWT から，このリポジトリだけ・決めた権限だけの
//         合言葉（installation access token．1時間で切れる）をその都度もらい，切れる5分前までメモリに覚えておく
//   pat … これまでの PAT（GITHUB_TOKEN）．GITHUB_APP_PRIVATE_KEY がないときだけ使う
// GitHub App に頼む権限．編集画面の操作（ファイルを読む・main に保存する・最近の更新を見る・反映の状況を見る）に要るものだけ
//   contents: write … ファイルの読み込み，blob・tree・commit の作成，main の更新，最近の更新（commits）
//   actions: read   … サイトへの反映の状況（actions/runs）
//   metadata: read  … GitHub App に必ず付く（リポジトリの基本の情報）
const APP_PERMISSIONS = { contents: "write", actions: "read", metadata: "read" };
const repoOf = (env) => env.GITHUB_REPO || "pyonp4/shigei-lab";
const githubKeyKind = (env) => (env.GITHUB_APP_PRIVATE_KEY ? "app" : env.GITHUB_TOKEN ? "pat" : "none");

class GithubKeyError extends Error {}

// 秘密鍵（PEM）を WebCrypto が読める PKCS#8 の形（DER）にする．
// GitHub からダウンロードした鍵は PKCS#1（BEGIN RSA PRIVATE KEY）なので，PKCS#8 の入れ物に包む．PKCS#8（BEGIN PRIVATE KEY）はそのまま使う
// Cloudflare の画面に貼るときに，改行が「\n」の文字や空白に変わっていても読めるようにする
function pemToPkcs8(pem) {
  const text = String(pem || "")
    .replace(/\\r/g, "")
    .replace(/\\n/g, "\n")
    .trim();
  const m = text.match(/-----BEGIN ((?:RSA )?PRIVATE KEY)-----([\s\S]*?)-----END \1-----/);
  if (!m) throw new GithubKeyError("GitHub App の秘密鍵（GITHUB_APP_PRIVATE_KEY）が読めません．ダウンロードした .pem ファイルの中身を，最初の行から最後の行まですべて貼ってください");
  let der;
  try {
    der = Uint8Array.from(atob(m[2].replace(/[^A-Za-z0-9+/=]/g, "")), (c) => c.charCodeAt(0));
  } catch {
    throw new GithubKeyError("GitHub App の秘密鍵（GITHUB_APP_PRIVATE_KEY）が読めません．貼るときに一部が欠けていないか確かめてください");
  }
  if (m[1] === "PRIVATE KEY") return der;
  // PrivateKeyInfo ::= SEQUENCE { version INTEGER 0, algorithm SEQUENCE { rsaEncryption, NULL }, privateKey OCTET STRING { PKCS#1 } }
  const rsaAlgorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  return derItem(0x30, [0x02, 0x01, 0x00, ...rsaAlgorithm, ...derItem(0x04, der)]);
}
const derLength = (n) => (n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : n < 0x10000 ? [0x82, n >> 8, n & 0xff] : [0x83, n >> 16, (n >> 8) & 0xff, n & 0xff]);
const derItem = (tag, bytes) => Uint8Array.from([tag, ...derLength(bytes.length), ...bytes]);

let appKeyCache = { pem: "", key: null };
async function appSigningKey(pem) {
  if (appKeyCache.pem === pem && appKeyCache.key) return appKeyCache.key;
  let key;
  try {
    key = await crypto.subtle.importKey("pkcs8", pemToPkcs8(pem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  } catch (e) {
    if (e instanceof GithubKeyError) throw e;
    throw new GithubKeyError("GitHub App の秘密鍵（GITHUB_APP_PRIVATE_KEY）が読めません．GitHub App の画面で作り直して入れ直してください");
  }
  appKeyCache = { pem, key };
  return key;
}

// GitHub App として名乗る JWT（RS256．10分以内で切れる）
async function appJwt(env) {
  const raw = String(env.GITHUB_APP_ID || env.GITHUB_CLIENT_ID || "").trim();
  if (!raw) throw new GithubKeyError("GitHub App の Client ID（GITHUB_CLIENT_ID）が入っていません");
  const iss = /^\d+$/.test(raw) ? Number(raw) : raw;
  const key = await appSigningKey(env.GITHUB_APP_PRIVATE_KEY);
  const now = Math.floor(Date.now() / 1000);
  const part = (o) => b64url(enc.encode(JSON.stringify(o)));
  const data = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 9 * 60, iss })}`;
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(data)));
  return `${data}.${b64url(signature)}`;
}

const appTokenCache = new Map(); // 「リポジトリ・名乗り・秘密鍵」→ { token, until }
const APP_TOKEN_MARGIN = 5 * 60 * 1000; // 切れる5分前には新しくもらう
async function appToken(env) {
  const repo = repoOf(env);
  const cacheKey = `${repo}|${env.GITHUB_APP_ID || env.GITHUB_CLIENT_ID}|${await sha256(String(env.GITHUB_APP_PRIVATE_KEY))}`;
  const hit = appTokenCache.get(cacheKey);
  if (hit && hit.until > Date.now()) return hit.token;
  appTokenCache.delete(cacheKey);
  const headers = ghHeaders(await appJwt(env));
  const inst = await fetch(`https://api.github.com/repos/${repo}/installation`, { headers });
  if (inst.status === 404) throw new GithubKeyError(`GitHub App が研究室のリポジトリ（${repo}）にインストールされていません．GitHub App の画面の「Install App」から，このリポジトリだけにインストールしてください`);
  if (!inst.ok) throw new GithubKeyError(`GitHub App として GitHub に入れませんでした（${inst.status}）．GITHUB_CLIENT_ID（または GITHUB_APP_ID）と GITHUB_APP_PRIVATE_KEY が同じ GitHub App のものか確かめてください`);
  const { id } = await inst.json();
  const res = await fetch(`https://api.github.com/app/installations/${encodeURIComponent(id)}/access_tokens`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ repositories: [repo.split("/")[1]], permissions: APP_PERMISSIONS }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data.token !== "string") {
    throw new GithubKeyError(`GitHub App の合言葉をもらえませんでした（${res.status}）．GitHub App の Permissions（Contents：Read and write，Actions：Read-only）を確かめ，変えたときはインストール先で承認してください`);
  }
  const expires = Date.parse(data.expires_at) || Date.now() + 60 * 60 * 1000;
  appTokenCache.set(cacheKey, { token: data.token, until: expires - APP_TOKEN_MARGIN });
  if (appTokenCache.size > 10) appTokenCache.delete(appTokenCache.keys().next().value);
  return data.token;
}

// 今使う鍵．なければ空
async function repoToken(env) {
  const kind = githubKeyKind(env);
  if (kind === "app") return appToken(env);
  if (kind === "pat") return env.GITHUB_TOKEN;
  return "";
}

// ===== /gh/…（GitHub への読み書きを代わりに行う） =====
// 編集画面が使う操作だけを通す．リポジトリとブランチ（main）はここで決める
const GH_RULES = [
  ["GET", /^contents(\/[^?]*)?$/],
  ["GET", /^git\/ref\/heads\/main$/],
  ["GET", /^git\/commits\/[0-9a-f]{40}$/],
  ["POST", /^git\/blobs$/],
  ["POST", /^git\/trees$/],
  ["POST", /^git\/commits$/],
  ["PATCH", /^git\/refs\/heads\/main$/],
  ["GET", /^commits$/],
  ["GET", /^actions\/runs$/],
];
// 編集画面から書き換えてはいけない場所（自動の仕組みと，この Worker のコード）
const PROTECTED_PATH = /^(\.github|auth-worker)(\/|$)/;

// 保存したコミットの作者．ID とパスワードの人は表示名，GitHub でログインした人は GitHub のユーザー名と，GitHub がくれる公開用のメールアドレス
const commitAuthor = (who) =>
  who.via === "github"
    ? { name: who.user.githubLogin, email: `${who.user.githubId}+${who.user.githubLogin}@users.noreply.github.com` }
    : { name: who.user.name, email: `${who.user.id}@users.shigei-lab.invalid` };

async function githubProxy(request, url, env) {
  if (request.method === "OPTIONS") return preflight(request, env);
  if (!originOk(request, env)) return json(request, env, { error: "origin", message: "この画面からは使えません" }, 403);
  const who = await authorize(request, env);
  if (who instanceof Response) return who;
  const kind = githubKeyKind(env);
  if (kind === "none") {
    return json(request, env, { error: "not_configured", message: "GitHub に保存する鍵（GITHUB_APP_PRIVATE_KEY か GITHUB_TOKEN）がまだ入っていません" }, 501);
  }

  const repo = repoOf(env);
  const prefix = `/gh/repos/${repo}/`;
  const rest = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : "";
  const refused = () => json(request, env, { error: "not_allowed", message: "この操作は編集画面からはできません" }, 403);
  if (!rest || rest.includes("..") || !GH_RULES.some(([m, re]) => m === request.method && re.test(rest))) return refused();

  let body;
  let message = "";
  if (request.method !== "GET") {
    const text = await request.text();
    if (text.length > 50 * 1024 * 1024) return json(request, env, { error: "too_large", message: "ファイルが大きすぎます" }, 413);
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return json(request, env, { error: "bad_request", message: "送った中身が読めませんでした" }, 400);
    }
    if (rest === "git/trees") {
      const tree = Array.isArray(data.tree) ? data.tree : [];
      if (tree.some((t) => PROTECTED_PATH.test(String(t.path || "")) || t.mode !== "100644" || t.type !== "blob")) return refused();
      data = { base_tree: String(data.base_tree || ""), tree };
    }
    if (rest === "git/commits") {
      // 書いた人は，編集画面から送られた名前ではなく，ログインしている人にする
      message = String(data.message || "").slice(0, 2000);
      data = {
        message,
        tree: String(data.tree || ""),
        parents: (Array.isArray(data.parents) ? data.parents : []).map(String).slice(0, 1),
        author: { ...commitAuthor(who), date: new Date().toISOString() },
      };
    }
    if (rest.startsWith("git/refs/")) data = { sha: String(data.sha || ""), force: false };
    body = JSON.stringify(data);
  }

  let key;
  try {
    key = await repoToken(env);
  } catch (e) {
    if (!(e instanceof GithubKeyError)) throw e;
    return json(request, env, { error: "github_key", message: e.message }, 502);
  }
  const res = await fetch(`https://api.github.com/repos/${repo}/${rest}${url.search}`, {
    method: request.method,
    headers: { ...ghHeaders(key), ...(body ? { "content-type": "application/json" } : {}) },
    body,
  });
  if (res.status === 401) {
    appTokenCache.clear(); // 次は新しくもらい直す
    const message =
      kind === "app"
        ? "研究室の GitHub App の合言葉が使えませんでした．もう一度試しても直らないときは，管理者に GitHub App の設定を確かめてもらってください"
        : "研究室用の GitHub の鍵が切れているか間違っています．管理者に GITHUB_TOKEN を入れ直してもらってください";
    return json(request, env, { error: "github_token", message }, 502);
  }
  if (res.ok && rest === "git/commits") await writeLog(env, logName(who), "save", message.split("\n")[0]);
  return new Response(res.body, {
    status: res.status,
    headers: { "content-type": res.headers.get("content-type") || "application/json", "cache-control": "no-store", ...corsHeaders(request, env) },
  });
}
