// worker.js の /contact（お問い合わせの受け付け）・/messages（読める人と保管期間）・自動の片付けを確かめるテスト
//   node --test auth-worker/worker.test.mjs
// Cloudflare に送る代わりに fetch を差し替え，KV（MESSAGES）も書き込みを数えるだけの偽物にする
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker, { ContactQuota } from "./worker.js";

const ORIGIN = "https://pyonp4.github.io";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

// 書き込み（put）を記録する KV の偽物．期限（expiration）と metadata も覚え，list はキーの順に返す
function fakeKV() {
  const store = new Map();
  const puts = [];
  const deletes = [];
  return {
    puts,
    deletes,
    store,
    putOptions: new Map(),
    async get(key) {
      return store.has(key) ? store.get(key).value : null;
    },
    async put(key, value, options = {}) {
      if (options.expiration !== undefined && options.expiration * 1000 < Date.now() + 60 * 1000) throw new Error("expiration too soon");
      puts.push(key);
      this.putOptions.set(key, options);
      store.set(key, { value, metadata: options.metadata, expiration: options.expiration });
    },
    async delete(key) {
      deletes.push(key);
      store.delete(key);
    },
    async list({ prefix = "", cursor } = {}) {
      const names = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = Number(cursor || 0);
      const page = names.slice(start, start + 1000);
      const done = start + 1000 >= names.length;
      return {
        keys: page.map((name) => ({ name, metadata: store.get(name).metadata, expiration: store.get(name).expiration })),
        list_complete: done,
        cursor: done ? undefined : String(start + 1000),
      };
    },
  };
}

// 頻度制限（Rate Limiting）の偽物．キーごとに回数を数え，limit 回を超えたら断る（時間はたたない）
function fakeLimiter(limit) {
  const counts = new Map();
  return {
    counts,
    broken: false,
    async limit({ key }) {
      if (this.broken) throw new Error("rate limit unavailable");
      const n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      return { success: n <= limit };
    },
  };
}

