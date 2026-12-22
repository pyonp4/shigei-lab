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
//
// アクセス数（Cloudflare Web Analytics）を編集画面に出すときは，さらに次を入れる
//   CF_ACCOUNT_ID   … Cloudflare のアカウント ID（32文字）
//   CF_API_TOKEN    … 「Account Analytics：Read」だけを許した API トークン（種類は Secret にする）
//   CF_SITE_TAG     … （なくてもよい）Web Analytics のサイトの Site tag．ないときは SITE_HOST で絞り込む
//   SITE_HOST       … （なくてもよい）サイトのホスト名．入れないときは pyonp4.github.io
//   GITHUB_REPO     … （なくてもよい）編集できる人を確かめるリポジトリ．入れないときは pyonp4/shigei-lab
//
//   /stats?days=30  … アクセス数を返す．リポジトリに保存できる人（編集画面にログインした人）だけが見られる
//
// お問い合わせフォームを使うときは，Cloudflare の KV（保管庫）を作り，この Worker に次の名前でつなぐ（Bindings）
//   MESSAGES        … お問い合わせを入れておく KV
//
//   /contact        … サイトのお問い合わせフォームから送られた内容を受け取り，MESSAGES に入れる
//   /messages       … お問い合わせの一覧・中身・既読・削除（編集画面にログインした人だけ）
//
// お問い合わせのロボット対策（Cloudflare Turnstile）に，さらに次を入れる
//   TURNSTILE_SECRET_KEY      … Turnstile のウィジェットの Secret key（種類は Secret にする）．ないときは受け付けない
//   TURNSTILE_HOSTNAMES       … （なくてもよい）フォームを置いてよいホスト名（カンマ区切り）．入れないときは pyonp4.github.io
//   TURNSTILE_ALLOW_TEST_KEYS … 手元で試すときだけ 1 にする（公式のテスト用キーの結果を通す）．本番では入れない

const STATE_COOKIE = "shigei_lab_login";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/login") return login(url, env);
    if (url.pathname === "/callback") return callback(request, url, env);
    if (url.pathname === "/stats") return stats(request, url, env);
    if (url.pathname === "/contact") return contact(request, env);
    if (url.pathname === "/messages" || url.pathname.startsWith("/messages/")) return messages(request, url, env);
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
        "access-control-allow-headers": "authorization, content-type",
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

// 編集画面の合言葉で，リポジトリに保存できる人か確かめる（5分間は覚えておく）
const allowedTokens = new Map();
async function canEdit(token, env) {
  const key = await sha256(token);
  const hit = allowedTokens.get(key);
  if (hit && hit > Date.now()) return true;
  const repo = env.GITHUB_REPO || "pyonp4/shigei-lab";
  const res = await fetch(`https://api.github.com/repos/${repo}`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "user-agent": "shigei-lab-admin",
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!res.ok) return false;
  const data = await res.json().catch(() => ({}));
  if (!data.permissions?.push) return false;
  allowedTokens.set(key, Date.now() + 5 * 60 * 1000);
  if (allowedTokens.size > 200) allowedTokens.delete(allowedTokens.keys().next().value);
  return true;
}
async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const DAY = 24 * 60 * 60 * 1000;
const JST = 9 * 60 * 60 * 1000;
const jstDate = (ms) => new Date(ms + JST).toISOString().slice(0, 10);

