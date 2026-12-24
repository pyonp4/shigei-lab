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
//   /messages       … お問い合わせの一覧・中身・既読・削除（管理者と「お問い合わせ担当」の人だけ．ID とパスワードでログインした人に限る）
//
// お問い合わせは，受け付けた日から決まった日数（CONTACT_RETENTION_DAYS．入れないときは180日）で自動で消える．
//   CONTACT_RETENTION_DAYS … （なくてもよい）保管する日数（30〜730）．保存するときに KV の期限として付ける
//   期限の付いていない古いものは，毎日1回（日本時間の3時）の自動の片付け（下の scheduled）で消す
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

const STATE_COOKIE = "shigei_lab_login";

export default {
  // 毎日1回（wrangler.production.toml の [triggers]），保管期間を過ぎたお問い合わせを消す
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(cleanupMessages(env));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/login") return login(url, env);
    if (url.pathname === "/callback") return callback(request, url, env);
    if (url.pathname === "/stats") return stats(request, url, env);
    if (url.pathname === "/contact") return contact(request, env);
    if (url.pathname === "/messages" || url.pathname.startsWith("/messages/")) return messages(request, url, env);
    if (url.pathname.startsWith("/auth/")) return auth(request, url, env);
    if (url.pathname === "/accounts" || url.pathname.startsWith("/accounts/")) return accounts(request, url, env);
    if (url.pathname === "/log") return auditLog(request, url, env);
    if (url.pathname.startsWith("/gh/")) return githubProxy(request, url, env);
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

// ===== お問い合わせの保管期間 =====
// 受け付けた時刻（at）から決まった日数で消える．既読・未読を切り替えても，期限は延ばさない（いつも at から数える）
const RETENTION_DEFAULT = 180;
const CLEANUP_MAX = 200; // 1回の片付けで消す数の上限（KV の無料枠は削除が1日1000回）
const retentionDays = (env) => {
  const n = Number(env.CONTACT_RETENTION_DAYS);
  return Number.isInteger(n) && n >= 30 && n <= 730 ? n : RETENTION_DEFAULT;
};
// キーの数字から受け付けた時刻を戻す（KV に入れた時刻なので，at がないものにも使える）
const keyTime = (key) => 9999999999999 - Number(String(key).slice(4, 17));
const receivedAt = (key, at) => {
  const t = Date.parse(at || "");
  return Number.isFinite(t) ? t : keyTime(key);
};
// KV に付ける期限（1970年からの秒）
const expirationOf = (env, key, at) => Math.floor((receivedAt(key, at) + retentionDays(env) * DAY) / 1000);
// 期限を過ぎたか．KV は期限の60秒前より近い期限を受け付けないので，それも過ぎたものとして扱う
const isExpired = (env, key, at, now = Date.now()) => expirationOf(env, key, at) * 1000 <= now + 60 * 1000;

// 保管期間を過ぎたお問い合わせを消す（毎日1回）．結果は件数だけを Workers Logs に残す
async function cleanupMessages(env, now = Date.now()) {
  if (!env.MESSAGES) return { deleted: 0, left: 0 };
  let deleted = 0;
  let left = 0;
  let cursor;
  do {
    const page = await env.MESSAGES.list({ prefix: "msg:", cursor });
    for (const k of page.keys) {
      if (!isMessageKey(k.name) || !isExpired(env, k.name, k.metadata?.at, now)) continue;
      if (deleted >= CLEANUP_MAX) {
        left++; // 残りは次の日に消す
        continue;
      }
      await env.MESSAGES.delete(k.name);
      deleted++;
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  console.log(JSON.stringify({ event: "contact_cleanup", deleted, left, days: retentionDays(env) }));
  return { deleted, left };
}

// サイトのフォームから受け取る．結果は理由ごとに Workers Logs に1行残す（下の contactLog）
async function contact(request, env) {
  const note = {};
  let res;
  try {
    res = await receiveContact(request, env, note);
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

async function receiveContact(request, env, note) {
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
    await env.MESSAGES.put(key, JSON.stringify(record), { metadata: summary(record), expiration: expirationOf(env, key, record.at) });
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
    return success === true;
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
const LIST_DELETE_MAX = 20; // 一覧を読むついでに消す数の上限（残りは毎日の片付けで消す）
const messageDetail = (id, r) => ({ id, at: r.at, name: r.name, email: r.email, subject: r.subject, message: r.message, lang: r.lang === "en" ? "en" : "ja", read: !!r.read });
const notFound = (request, env) => json(request, env, { error: "not_found", message: "見つかりません（削除されたか，保管期間を過ぎた可能性があります）" }, 404);

async function messages(request, url, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  const who = await authorize(request, env, { inbox: true });
  if (who instanceof Response) return who;
  if (!env.MESSAGES) return json(request, env, { error: "not_configured", message: "お問い合わせの保管庫（MESSAGES）がまだつながっていません" }, 501);

  const id = decodeURIComponent(url.pathname.slice("/messages/".length));
  const now = Date.now();
  if (url.pathname === "/messages") {
    if (request.method !== "GET") return json(request, env, { error: "method" }, 405);
    const items = [];
    const expired = [];
    let cursor;
    do {
      const page = await env.MESSAGES.list({ prefix: "msg:", cursor });
      for (const k of page.keys) {
        if (!isMessageKey(k.name)) continue;
        const m = k.metadata || {};
        if (isExpired(env, k.name, m.at, now)) {
          expired.push(k.name);
          continue;
        }
        items.push({ id: k.name, at: m.at || new Date(keyTime(k.name)).toISOString(), name: String(m.name || ""), subject: String(m.subject || ""), read: !!m.read });
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor && items.length < 2000);
    for (const key of expired.slice(0, LIST_DELETE_MAX)) await env.MESSAGES.delete(key);
    return json(request, env, { items, unread: items.filter((i) => !i.read).length, retentionDays: retentionDays(env) });
  }
  if (!isMessageKey(id)) return notFound(request, env);
  if (request.method === "DELETE") {
    await env.MESSAGES.delete(id);
    return json(request, env, { ok: true });
  }
  if (request.method !== "GET" && request.method !== "PATCH") return json(request, env, { error: "method" }, 405);
  const raw = await env.MESSAGES.get(id);
  if (!raw) return notFound(request, env);
  const record = JSON.parse(raw);
  if (isExpired(env, id, record.at, now)) {
    await env.MESSAGES.delete(id);
    return notFound(request, env);
  }
  if (request.method === "PATCH") {
    const body = await request.json().catch(() => ({}));
    const read = !!body?.read;
    // 変わらないときは書き込まない（KV の無料枠を使わない）．期限は受け付けた時刻から数えたまま（延ばさない）
    if (read !== !!record.read) {
      record.read = read;
      await env.MESSAGES.put(id, JSON.stringify(record), { metadata: summary(record), expiration: expirationOf(env, id, record.at) });
    }
    return json(request, env, { id, read });
  }
  return json(request, env, { ...messageDetail(id, record), expires: new Date(expirationOf(env, id, record.at) * 1000).toISOString() });
}

// ===== ID とパスワードのログイン =====
//
// Cloudflare の KV（保管庫）をもう1つ作り，この Worker に次の名前でつなぐ（Bindings）
//   ACCOUNTS        … アカウント・ログイン中の合言葉（セッション）・操作の記録を入れておく KV
// Settings → Variables and Secrets に次を入れる
//   GITHUB_TOKEN          … 研究室用の GitHub の鍵（Fine-grained personal access token．種類は Secret にする）
//   GITHUB_TOKEN_EXPIRES  … （なくてもよい）その鍵の期限（例：2027-12-24）．近づくとダッシュボードに出る
//   SETUP_CODE            … 最初の管理者を作るときだけ使う合言葉（種類は Secret にする．作ったら消してよい）
//   PBKDF2_ITER           … （なくてもよい）パスワードを混ぜる回数．入れないときは 100000
//
//   /auth/login      … ID とパスワードを確かめ，合言葉（sl_…）を返す
//   /auth/logout     … 合言葉を消す
//   /auth/me         … ログインしている人
//   /auth/password   … 自分のパスワードを変える
//   /auth/setup      … 最初の管理者を作る（管理者が1人もいないときだけ）
//   /accounts        … アカウントの一覧・追加・変更・削除（管理者だけ）
//   /log             … 操作の記録（管理者だけ）
//   /gh/repos/…      … GitHub への読み書きを，研究室用の鍵で代わりに行う（決めた操作だけ）

const HOUR = 60 * 60 * 1000;
const SESSION_IDLE = 8 * HOUR; // 何もしないまま8時間で切れる
const SESSION_MAX = 24 * HOUR; // ログインから最長24時間
const LOCK_AFTER = 5; // 同じ ID で続けて5回間違えたら
const LOCK_SECONDS = 15 * 60; // 15分ロック
const IP_LIMIT = 20; // 同じところ（IP）からは15分に20回まで
const ID_RULE = /^[a-z0-9_-]{3,32}$/;
const ROLES = { admin: "管理者", editor: "編集者" };
// お問い合わせを読めるのは，管理者と「お問い合わせ担当」（inbox）を付けた人だけ
const canReadInbox = (u) => !!u && (u.role === "admin" || u.inbox === true);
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
    metadata: { name: u.name, role: u.role, inbox: !!u.inbox, created: u.created, lastLogin: u.lastLogin || null, mustChange: !!u.mustChange },
  });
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
// 合言葉は sl_<ID>.<乱数>．KV には合言葉そのものではなく，そのハッシュを鍵として置く
const sessionKey = async (id, token) => `sess:${id}:${await sha256(token)}`;
async function newSession(env, id) {
  const token = `sl_${id}.${b64url(randomBytes(32))}`;
  const now = Date.now();
  await env.ACCOUNTS.put(await sessionKey(id, token), JSON.stringify({ created: now, seen: now }), { expirationTtl: SESSION_IDLE / 1000 });
  return token;
}
async function readSession(request, env) {
  const token = bearer(request);
  const m = token.match(/^sl_([a-z0-9_-]{3,32})\.[A-Za-z0-9_-]{43}$/);
  if (!m) return null;
  const key = await sessionKey(m[1], token);
  const raw = await env.ACCOUNTS.get(key);
  if (!raw) return null;
  const s = JSON.parse(raw);
  const now = Date.now();
  const user = await getUser(env, m[1]);
  if (!user || now - s.created > SESSION_MAX || now - s.seen > SESSION_IDLE) {
    await env.ACCOUNTS.delete(key);
    return null;
  }
  // 使うたびに期限を延ばす（書き込みを減らすため，5分に1回だけ）
  if (now - s.seen > 5 * 60 * 1000) {
    s.seen = now;
    const ttl = Math.max(60, Math.floor(Math.min(SESSION_IDLE, SESSION_MAX - (now - s.created)) / 1000));
    await env.ACCOUNTS.put(key, JSON.stringify(s), { expirationTtl: ttl });
  }
  return { user, key };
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
//   admin: 管理者だけ  sessionOnly: ID とパスワードでログインした人だけ  allowMustChange: 仮のパスワードのままでもよい
//   inbox: お問い合わせを読める人だけ（管理者と「お問い合わせ担当」．ID とパスワードでログインした人に限る）
// 切り替えの間は，GitHub でログインした人（リポジトリに保存できる人）も通す（inbox のときは通さない）
const INBOX_ONLY = "お問い合わせは，管理者と「お問い合わせ担当」の人だけが読めます";
async function authorize(request, env, { admin = false, sessionOnly = false, allowMustChange = false, inbox = false } = {}) {
  const token = bearer(request);
  if (!token) return json(request, env, { error: "login", message: "ログインしてください" }, 401);
  if (inbox && !token.startsWith("sl_")) {
    return json(request, env, { error: "forbidden", message: `${INBOX_ONLY}．ログインIDとパスワードでログインしてください` }, 403);
  }
  if (token.startsWith("sl_")) {
    if (!env.ACCOUNTS) return json(request, env, { error: "not_configured", message: "ログインの準備（ACCOUNTS）がまだです" }, 501);
    const s = await readSession(request, env);
    if (!s) return json(request, env, { error: "login", message: "ログインの期限が切れました．もう一度ログインしてください" }, 401);
    if (s.user.mustChange && !allowMustChange) return json(request, env, { error: "must_change", message: "先にパスワードを変えてください" }, 403);
    if (admin && s.user.role !== "admin") return json(request, env, { error: "forbidden", message: "管理者だけが使えます" }, 403);
    if (inbox && !canReadInbox(s.user)) return json(request, env, { error: "forbidden", message: INBOX_ONLY }, 403);
    return s;
  }
  if (admin || sessionOnly || !env.GITHUB_CLIENT_ID) return json(request, env, { error: "login", message: "ログインIDとパスワードでログインしてください" }, 401);
  if (!(await canEdit(token, env))) return json(request, env, { error: "forbidden", message: "この操作をする権限がありません" }, 403);
  return { user: null };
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

// 同じところ（IP）からの失敗の回数
const ipKey = async (request) => `ipfail:${(await sha256(request.headers.get("cf-connecting-ip") || "")).slice(0, 32)}`;
async function tooManyFromIp(request, env) {
  return (Number(await env.ACCOUNTS.get(await ipKey(request))) || 0) >= IP_LIMIT;
}
async function countIpFailure(request, env) {
  const key = await ipKey(request);
  const n = (Number(await env.ACCOUNTS.get(key)) || 0) + 1;
  await env.ACCOUNTS.put(key, String(n), { expirationTtl: LOCK_SECONDS });
}
const tooMany = (request, env) =>
  json(request, env, { error: "too_many", message: "失敗が続いたため，しばらく受け付けません．15分ほどたってからもう一度試してください" }, 429);

// ===== 操作の記録 =====
const LOG_DAYS = 365;
async function writeLog(env, who, action, detail = "") {
  const now = Date.now();
  const key = `log:${String(9999999999999 - now).padStart(13, "0")}:${hex(randomBytes(4))}`;
  await env.ACCOUNTS.put(key, "", {
    expirationTtl: LOG_DAYS * 24 * 3600,
    metadata: { at: new Date(now).toISOString(), who: String(who).slice(0, 40), action, detail: String(detail).slice(0, 120) },
  });
}

// ===== /auth/… =====
async function auth(request, url, env) {
  if (request.method === "OPTIONS") return preflight(request, env);
  if (!env.ACCOUNTS) return json(request, env, { error: "not_configured", message: "ID とパスワードのログインの準備（ACCOUNTS）がまだです" }, 501);
  if (request.method !== "GET" && !originOk(request, env)) return json(request, env, { error: "origin", message: "この画面からは使えません" }, 403);
  const path = url.pathname;

  if (path === "/auth/login" && request.method === "POST") return passwordLogin(request, env);
  if (path === "/auth/setup" && request.method === "GET") {
    return json(request, env, { needed: !!env.SETUP_CODE && (await adminCount(env)) === 0 });
  }
  if (path === "/auth/setup" && request.method === "POST") return setup(request, env);
  if (path === "/auth/logout" && request.method === "POST") {
    const s = await readSession(request, env);
    if (s) {
      await env.ACCOUNTS.delete(s.key);
      await writeLog(env, s.user.id, "logout");
    }
    return json(request, env, { ok: true });
  }
  if (path === "/auth/me" && request.method === "GET") {
    const who = await authorize(request, env, { sessionOnly: true, allowMustChange: true });
    if (who instanceof Response) return who;
    return json(request, env, { user: publicUser(who.user), githubTokenExpires: env.GITHUB_TOKEN_EXPIRES || null });
  }
  if (path === "/auth/password" && request.method === "POST") return changePassword(request, env);
  return json(request, env, { error: "not_found", message: "見つかりません" }, 404);
}

async function passwordLogin(request, env) {
  if (await tooManyFromIp(request, env)) return tooMany(request, env);
  const body = await readBody(request);
  if (!body) return json(request, env, { error: "bad_request", message: "ログインIDとパスワードを入れてください" }, 400);
  const id = String(body.id || "").trim().toLowerCase().slice(0, 64);
  const password = String(body.password || "");
  const lockKey = `lock:${id}`;
  const fails = Number(await env.ACCOUNTS.get(lockKey)) || 0;
  if (fails >= LOCK_AFTER) {
    return json(request, env, { error: "locked", message: "このログインIDは，失敗が続いたため15分ほどロックしています．急ぐときは管理者に解いてもらってください" }, 429);
  }
  const user = await getUser(env, id);
  // ID がないときも同じだけ時間をかけ，ID があるかどうかを見分けられないようにする
  const ok = user ? await checkPassword(user, password) : (await hashPassword(password, "no-such-user", iterations(env)), false);
  if (!ok) {
    await env.ACCOUNTS.put(lockKey, String(fails + 1), { expirationTtl: LOCK_SECONDS });
    await countIpFailure(request, env);
    await writeLog(env, id || "（空）", "login_fail");
    return json(request, env, { error: "wrong", message: "ログインIDかパスワードが違います" }, 401);
  }
  if (fails) await env.ACCOUNTS.delete(lockKey);
  user.lastLogin = new Date().toISOString();
  // 混ぜる回数を変えたときは，ログインしたときに作り直す
  if (user.iter !== iterations(env)) Object.assign(user, await makeHash(password, env));
  await putUser(env, user);
  const token = await newSession(env, id);
  await writeLog(env, id, "login");
  return json(request, env, { token, user: publicUser(user) });
}

async function setup(request, env) {
  if (!env.SETUP_CODE) return json(request, env, { error: "not_configured", message: "最初の設定は使えません（SETUP_CODE が入っていません）" }, 403);
  if (await tooManyFromIp(request, env)) return tooMany(request, env);
  if ((await adminCount(env)) > 0) return json(request, env, { error: "exists", message: "管理者はもういます．ログインしてください" }, 409);
  const body = await readBody(request);
  if (!body) return json(request, env, { error: "bad_request", message: "入力が読めませんでした" }, 400);
  if (!sameText(await sha256(String(body.code || "")), await sha256(env.SETUP_CODE))) {
    await countIpFailure(request, env);
    await writeLog(env, "（最初の設定）", "setup_fail");
    return json(request, env, { error: "wrong_code", message: "最初の設定の合言葉（SETUP_CODE）が違います" }, 401);
  }
  const id = String(body.id || "").trim().toLowerCase();
  const name = String(body.name || "").trim();
  const problem = !ID_RULE.test(id)
    ? "ログインIDは半角の英小文字・数字・「-」「_」で3〜32文字にしてください"
    : nameProblem(name) || passwordProblem(String(body.password || ""), id);
  if (problem) return json(request, env, { error: "invalid", message: problem }, 400);
  const user = { id, name, role: "admin", created: new Date().toISOString(), lastLogin: new Date().toISOString(), mustChange: false, ...(await makeHash(String(body.password), env)) };
  await putUser(env, user);
  await writeLog(env, id, "setup", `${name}（管理者）`);
  return json(request, env, { token: await newSession(env, id), user: publicUser(user) });
}

async function changePassword(request, env) {
  const who = await authorize(request, env, { sessionOnly: true, allowMustChange: true });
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
  return json(request, env, { token: await newSession(env, user.id), user: publicUser(user) });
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
      const items = await Promise.all(
        users.map(async (u) => ({ ...u, inbox: !!u.inbox, locked: (Number(await env.ACCOUNTS.get(`lock:${u.id}`)) || 0) >= LOCK_AFTER }))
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
      const user = { id, name, role, inbox, created: new Date().toISOString(), lastLogin: null, mustChange: true, ...(await makeHash(password, env)) };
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
    let password = null;
    if (body.resetPassword) {
      password = tempPassword();
      Object.assign(user, await makeHash(password, env), { mustChange: true });
      await deleteSessions(env, id);
      changes.push("仮のパスワードを出し直し");
    }
    if (body.unlock) {
      await env.ACCOUNTS.delete(`lock:${id}`);
      changes.push("ロックを解除");
    }
    await putUser(env, user);
    if (changes.length) await writeLog(env, me, "account_update", `${id}：${changes.join("，")}`);
    return json(request, env, { user: publicUser(user), password });
  }
  if (request.method === "DELETE") {
    if (id === me) return json(request, env, { error: "self", message: "自分のアカウントは削除できません．ほかの管理者に頼んでください" }, 400);
    if (await lastAdmin()) return json(request, env, { error: "last_admin", message: "管理者が1人もいなくなるので，削除できません" }, 400);
    await env.ACCOUNTS.delete(`user:${id}`);
    await env.ACCOUNTS.delete(`lock:${id}`);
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

async function githubProxy(request, url, env) {
  if (request.method === "OPTIONS") return preflight(request, env);
  if (!originOk(request, env)) return json(request, env, { error: "origin", message: "この画面からは使えません" }, 403);
  const who = await authorize(request, env, { sessionOnly: true });
  if (who instanceof Response) return who;
  if (!env.GITHUB_TOKEN) return json(request, env, { error: "not_configured", message: "GitHub に保存する鍵（GITHUB_TOKEN）がまだ入っていません" }, 501);

  const repo = env.GITHUB_REPO || "pyonp4/shigei-lab";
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
        author: { name: who.user.name, email: `${who.user.id}@users.shigei-lab.invalid`, date: new Date().toISOString() },
      };
    }
    if (rest.startsWith("git/refs/")) data = { sha: String(data.sha || ""), force: false };
    body = JSON.stringify(data);
  }

  const res = await fetch(`https://api.github.com/repos/${repo}/${rest}${url.search}`, {
    method: request.method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "user-agent": "shigei-lab-admin",
      "x-github-api-version": "2022-11-28",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body,
  });
  if (res.status === 401) {
    return json(request, env, { error: "github_token", message: "研究室用の GitHub の鍵が切れているか間違っています．管理者に GITHUB_TOKEN を入れ直してもらってください" }, 502);
  }
  if (res.ok && rest === "git/commits") await writeLog(env, who.user.id, "save", message.split("\n")[0]);
  return new Response(res.body, {
    status: res.status,
    headers: { "content-type": res.headers.get("content-type") || "application/json", "cache-control": "no-store", ...corsHeaders(request, env) },
  });
}