// Durable Object の SQLite（ctx.storage.sql）を Node の SQLite で置き換える
function fakeStorage(db = new DatabaseSync(":memory:")) {
  return {
    db,
    sql: {
      exec(query, ...params) {
        const stmt = db.prepare(query);
        const rows = /^\s*select/i.test(query) ? stmt.all(...params) : (stmt.run(...params), []);
        return { toArray: () => rows };
      },
    },
    transactionSync(fn) {
      db.exec("BEGIN");
      try {
        const r = fn();
        db.exec("COMMIT");
        return r;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

// CONTACT_QUOTA の偽物．本物の ContactQuota を1つだけ作って，そこへ送る
function fakeQuotaNamespace(storage = fakeStorage()) {
  const ns = {
    storage,
    broken: false,
    object: new ContactQuota({ storage }),
    idFromName: (name) => name,
    get: (id) => ({
      fetch: async (url, init) => {
        assert.equal(id, "site", "サイト全体で1つの Durable Object を使う");
        if (ns.broken) throw new Error("durable object unavailable");
        return ns.object.fetch(new Request(url, init));
      },
    }),
  };
  return ns;
}

let env;
let logs; // console.log に出したもの（Workers Logs に残るもの）
const realLog = console.log;
let siteverify; // Siteverify の代わりに返すもの（関数なら呼んだ結果）
let siteverifyCalls;
const realFetch = globalThis.fetch;

beforeEach(() => {
  env = {
    ALLOWED_RETURN: `${ORIGIN}/shigei-lab/admin/`,
    MESSAGES: fakeKV(),
    TURNSTILE_SECRET_KEY: "secret-for-test",
    CONTACT_TRY: fakeLimiter(5),
    CONTACT_SEND: fakeLimiter(1),
    CONTACT_QUOTA: fakeQuotaNamespace(),
  };
  siteverify = { success: true, hostname: "pyonp4.github.io", action: "contact", "error-codes": [] };
  siteverifyCalls = [];
  logs = [];
  console.log = (...args) => logs.push(args.join(" "));
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), SITEVERIFY, "Siteverify 以外には送らない");
    siteverifyCalls.push(Object.fromEntries(init.body));
    const r = typeof siteverify === "function" ? await siteverify() : siteverify;
    return r instanceof Response ? r : Response.json(r);
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.log = realLog;
});

const goodBody = (extra = {}) => ({
  name: "鹿児島 太郎",
  email: "taro@example.com",
  subject: "見学の相談",
  message: "研究室を見学したいです．\n日程を教えてください．",
  website: "",
  elapsed: 10000,
  lang: "ja",
  page: "/shigei-lab/contact.html",
  token: "token-from-turnstile",
  ...extra,
});

async function send(body, { origin = ORIGIN, raw, ip = "203.0.113.1" } = {}) {
  const res = await worker.fetch(
    new Request("https://shigei-lab-auth.example.workers.dev/contact", {
      method: "POST",
      headers: { origin, "content-type": "application/json", "cf-connecting-ip": ip },
      body: raw ?? JSON.stringify(body),
    }),
    env
  );
  return { status: res.status, data: await res.json(), retryAfter: res.headers.get("retry-after") };
}

const messagePuts = () => env.MESSAGES.puts.filter((k) => k.startsWith("msg:"));

test("正しい内容とトークンなら保存する", async () => {
  const { status, data } = await send(goodBody());
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(messagePuts().length, 1);
  assert.equal(siteverifyCalls.length, 1);
  assert.equal(siteverifyCalls[0].secret, "secret-for-test");
  assert.equal(siteverifyCalls[0].response, "token-from-turnstile");
  assert.equal(siteverifyCalls[0].remoteip, "203.0.113.1");
});

// ここから下は，どれも KV に1回も書き込まないこと（送信回数の制限の記録も含む）を確かめる
const rejects = [
  ["トークンなし", () => send(goodBody({ token: undefined })), 403, "captcha", false],
  ["トークンが空", () => send(goodBody({ token: "" })), 403, "captcha", false],
  ["トークンが文字列でない", () => send(goodBody({ token: { a: 1 } })), 403, "captcha", false],
  ["トークンが長すぎる", () => send(goodBody({ token: "x".repeat(2049) })), 403, "captcha", false],
  ["不正なトークン", () => ((siteverify = { success: false, "error-codes": ["invalid-input-response"] }), send(goodBody())), 403, "captcha", true],
  ["期限切れ・使用済みのトークン", () => ((siteverify = { success: false, "error-codes": ["timeout-or-duplicate"] }), send(goodBody())), 403, "captcha", true],
  ["ほかのホスト名で作られたトークン", () => ((siteverify = { ...siteverify, hostname: "evil.example" }), send(goodBody())), 403, "captcha", true],
  ["ホスト名がない", () => ((siteverify = { ...siteverify, hostname: undefined }), send(goodBody())), 403, "captcha", true],
  ["ほかの用途（action）のトークン", () => ((siteverify = { ...siteverify, action: "login" }), send(goodBody())), 403, "captcha", true],
  ["action がない", () => ((siteverify = { ...siteverify, action: undefined }), send(goodBody())), 403, "captcha", true],
  [
    "本番ではテスト用キーの結果を通さない",
    () => ((siteverify = { success: true, hostname: "example.com", "error-codes": [], metadata: { result_with_testing_key: true } }), send(goodBody())),
    403,
    "captcha",
    true,
  ],
  ["Siteverify が 500 を返す", () => ((siteverify = new Response("error", { status: 500 })), send(goodBody())), 502, "captcha_unavailable", true],
  ["Siteverify に届かない", () => ((siteverify = () => Promise.reject(new TypeError("fetch failed"))), send(goodBody())), 502, "captcha_unavailable", true],
  ["Siteverify が時間切れ", () => ((siteverify = () => Promise.reject(new DOMException("timeout", "TimeoutError"))), send(goodBody())), 502, "captcha_unavailable", true],
  ["Siteverify が JSON でないものを返す", () => ((siteverify = new Response("<html>", { status: 200 })), send(goodBody())), 502, "captcha_unavailable", true],
  ["Secret key が違う", () => ((siteverify = { success: false, "error-codes": ["invalid-input-secret"] }), send(goodBody())), 502, "captcha_unavailable", true],
  ["Siteverify の内部エラー", () => ((siteverify = { success: false, "error-codes": ["internal-error"] }), send(goodBody())), 502, "captcha_unavailable", true],
  ["Secret key が設定されていない", () => (delete env.TURNSTILE_SECRET_KEY, send(goodBody())), 501, "not_configured", false],
  ["試みの頻度制限（CONTACT_TRY）がつながっていない", () => (delete env.CONTACT_TRY, send(goodBody())), 501, "not_configured", false],
  ["送信の頻度制限（CONTACT_SEND）がつながっていない", () => (delete env.CONTACT_SEND, send(goodBody())), 501, "not_configured", false],
  ["1日の受付枠（CONTACT_QUOTA）がつながっていない", () => (delete env.CONTACT_QUOTA, send(goodBody())), 501, "not_configured", false],
  ["試みの頻度制限が動かない", () => ((env.CONTACT_TRY.broken = true), send(goodBody())), 503, "unavailable", false],
  ["送信の頻度制限が動かない", () => ((env.CONTACT_SEND.broken = true), send(goodBody())), 503, "unavailable", true],
  ["1日の受付枠が動かない", () => ((env.CONTACT_QUOTA.broken = true), send(goodBody())), 503, "unavailable", true],
  ["名前が空", () => send(goodBody({ name: "  " })), 400, "invalid", false],
  ["名前が長すぎる", () => send(goodBody({ name: "あ".repeat(101) })), 400, "invalid", false],
  ["名前に改行", () => send(goodBody({ name: "太郎\n件名: 偽物" })), 400, "invalid", false],
  ["件名に制御文字", () => send(goodBody({ subject: "相談\u0000" })), 400, "invalid", false],
  ["本文に制御文字", () => send(goodBody({ message: "こんにちは\u0007" })), 400, "invalid", false],
  ["本文が長すぎる", () => send(goodBody({ message: "あ".repeat(5001) })), 400, "invalid", false],
  ["メールアドレスの形が違う", () => send(goodBody({ email: "taro@example" })), 400, "invalid", false],
  ["メールアドレスに改行", () => send(goodBody({ email: "taro@example.com\nBcc: x@example.com" })), 400, "invalid", false],
  ["欄が配列", () => send(goodBody({ name: ["太郎"] })), 400, "invalid", false],
  ["欄が数", () => send(goodBody({ subject: 123 })), 400, "invalid", false],
  ["本文が null", () => send(null), 400, "bad_request", false],
  ["本文が配列", () => send([goodBody()]), 400, "bad_request", false],
  ["JSON でない", () => send(null, { raw: "name=taro" }), 400, "bad_request", false],
  ["ほかのサイトのページから", () => send(goodBody(), { origin: "https://evil.example" }), 403, "origin", false],
];

for (const [name, run, status, error, verified] of rejects) {
  test(`保存しない：${name}`, async () => {
    const res = await run();
    assert.equal(res.status, status);
    assert.equal(res.data.error, error);
    assert.equal(siteverifyCalls.length, verified ? 1 : 0, verified ? "Siteverify で確かめる" : "Siteverify まで進まない");
    assert.deepEqual(env.MESSAGES.puts, [], "KV に書き込まない");
  });
}

test("ロボット用の隠し欄に何か入っていたら，受け取ったふりをして保存しない", async () => {
  const { status, data } = await send(goodBody({ website: "https://spam.example" }));
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(siteverifyCalls.length, 0);
  assert.deepEqual(env.MESSAGES.puts, []);
});

test("開いてすぐ送られたもの・経過時間がないものも，保存しない", async () => {
  for (const elapsed of [500, undefined, "abc"]) {
    const { status } = await send(goodBody({ elapsed }));
    assert.equal(status, 200);
  }
  assert.equal(siteverifyCalls.length, 0);
  assert.deepEqual(env.MESSAGES.puts, []);
});

test("TURNSTILE_ALLOW_TEST_KEYS=1 のときだけ，テスト用キーの結果を通す（手元で試すとき）", async () => {
  env.TURNSTILE_ALLOW_TEST_KEYS = "1";
  siteverify = { success: true, hostname: "example.com", "error-codes": [], metadata: { result_with_testing_key: true } };
  const { status } = await send(goodBody());
  assert.equal(status, 200);
  assert.equal(messagePuts().length, 1);
});

test("TURNSTILE_HOSTNAMES で許可するホスト名を変えられる", async () => {
  env.TURNSTILE_HOSTNAMES = "lab.example.ac.jp, pyonp4.github.io";
  siteverify = { ...siteverify, hostname: "lab.example.ac.jp" };
  assert.equal((await send(goodBody())).status, 200);
  assert.equal(messagePuts().length, 1);
});

test("受け付けたときの KV への書き込みは，本文の1回だけ（頻度制限の記録は KV に書かない）", async () => {
  assert.equal((await send(goodBody())).status, 200);
  assert.equal(env.MESSAGES.puts.length, 1);
  assert.equal(messagePuts().length, 1);
});

test("同じ送信元から続けて送られたもの（確認に通ったもの）は 429 にし，2件目は保存しない", async () => {
  assert.equal((await send(goodBody({ token: "t1" }))).status, 200);
  const second = await send(goodBody({ token: "t2" }));
  assert.equal(second.status, 429);
  assert.equal(second.data.error, "too_many");
  assert.equal(second.data.retryAfter, 60);
  assert.equal(second.retryAfter, "60");
  assert.equal(messagePuts().length, 1);
  // ほかの送信元からは送れる
  assert.equal((await send(goodBody({ token: "t3" }), { ip: "198.51.100.7" })).status, 200);
  assert.equal(messagePuts().length, 2);
});

test("同じ送信元からの試みは 1分に5回まで．6回目は Siteverify も KV も使わずに 429 にする", async () => {
  for (let i = 0; i < 5; i++) await send(goodBody({ name: "" }));
  const calls = siteverifyCalls.length;
  const sixth = await send(goodBody());
  assert.equal(sixth.status, 429);
  assert.equal(sixth.data.error, "too_many");
  assert.equal(siteverifyCalls.length, calls, "Siteverify まで進まない");
  assert.deepEqual(env.MESSAGES.puts, []);
});

test("制限が解けたら（新しい1分になったら）また送れる", async () => {
  assert.equal((await send(goodBody({ token: "t1" }))).status, 200);
  assert.equal((await send(goodBody({ token: "t2" }))).status, 429);
  env.CONTACT_SEND.counts.clear(); // 1分たったことにする
  env.CONTACT_TRY.counts.clear();
  assert.equal((await send(goodBody({ token: "t3" }))).status, 200);
  assert.equal(messagePuts().length, 2);
});

test("サイト全体で 1日の上限（CONTACT_DAILY_LIMIT）を超えたら，別の送信元からでも 429 にして保存しない", async () => {
  env.CONTACT_DAILY_LIMIT = "2";
  assert.equal((await send(goodBody({ token: "a" }), { ip: "192.0.2.1" })).status, 200);
  assert.equal((await send(goodBody({ token: "b" }), { ip: "192.0.2.2" })).status, 200);
  const third = await send(goodBody({ token: "c" }), { ip: "192.0.2.3" });
  assert.equal(third.status, 429);
  assert.equal(third.data.error, "daily_limit");
  assert.match(third.data.resetAt, /T00:00:00\.000Z$/, "UTC の0時（日本時間の9時）に再開する");
  assert.ok(Number(third.retryAfter) >= 1 && Number(third.retryAfter) <= 86400);
  assert.equal(messagePuts().length, 2);
});

test("CONTACT_DAILY_LIMIT がないか，おかしな値なら 100件", async () => {
  for (const v of [undefined, "", "abc", "0", "-5", "1.5"]) {
    env.CONTACT_DAILY_LIMIT = v;
    env.CONTACT_QUOTA = fakeQuotaNamespace();
    const db = env.CONTACT_QUOTA.storage.db;
    db.exec("CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, used INTEGER NOT NULL)");
    db.prepare("INSERT INTO days (day, used) VALUES (?, 99)").run(new Date().toISOString().slice(0, 10));
    assert.equal((await send(goodBody({ token: `ok-${v}` }), { ip: `10.0.0.${String(v).length}` })).status, 200, `${v}：100件目は受け付ける`);
    env.CONTACT_SEND.counts.clear();
    assert.equal((await send(goodBody({ token: `ng-${v}` }), { ip: `10.1.0.${String(v).length}` })).status, 429, `${v}：101件目は断る`);
  }
});

test("同じトークンを2回使ったものは，別の送信元からでも断る", async () => {
  assert.equal((await send(goodBody({ token: "same" }), { ip: "192.0.2.1" })).status, 200);
  const again = await send(goodBody({ token: "same" }), { ip: "192.0.2.2" });
  assert.equal(again.status, 403);
  assert.equal(again.data.error, "captcha");
  assert.equal(messagePuts().length, 1);
});

test("同時にたくさん送られても，受け付けるのは上限まで", async () => {
  env.CONTACT_DAILY_LIMIT = "3";
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => send(goodBody({ token: `p${i}` }), { ip: `192.0.2.${i + 10}` })));
  assert.equal(results.filter((r) => r.status === 200).length, 3);
  assert.equal(results.filter((r) => r.status === 429).length, 7);
  assert.equal(messagePuts().length, 3);
});