async function stats(request, url, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json(request, env, { error: "login", message: "ログインしてください" }, 401);
  if (!(await canEdit(token, env))) return json(request, env, { error: "forbidden", message: "アクセス数を見る権限がありません" }, 403);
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

// サイトのフォームから受け取る
async function contact(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  if (request.method !== "POST") return json(request, env, { error: "method" }, 405);
  if (!corsHeaders(request, env)["access-control-allow-origin"]) return json(request, env, { error: "origin", message: "このページからは送れません" }, 403);
  if (!env.MESSAGES || !env.TURNSTILE_SECRET_KEY) return json(request, env, { error: "not_configured", message: "お問い合わせの受け付けの準備がまだです" }, 501);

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
  if (body.website || !(Number(body.elapsed) >= 3000)) return json(request, env, { ok: true });

  const m = {};
  const bad = [];
  for (const k of Object.keys(LIMITS)) {
    m[k] = typeof body[k] === "string" ? body[k].trim() : "";
    const control = k === "message" ? CONTROL_TEXT : CONTROL_LINE;
    if (!m[k] || m[k].length > LIMITS[k] || control.test(m[k])) bad.push(k);
  }
  if (!EMAIL.test(m.email)) bad.push("email");
  if (bad.length) return json(request, env, { error: "invalid", fields: [...new Set(bad)], message: "入力に足りないところがあります" }, 400);

  // ロボット対策：Turnstile の合格の印（トークン）を Cloudflare に確かめる．通らないものは保存しない
  const ip = request.headers.get("cf-connecting-ip") || "";
  const token = typeof body.token === "string" ? body.token : "";
  const verdict = token && token.length <= TURNSTILE_TOKEN_MAX ? await verifyTurnstile(token, ip, env) : "failed";
  if (verdict === "unavailable") return json(request, env, { error: "captcha_unavailable", message: "ロボットではないことを確かめられませんでした" }, 502);
  if (verdict !== "ok") return json(request, env, { error: "captcha", message: "ロボットではないことの確認ができませんでした．もう一度確認してから送ってください" }, 403);

  // 同じところから続けて送られたものは，1分あける
  const rateKey = `rate:${(await sha256(ip)).slice(0, 32)}`;
  if (ip && (await env.MESSAGES.get(rateKey))) return json(request, env, { error: "too_many", message: "続けて送られました．1分ほどたってから送ってください" }, 429);
  if (ip) await env.MESSAGES.put(rateKey, "1", { expirationTtl: 60 });

  const now = Date.now();
  const page = typeof body.page === "string" ? body.page.slice(0, 200) : "";
  const record = { ...m, at: new Date(now).toISOString(), lang: body.lang === "en" ? "en" : "ja", page, read: false };
  await env.MESSAGES.put(messageKey(now), JSON.stringify(record), { metadata: summary(record) });
  return json(request, env, { ok: true });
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

// 編集画面から読む・既読にする・消す
async function messages(request, url, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json(request, env, { error: "login", message: "ログインしてください" }, 401);
  if (!(await canEdit(token, env))) return json(request, env, { error: "forbidden", message: "お問い合わせを見る権限がありません" }, 403);
  if (!env.MESSAGES) return json(request, env, { error: "not_configured", message: "お問い合わせの保管庫（MESSAGES）がまだつながっていません" }, 501);

  const id = decodeURIComponent(url.pathname.slice("/messages/".length));
  if (url.pathname === "/messages") {
    if (request.method !== "GET") return json(request, env, { error: "method" }, 405);
    const items = [];
    let cursor;
    do {
      const page = await env.MESSAGES.list({ prefix: "msg:", cursor });
      for (const k of page.keys) items.push({ id: k.name, ...(k.metadata || {}) });
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor && items.length < 2000);
    return json(request, env, { items, unread: items.filter((i) => !i.read).length });
  }
  if (!isMessageKey(id)) return json(request, env, { error: "not_found", message: "見つかりません" }, 404);
  if (request.method === "DELETE") {
    await env.MESSAGES.delete(id);
    return json(request, env, { ok: true });
  }
  const raw = await env.MESSAGES.get(id);
  if (!raw) return json(request, env, { error: "not_found", message: "見つかりません（削除された可能性があります）" }, 404);
  const record = JSON.parse(raw);
  if (request.method === "GET") return json(request, env, { id, ...record });
  if (request.method === "PATCH") {
    const body = await request.json().catch(() => ({}));
    record.read = !!body.read;
    await env.MESSAGES.put(id, JSON.stringify(record), { metadata: summary(record) });
    return json(request, env, { id, ...record });
  }
  return json(request, env, { error: "method" }, 405);
}