test("同じトークンで同時に送られても，受け付けるのは1件だけ", async () => {
  const results = await Promise.all(Array.from({ length: 5 }, (_, i) => send(goodBody({ token: "dup" }), { ip: `192.0.2.${i + 30}` })));
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(messagePuts().length, 1);
});

test("KV への保存に失敗しても，とった枠は戻さない", async () => {
  env.CONTACT_DAILY_LIMIT = "1";
  env.MESSAGES.put = async () => {
    throw new Error("KV write failed");
  };
  const failed = await send(goodBody({ token: "x1" }));
  assert.equal(failed.status, 503, "保存できないときは 503 にして，サイトでメールを案内する");
  assert.equal(failed.data.error, "unavailable");
  env.MESSAGES = fakeKV();
  const retry = await send(goodBody({ token: "x2" }), { ip: "192.0.2.99" });
  assert.equal(retry.status, 429);
  assert.equal(retry.data.error, "daily_limit");
});

test("ContactQuota：日付（UTC）が変わると受付を再開し，古いトークンの記録は消す", () => {
  const storage = fakeStorage();
  const quota = new ContactQuota({ storage });
  const h = (c) => c.repeat(64);
  const day1 = Date.parse("2026-12-24T14:59:00Z"); // 日本時間 23:59
  assert.equal(quota.reserve(1, h("a"), day1).ok, true);
  const full = quota.reserve(1, h("b"), day1 + 1000);
  assert.equal(full.ok, false);
  assert.equal(full.reason, "full");
  assert.equal(full.resetAt, Date.parse("2026-12-25T00:00:00Z"));
  assert.equal(quota.reserve(5, h("a"), day1 + 5 * 60 * 1000).reason, "reused", "10分以内の同じトークンは断る");
  assert.equal(quota.reserve(1, h("c"), Date.parse("2026-12-25T00:00:01Z")).ok, true, "日本時間の9時を過ぎたら受け付ける");
  const later = Date.parse("2026-12-25T00:05:00Z"); // a・b は切れている，c はまだ切れていない
  quota.reserve(5, h("d"), later);
  const tokens = storage.db.prepare("SELECT hash FROM tokens").all().map((r) => r.hash[0]);
  assert.deepEqual(tokens.sort(), ["c", "d"], "期限の切れたトークンは消す");
});

test("ContactQuota：作り直しても（Worker が入れ替わっても）その日の件数を覚えている", () => {
  const storage = fakeStorage();
  const now = Date.parse("2026-12-24T03:00:00Z");
  assert.equal(new ContactQuota({ storage }).reserve(2, "1".repeat(64), now).ok, true);
  assert.equal(new ContactQuota({ storage }).reserve(2, "2".repeat(64), now).ok, true);
  assert.equal(new ContactQuota({ storage }).reserve(2, "3".repeat(64), now).reason, "full");
});

test("ContactQuota：おかしな頼み方は断る", async () => {
  const quota = new ContactQuota({ storage: fakeStorage() });
  const post = (body) => quota.fetch(new Request("https://contact-quota/reserve", { method: "POST", body: JSON.stringify(body) }));
  assert.equal((await post({ limit: 0, token: "a".repeat(64) })).status, 400);
  assert.equal((await post({ limit: 3, token: "short" })).status, 400);
  assert.equal((await quota.fetch(new Request("https://contact-quota/other", { method: "POST" }))).status, 404);
});

test("保存する内容は，送られた欄だけ（トークンは保存しない）", async () => {
  await send(goodBody({ extra: "x", lang: "fr", page: 42 }));
  const key = messagePuts()[0];
  const saved = JSON.parse(await env.MESSAGES.get(key));
  assert.deepEqual(Object.keys(saved).sort(), ["at", "email", "lang", "message", "name", "page", "read", "subject"]);
  assert.equal(saved.lang, "ja");
  assert.equal(saved.page, "");
});

// ===== Workers Logs に残す記録 =====
const lastLog = () => JSON.parse(logs.at(-1));

test("記録：理由ごとに1行ずつ残す", async () => {
  const cases = [
    [() => send(goodBody({ token: "ok1" })), "accepted", 200],
    [() => send(goodBody({ name: "" }), { ip: "192.0.2.50" }), "invalid", 400],
    [() => send(goodBody({ website: "x" }), { ip: "192.0.2.51" }), "honeypot", 200],
    [() => send(goodBody({ elapsed: 10 }), { ip: "192.0.2.52" }), "too_fast", 200],
    [() => ((siteverify = { success: false, "error-codes": ["invalid-input-response"] }), send(goodBody({ token: "bad" }), { ip: "192.0.2.53" })), "captcha", 403],
    [() => ((siteverify = new Response("x", { status: 500 })), send(goodBody({ token: "t" }), { ip: "192.0.2.54" })), "captcha_unavailable", 502],
    [() => send(null, { raw: "x", ip: "192.0.2.55" }), "bad_request", 400],
    [() => send(goodBody(), { origin: "https://evil.example", ip: "192.0.2.56" }), "origin", 403],
  ];
  for (const [run, result, status] of cases) {
    siteverify = { success: true, hostname: "pyonp4.github.io", action: "contact", "error-codes": [] };
    const before = logs.length;
    const res = await run();
    assert.equal(res.status, status, result);
    assert.equal(logs.length, before + 1, `${result}：1行だけ残す`);
    const line = lastLog();
    assert.equal(line.event, "contact");
    assert.equal(line.result, result);
    assert.equal(line.status, status);
  }
});

test("記録：受け付けたときは，その日の件数と上限も残す", async () => {
  env.CONTACT_DAILY_LIMIT = "50";
  await send(goodBody({ token: "c1" }));
  assert.deepEqual(lastLog(), { event: "contact", result: "accepted", status: 200, used: 1, limit: 50 });
});

test("記録：入力の誤りは，どの欄かだけを残す", async () => {
  await send(goodBody({ email: "bad", message: "" }));
  assert.deepEqual(lastLog().fields, ["message", "email"]);
});

test("記録：頻度制限・1日の上限・トークンの再利用・仕組みの故障・保存の失敗を区別する", async () => {
  await send(goodBody({ token: "r1" }));
  await send(goodBody({ token: "r2" }));
  assert.equal(lastLog().result, "rate_send");

  for (let i = 0; i < 5; i++) await send(goodBody({ name: "" }), { ip: "192.0.2.60" });
  await send(goodBody(), { ip: "192.0.2.60" });
  assert.equal(lastLog().result, "rate_try");

  await send(goodBody({ token: "r1" }), { ip: "192.0.2.61" });
  assert.equal(lastLog().result, "token_reused");

  env.CONTACT_DAILY_LIMIT = "1";
  await send(goodBody({ token: "r3" }), { ip: "192.0.2.62" });
  assert.equal(lastLog().result, "daily_limit");
  assert.equal(lastLog().used, 1);
  env.CONTACT_DAILY_LIMIT = "100";

  env.CONTACT_TRY.broken = true;
  await send(goodBody({ token: "r4" }), { ip: "192.0.2.63" });
  assert.equal(lastLog().result, "limit_unavailable");
  env.CONTACT_TRY.broken = false;

  env.CONTACT_QUOTA.broken = true;
  await send(goodBody({ token: "r5" }), { ip: "192.0.2.64" });
  assert.equal(lastLog().result, "quota_unavailable");
  env.CONTACT_QUOTA.broken = false;

  env.MESSAGES.put = async () => {
    throw new Error("KV put failed: free limit");
  };
  const res = await send(goodBody({ token: "r6" }), { ip: "192.0.2.65" });
  assert.equal(res.status, 503);
  assert.equal(lastLog().result, "save_failed");
});

test("記録：名前・メールアドレス・本文・トークン・IP アドレス・Secret は残さない", async () => {
  const secretish = goodBody({ name: "秘密 花子", email: "hanako-secret@example.com", subject: "件名ひみつ", message: "本文ひみつ", token: "token-secret-123" });
  await send(secretish, { ip: "203.0.113.77" });
  await send({ ...secretish, email: "bad" }, { ip: "203.0.113.78" });
  siteverify = { success: false, "error-codes": ["invalid-input-response"] };
  await send({ ...secretish, token: "token-secret-456" }, { ip: "203.0.113.79" });
  const all = logs.join("\n");
  for (const s of ["秘密 花子", "hanako-secret", "件名ひみつ", "本文ひみつ", "token-secret", "203.0.113.7", "secret-for-test"]) {
    assert.ok(!all.includes(s), `記録に「${s}」が入っていない`);
  }
  assert.equal(logs.length, 3);
});

test("記録：お問い合わせ以外（ログインなど）や OPTIONS では残さない", async () => {
  await worker.fetch(new Request("https://w.example/contact", { method: "OPTIONS", headers: { origin: ORIGIN } }), env);
  await worker.fetch(new Request("https://w.example/"), env);
  assert.equal(logs.length, 0);
});

// ===== お問い合わせの保管期間 =====
const DAY_MS = 24 * 60 * 60 * 1000;
const keyAt = (ms, n = 0) => `msg:${String(9999999999999 - ms).padStart(13, "0")}:${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
// 古いお問い合わせ（期限なしで入っていたもの）を KV に直に入れる
function oldMessage(kv, ms, n = 0, { withExpiration = false, metadata = true } = {}) {
  const key = keyAt(ms, n);
  const record = { name: "古い 太郎", email: "old@example.com", subject: "前の相談", message: "本文", at: new Date(ms).toISOString(), lang: "ja", page: "/x", read: false };
  kv.store.set(key, {
    value: JSON.stringify(record),
    metadata: metadata ? { at: record.at, name: record.name, subject: record.subject, read: false } : undefined,
    expiration: withExpiration ? Math.floor((ms + 180 * DAY_MS) / 1000) : undefined,
  });
  return key;
}

test("保管期間：受け付けたものには，受け付けた時刻から180日の期限を付ける", async () => {
  const before = Date.now();
  await send(goodBody());
  const key = messagePuts()[0];
  const { expiration } = env.MESSAGES.putOptions.get(key);
  const at = Date.parse(JSON.parse(await env.MESSAGES.get(key)).at);
  assert.ok(at >= before);
  assert.equal(expiration, Math.floor((at + 180 * DAY_MS) / 1000));
});

test("保管期間：CONTACT_RETENTION_DAYS で変えられる．おかしな値なら180日", async () => {
  const days = async (v, token) => {
    env.CONTACT_RETENTION_DAYS = v;
    env.CONTACT_SEND.counts.clear();
    await send(goodBody({ token }));
    const key = messagePuts().at(-1);
    const at = Date.parse(JSON.parse(await env.MESSAGES.get(key)).at);
    return (env.MESSAGES.putOptions.get(key).expiration * 1000 - at) / DAY_MS;
  };
  assert.ok(Math.abs((await days("30", "a")) - 30) < 0.001);
  assert.ok(Math.abs((await days("730", "b")) - 730) < 0.001);
  for (const [i, v] of ["29", "731", "abc", "", "90.5"].entries()) assert.ok(Math.abs((await days(v, `c${i}`)) - 180) < 0.001, `${v} は180日`);
});

// ===== ログインした人を作る（KV に直に入れる） =====
async function sha256hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function loginAs(id, role, { inbox, mustChange = false } = {}) {
  env.ACCOUNTS ||= fakeKV();
  const user = { id, name: `${id} さん`, role, created: "2026-01-01T00:00:00Z", mustChange, salt: "s", iter: 10000, hash: "h" };
  if (inbox !== undefined) user.inbox = inbox;
  env.ACCOUNTS.store.set(`user:${id}`, { value: JSON.stringify(user), metadata: { name: user.name, role, inbox: !!inbox } });
  const token = `sl_${id}.${"A".repeat(43)}`;
  const now = Date.now();
  env.ACCOUNTS.store.set(`sess:${id}:${await sha256hex(token)}`, { value: JSON.stringify({ created: now, seen: now }) });
  return token;
}
async function call(path, { token, method = "GET", body } = {}) {
  const headers = { origin: ORIGIN };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers["content-type"] = "application/json";
  const res = await worker.fetch(new Request(`https://w.example${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return { status: res.status, data: await res.json().catch(() => null) };
}

test("保管期間：既読・未読を切り替えても，期限は延ばさない（受け付けた時刻から数えたまま）", async () => {
  await send(goodBody());
  const key = messagePuts()[0];
  const first = env.MESSAGES.putOptions.get(key).expiration;
  const token = await loginAs("boss", "admin");
  const path = `/messages/${encodeURIComponent(key)}`;
  assert.equal((await call(path, { token, method: "PATCH", body: { read: true } })).status, 200);
  assert.equal(env.MESSAGES.putOptions.get(key).expiration, first);
  assert.equal((await call(path, { token, method: "PATCH", body: { read: false } })).status, 200);
  assert.equal(env.MESSAGES.putOptions.get(key).expiration, first);
  // 期限なしで入っていた古いものも，既読にするときは受け付けた時刻から数えた期限を付ける
  const old = oldMessage(env.MESSAGES, Date.now() - 100 * DAY_MS, 1);
  await call(`/messages/${encodeURIComponent(old)}`, { token, method: "PATCH", body: { read: true } });
  const exp = env.MESSAGES.putOptions.get(old).expiration * 1000;
  assert.ok(Math.abs(exp - (Date.now() + 80 * DAY_MS)) < 5000, "残りは80日");
});

test("保管期間：同じ既読の状態にするときは KV に書き込まない", async () => {
  await send(goodBody());
  const key = messagePuts()[0];
  const token = await loginAs("boss", "admin");
  const n = env.MESSAGES.puts.length;
  await call(`/messages/${encodeURIComponent(key)}`, { token, method: "PATCH", body: { read: false } });
  assert.equal(env.MESSAGES.puts.length, n);
});

test("自動の片付け：保管期間を過ぎたものだけを消す（期限なしで入っていた古いものも）", async () => {
  const kv = env.MESSAGES;
  const now = Date.now();
  const fresh = oldMessage(kv, now - 10 * DAY_MS, 1);
  const edge = oldMessage(kv, now - 179 * DAY_MS, 2);
  const expired1 = oldMessage(kv, now - 181 * DAY_MS, 3);
  const expired2 = oldMessage(kv, now - 400 * DAY_MS, 4, { withExpiration: true });
  const noMeta = oldMessage(kv, now - 200 * DAY_MS, 5, { metadata: false }); // metadata がないものはキーの時刻で数える
  kv.store.set("other:key", { value: "x" });
  const waits = [];
  await worker.scheduled({ cron: "0 18 * * *" }, env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.deepEqual([...kv.store.keys()].sort(), [edge, fresh, "other:key"].sort());
  assert.deepEqual(kv.deletes.sort(), [expired1, expired2, noMeta].sort());
  assert.deepEqual(JSON.parse(logs.at(-1)), { event: "contact_cleanup", deleted: 3, left: 0, days: 180 });
});

test("自動の片付け：1回に消すのは200件まで．残りは次の回に消す", async () => {
  const now = Date.now();
  for (let i = 0; i < 205; i++) oldMessage(env.MESSAGES, now - (200 * DAY_MS + i * 1000), i);
  const waits = [];
  await worker.scheduled({}, env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.equal(env.MESSAGES.deletes.length, 200);
  assert.equal(JSON.parse(logs.at(-1)).left, 5);
});

test("自動の片付け：記録に個人の情報を残さない", async () => {
  oldMessage(env.MESSAGES, Date.now() - 300 * DAY_MS);
  const waits = [];
  await worker.scheduled({}, env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  const all = logs.join("\n");
  for (const s of ["古い 太郎", "old@example.com", "前の相談", "msg:"]) assert.ok(!all.includes(s), s);
});

test("一覧と中身：保管期間を過ぎたものは出さずに消す", async () => {
  const token = await loginAs("boss", "admin");
  const now = Date.now();
  const keep = oldMessage(env.MESSAGES, now - DAY_MS, 1);
  const gone = oldMessage(env.MESSAGES, now - 200 * DAY_MS, 2);
  const list = await call("/messages", { token });
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.items.map((i) => i.id), [keep]);
  assert.equal(list.data.retentionDays, 180);
  assert.ok(!env.MESSAGES.store.has(gone));

  const gone2 = oldMessage(env.MESSAGES, now - 200 * DAY_MS, 3);
  const one = await call(`/messages/${encodeURIComponent(gone2)}`, { token });
  assert.equal(one.status, 404);
  assert.ok(!env.MESSAGES.store.has(gone2));
});

test("一覧と中身：画面に要らないもの（受け付けたページなど）は返さない", async () => {
  const token = await loginAs("boss", "admin");
  await send(goodBody());
  const key = messagePuts()[0];
  const list = await call("/messages", { token });
  assert.deepEqual(Object.keys(list.data.items[0]).sort(), ["at", "id", "name", "read", "subject"]);
  assert.ok(!JSON.stringify(list.data).includes("taro@example.com"), "一覧にメールアドレスは入れない");
  const one = await call(`/messages/${encodeURIComponent(key)}`, { token });
  assert.deepEqual(Object.keys(one.data).sort(), ["at", "email", "expires", "id", "lang", "message", "name", "read", "subject"]);
  const patched = await call(`/messages/${encodeURIComponent(key)}`, { token, method: "PATCH", body: { read: true } });
  assert.deepEqual(patched.data, { id: key, read: true }, "既読にしたときは中身を返さない");
});

// ===== お問い合わせを読める人 =====
test("お問い合わせを読める人：管理者と「お問い合わせ担当」の編集者だけ", async () => {
  await send(goodBody());
  const key = messagePuts()[0];
  env.GITHUB_CLIENT_ID = "github-client";
  const who = {
    admin: await loginAs("boss", "admin"),
    inboxEditor: await loginAs("helper", "editor", { inbox: true }),
    editor: await loginAs("writer", "editor"),
    editorFalse: await loginAs("writer2", "editor", { inbox: false }),
    github: "gho_githubtoken",
    none: undefined,
  };
  const expect = { admin: 200, inboxEditor: 200, editor: 403, editorFalse: 403, github: 403, none: 401 };
  const path = `/messages/${encodeURIComponent(key)}`;
  for (const [name, token] of Object.entries(who)) {
    for (const [method, p, body] of [["GET", "/messages"], ["GET", path], ["PATCH", path, { read: true }]]) {
      const res = await call(p, { token, method, body });
      assert.equal(res.status, expect[name], `${name} ${method} ${p}`);
      if (res.status !== 200) assert.ok(!JSON.stringify(res.data).includes("taro@example.com"));
    }
  }
  // 削除も同じ．読めない人が消そうとしても消えない
  for (const name of ["editor", "github", "none"]) assert.equal((await call(path, { token: who[name], method: "DELETE" })).status, expect[name]);
  assert.ok(env.MESSAGES.store.has(key));
  assert.equal((await call(path, { token: who.inboxEditor, method: "DELETE" })).status, 200);
  assert.ok(!env.MESSAGES.store.has(key));
  const gh = await call("/messages", { token: who.github });
  assert.match(gh.data.message, /ログインIDとパスワード/);
});

test("お問い合わせを読める人：仮のパスワードのままでは読めない", async () => {
  const token = await loginAs("newbie", "editor", { inbox: true, mustChange: true });
  assert.equal((await call("/messages", { token })).status, 403);
});

test("アカウント：管理者は「お問い合わせ担当」を付け外しでき，記録に残る", async () => {
  const admin = await loginAs("boss", "admin");
  await loginAs("writer", "editor");
  let res = await call("/accounts/writer", { token: admin, method: "PATCH", body: { inbox: true } });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.inbox, true);
  assert.equal(JSON.parse(await env.ACCOUNTS.get("user:writer")).inbox, true);
  const list = await call("/accounts", { token: admin });
  assert.equal(list.data.items.find((u) => u.id === "writer").inbox, true);
  assert.equal(list.data.items.find((u) => u.id === "boss").inbox, false);
  const logOf = () => [...env.ACCOUNTS.store].filter(([k]) => k.startsWith("log:")).map(([, v]) => v.metadata);
  assert.ok(logOf().some((m) => m.action === "account_update" && m.detail.includes("お問い合わせ担当にする")));

  // 付けたら読める，外したら読めない
  const writer = await loginAs("writer", "editor", { inbox: true });
  assert.equal((await call("/messages", { token: writer })).status, 200);
  res = await call("/accounts/writer", { token: admin, method: "PATCH", body: { inbox: false } });
  assert.equal(res.data.user.inbox, false);
  assert.equal((await call("/messages", { token: writer })).status, 403);
  assert.ok(logOf().some((m) => m.detail.includes("お問い合わせ担当から外す")));

  assert.equal((await call("/accounts/writer", { token: admin, method: "PATCH", body: { inbox: "yes" } })).status, 400);
});

test("アカウント：「お問い合わせ担当」を変えられるのは管理者だけ", async () => {
  const helper = await loginAs("helper", "editor", { inbox: true });
  await loginAs("writer", "editor");
  assert.equal((await call("/accounts/writer", { token: helper, method: "PATCH", body: { inbox: true } })).status, 403);
  env.GITHUB_CLIENT_ID = "github-client";
  assert.equal((await call("/accounts/writer", { token: "gho_githubtoken", method: "PATCH", body: { inbox: true } })).status, 401);
  assert.equal(JSON.parse(await env.ACCOUNTS.get("user:writer")).inbox, undefined);
});

test("アカウント：追加するときに「お問い合わせ担当」を付けられる", async () => {
  const admin = await loginAs("boss", "admin");
  env.PBKDF2_ITER = "10000";
  const res = await call("/accounts", { token: admin, method: "POST", body: { id: "helper2", name: "担当", role: "editor", inbox: true } });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.inbox, true);
  const plain = await call("/accounts", { token: admin, method: "POST", body: { id: "plain2", name: "編集", role: "editor" } });
  assert.equal(plain.data.user.inbox, false);
});

test("ログイン中の人（/auth/me）に「お問い合わせ担当」かどうかを返す", async () => {
  const token = await loginAs("helper", "editor", { inbox: true });
  const res = await call("/auth/me", { token });
  assert.equal(res.data.user.inbox, true);
  assert.ok(!("hash" in res.data.user) && !("salt" in res.data.user));
});
