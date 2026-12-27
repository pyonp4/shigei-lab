// worker.js の /contact（お問い合わせの受け付け）・/messages（読める人と保管期間）・自動の片付けを確かめるテスト
//   node --test auth-worker/worker.test.mjs
// Cloudflare に送る代わりに fetch を差し替え，KV（MESSAGES）も書き込みを数えるだけの偽物にする
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { generateKeyPairSync, verify as cryptoVerify, createHash } from "node:crypto";
import worker, { ContactQuota, LoginLimiter, Inbox } from "./worker.js";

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
    alarmAt: null,
    async getAlarm() { return this.alarmAt; },
    async setAlarm(at) { this.alarmAt = at; },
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

// Durable Object の偽物．本物のクラスを1つだけ作って，そこへ送る
function fakeNamespace(ObjectClass, storage = fakeStorage()) {
  const ns = {
    storage,
    broken: false,
    object: new ObjectClass({ storage }, env),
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
    CONTACT_QUOTA: fakeNamespace(ContactQuota),
    LOGIN_LIMITER: fakeNamespace(LoginLimiter),
    LOGIN_TRY: fakeLimiter(120),
    LOGIN_IP_SECRET: "test-only-key",
    PBKDF2_ITER: "10000",
  };
  env.INBOX = fakeNamespace(Inbox);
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
    env.CONTACT_QUOTA = fakeNamespace(ContactQuota);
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

// ===== お問い合わせの保管（自動では消さない．削除したときだけ消える） =====
const DAY_MS = 24 * 60 * 60 * 1000;
const keyAt = (ms, n = 0) => `msg:${String(9999999999999 - ms).padStart(13, "0")}:${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
// 古いお問い合わせを KV に直に入れる
function oldMessage(kv, ms, n = 0, { metadata = true } = {}) {
  const key = keyAt(ms, n);
  const record = { name: "古い 太郎", email: "old@example.com", subject: "前の相談", message: "本文", at: new Date(ms).toISOString(), lang: "ja", page: "/x", read: false };
  kv.store.set(key, {
    value: JSON.stringify(record),
    metadata: metadata ? { at: record.at, name: record.name, subject: record.subject, read: false } : undefined,
  });
  return key;
}

test("保管：受け付けたものに期限を付けない（自動では消えない）", async () => {
  await send(goodBody());
  const key = messagePuts()[0];
  const options = env.MESSAGES.putOptions.get(key);
  assert.equal(options.expiration, undefined);
  assert.equal(options.expirationTtl, undefined);
});

test("保管：通知の定期処理でも自動で消さない", async () => {
  const key = oldMessage(env.MESSAGES, Date.now() - 800 * DAY_MS, 1);
  await worker.scheduled({}, env);
  assert.ok(await env.MESSAGES.get(key));
  assert.deepEqual(env.MESSAGES.deletes, []);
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
  env.ACCOUNTS.store.set(`user:${id}`, { value: JSON.stringify(user), metadata: { name: user.name, created: user.created, role, inbox: !!inbox, mustChange } });
  const token = `sl_${id}.${"A".repeat(43)}`;
  const now = Date.now();
  env.ACCOUNTS.store.set(`sess:${id}:${await sha256hex(token)}`, { value: JSON.stringify({ created: now, seen: now }) });
  return token;
}
// GitHub でログインした人のセッション（sg_…）を KV に直に入れる
async function loginAsGithub(login, id, { created = Date.now(), seen = created, name = "" } = {}) {
  env.ACCOUNTS ||= fakeKV();
  const lower = login.toLowerCase();
  const token = `sg_${lower}.${"B".repeat(43)}`;
  env.ACCOUNTS.store.set(`gsess:${lower}:${await sha256hex(token)}`, { value: JSON.stringify({ created, seen, login, id, name }) });
  return token;
}
async function call(path, { token, method = "GET", body, ip = "192.0.2.1" } = {}) {
  const headers = { origin: ORIGIN, "cf-connecting-ip": ip };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers["content-type"] = "application/json";
  const res = await worker.fetch(new Request(`https://w.example${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  return { status: res.status, data: await res.json().catch(() => null), retry: res.headers.get("retry-after") };
}

test("保管：既読・未読を切り替えても，期限を付けない", async () => {
  await send(goodBody());
  const key = messagePuts()[0];
  const token = await loginAs("boss", "admin");
  const path = `/messages/${encodeURIComponent(key)}`;
  assert.equal((await call(path, { token, method: "PATCH", body: { read: true } })).status, 200);
  assert.equal(env.MESSAGES.putOptions.get(key).expiration, undefined);
  assert.equal(env.MESSAGES.putOptions.get(key).expirationTtl, undefined);
});

test("保管：同じ既読の状態にするときは KV に書き込まない", async () => {
  await send(goodBody());
  const key = messagePuts()[0];
  const token = await loginAs("boss", "admin");
  const n = env.MESSAGES.puts.length;
  await call(`/messages/${encodeURIComponent(key)}`, { token, method: "PATCH", body: { read: false } });
  assert.equal(env.MESSAGES.puts.length, n);
});

test("保管：古いお問い合わせ（何年も前のものも）一覧と中身に出て，消えない", async () => {
  const token = await loginAs("boss", "admin");
  const now = Date.now();
  const recent = oldMessage(env.MESSAGES, now - DAY_MS, 1);
  const old = oldMessage(env.MESSAGES, now - 800 * DAY_MS, 2);
  const noMeta = oldMessage(env.MESSAGES, now - 400 * DAY_MS, 3, { metadata: false });
  const list = await call("/messages", { token });
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.items.map((i) => i.id).sort(), [recent, old, noMeta].sort());
  assert.equal(list.data.items.find((i) => i.id === noMeta).at, new Date(now - 400 * DAY_MS).toISOString(), "at がないものはキーの時刻");
  const one = await call(`/messages/${encodeURIComponent(old)}`, { token });
  assert.equal(one.status, 200);
  assert.equal(env.MESSAGES.deletes.length, 0, "見ただけでは消さない");
});

test("保管：削除したときだけ消える", async () => {
  const token = await loginAs("boss", "admin");
  const key = oldMessage(env.MESSAGES, Date.now() - 800 * DAY_MS, 1);
  const del = await call(`/messages/${encodeURIComponent(key)}`, { token, method: "DELETE" });
  assert.equal(del.status, 200);
  assert.deepEqual(env.MESSAGES.deletes, [key]);
  assert.equal((await call(`/messages/${encodeURIComponent(key)}`, { token })).status, 404);
});

test("一覧と中身：画面に要らないもの（受け付けたページなど）は返さない", async () => {
  const token = await loginAs("boss", "admin");
  await send(goodBody());
  const key = messagePuts()[0];
  const list = await call("/messages", { token });
  assert.deepEqual(Object.keys(list.data.items[0]).sort(), ["assignee", "assigneeName", "at", "id", "name", "read", "status", "subject"]);
  assert.ok(!JSON.stringify(list.data).includes("taro@example.com"), "一覧にメールアドレスは入れない");
  const one = await call(`/messages/${encodeURIComponent(key)}`, { token });
  assert.deepEqual(Object.keys(one.data).sort(), ["assignee", "assigneeName", "assignees", "at", "email", "id", "lang", "message", "name", "read", "status", "subject"]);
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
    github: await loginAsGithub("Octo-Cat", 101),
    rawGithubToken: "gho_githubtoken",
    none: undefined,
  };
  const expect = { admin: 200, inboxEditor: 200, editor: 403, editorFalse: 403, github: 403, rawGithubToken: 401, none: 401 };
  const path = `/messages/${encodeURIComponent(key)}`;
  for (const [name, token] of Object.entries(who)) {
    for (const [method, p, body] of [["GET", "/messages"], ["GET", path], ["PATCH", path, { read: true }]]) {
      const res = await call(p, { token, method, body });
      assert.equal(res.status, expect[name], `${name} ${method} ${p}`);
      if (res.status !== 200) assert.ok(!JSON.stringify(res.data).includes("taro@example.com"));
    }
  }
  // 削除も同じ．読めない人が消そうとしても消えない
  for (const name of ["editor", "github", "rawGithubToken", "none"]) assert.equal((await call(path, { token: who[name], method: "DELETE" })).status, expect[name]);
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

// ===== GitHub App・GitHubでログイン（#99・#106・#108・#109） =====
// GitHub（github.com・api.github.com）の代わりに，handler の返事を返す fetch の偽物．呼ばれたものを記録する
// handler が undefined を返したら，思わぬところへ送ったものとして失敗にする
function fakeGithub(handler) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const req = { url: String(url), method: init.method || "GET", headers: new Headers(init.headers), body: init.body };
    calls.push(req);
    const r = await handler(req);
    if (r === undefined) throw new Error(`思わぬ送り先：${req.method} ${req.url}`);
    return r instanceof Response ? r : Response.json(r);
  };
  return calls;
}
const REPO_API = "https://api.github.com/repos/pyonp4/shigei-lab";
const ghPath = (rest) => `/gh/repos/pyonp4/shigei-lab/${rest}`;

// テスト用の RSA の鍵（GitHub がくれる秘密鍵と同じ PKCS#1 の PEM と，PKCS#8 の PEM）
function rsaKey() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    publicKey,
    pkcs1: privateKey.export({ type: "pkcs1", format: "pem" }),
    pkcs8: privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}
const b64urlJson = (part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
// JWT が RS256 で正しく署名されているか（公開鍵で確かめる）．中身を返す
function verifyJwt(jwt, publicKey) {
  const [h, p, sig] = jwt.split(".");
  assert.ok(cryptoVerify("RSA-SHA256", Buffer.from(`${h}.${p}`), publicKey, Buffer.from(sig, "base64url")), "署名が正しい");
  return { header: b64urlJson(h), payload: b64urlJson(p) };
}

// GitHub App の偽物：インストール先を返し，合言葉（installation access token）を出す
function fakeApp(publicKey, { tokenLife = 60 * 60 * 1000, installed = true, upstream } = {}) {
  const state = { jwts: [], tokenRequests: [], issued: 0 };
  state.calls = fakeGithub(async (req) => {
    if (req.url === `${REPO_API}/installation`) {
      state.jwts.push(verifyJwt(req.headers.get("authorization").replace(/^Bearer /, ""), publicKey));
      return installed ? { id: 4242 } : new Response("{}", { status: 404 });
    }
    if (req.url === "https://api.github.com/app/installations/4242/access_tokens" && req.method === "POST") {
      verifyJwt(req.headers.get("authorization").replace(/^Bearer /, ""), publicKey);
      state.tokenRequests.push(JSON.parse(req.body));
      state.issued++;
      return { token: `ghs_install${state.issued}`, expires_at: new Date(Date.now() + tokenLife).toISOString() };
    }
    if (req.url.startsWith(REPO_API)) return upstream ? upstream(req) : { ok: true, auth: req.headers.get("authorization") };
    return undefined;
  });
  return state;
}

test("GitHub App：GitHub がくれる PKCS#1 の秘密鍵で JWT に署名し，このリポジトリだけ・決めた権限だけの合言葉で読み書きする", async () => {
  const key = rsaKey();
  const token = await loginAs("boss", "admin");
  env.GITHUB_CLIENT_ID = "Iv23liTestClientId";
  env.GITHUB_APP_PRIVATE_KEY = key.pkcs1;
  assert.match(key.pkcs1, /BEGIN RSA PRIVATE KEY/);
  const app = fakeApp(key.publicKey);
  const res = await call(ghPath("contents/content/news?ref=main"), { token });
  assert.equal(res.status, 200);
  assert.equal(res.data.auth, "Bearer ghs_install1", "GitHub には installation access token で送る");
  const { header, payload } = app.jwts[0];
  assert.equal(header.alg, "RS256");
  assert.equal(payload.iss, "Iv23liTestClientId", "名乗りは Client ID");
  assert.ok(payload.exp - payload.iat <= 600, "JWT は10分以内で切れる");
  assert.ok(payload.iat <= Date.now() / 1000);
  assert.deepEqual(app.tokenRequests[0], { repositories: ["shigei-lab"], permissions: { contents: "write", actions: "read", metadata: "read" } });
});

test("GitHub App：PKCS#8 の鍵や，改行が「\\n」や空白に変わった鍵も読める．GITHUB_APP_ID があればそれで名乗る", async () => {
  const key = rsaKey();
  const token = await loginAs("boss", "admin");
  env.GITHUB_CLIENT_ID = "Iv23liTestClientId";
  const variants = [
    key.pkcs8,
    key.pkcs1.replace(/\r?\n/g, "\\n"),
    key.pkcs1.replace(/\r?\n/g, " "),
    `  ${key.pkcs1.replace(/\r?\n/g, "\r\n")}  `,
  ];
  for (const pem of variants) {
    env.GITHUB_APP_PRIVATE_KEY = pem;
    const app = fakeApp(key.publicKey);
    assert.equal((await call(ghPath("commits?sha=main"), { token })).status, 200, pem.slice(0, 40));
    assert.equal(app.jwts.length, 1);
  }
  env.GITHUB_APP_ID = "123456";
  env.GITHUB_APP_PRIVATE_KEY = key.pkcs8.replace(/\r?\n/g, "\\n");
  const app = fakeApp(key.publicKey);
  await call(ghPath("commits"), { token });
  assert.equal(app.jwts[0].payload.iss, 123456, "App ID は数として入れる");
});

test("GitHub App：もらった合言葉は，切れる5分前まで覚えておいて使い回す", async () => {
  const key = rsaKey();
  const token = await loginAs("boss", "admin");
  env.GITHUB_CLIENT_ID = "Iv23liCacheTest";
  env.GITHUB_APP_PRIVATE_KEY = key.pkcs1;
  let app = fakeApp(key.publicKey);
  for (let i = 0; i < 3; i++) assert.equal((await call(ghPath("actions/runs?branch=main"), { token })).status, 200);
  assert.equal(app.tokenRequests.length, 1, "3回とも同じ合言葉");

  // 残りが5分より短い合言葉は使い回さない
  env.GITHUB_APP_PRIVATE_KEY = key.pkcs8;
  app = fakeApp(key.publicKey, { tokenLife: 4 * 60 * 1000 });
  const first = await call(ghPath("commits"), { token });
  const second = await call(ghPath("commits"), { token });
  assert.equal(app.tokenRequests.length, 2);
  assert.notEqual(first.data.auth, second.data.auth);
});

test("GitHub App：GitHub が 401 を返したら，覚えた合言葉を捨てて次はもらい直す", async () => {
  const key = rsaKey();
  const token = await loginAs("boss", "admin");
  env.GITHUB_CLIENT_ID = "Iv23liRetry";
  env.GITHUB_APP_PRIVATE_KEY = key.pkcs1;
  let fail = true;
  const app = fakeApp(key.publicKey, { upstream: () => (fail ? new Response("{}", { status: 401 }) : { ok: true }) });
  const bad = await call(ghPath("commits"), { token });
  assert.equal(bad.status, 502);
  assert.match(bad.data.message, /GitHub App/);
  fail = false;
  assert.equal((await call(ghPath("commits"), { token })).status, 200);
  assert.equal(app.tokenRequests.length, 2);
});

test("GitHub App：インストールされていない・鍵が読めないときは，分かる言葉で断る", async () => {
  const key = rsaKey();
  const token = await loginAs("boss", "admin");
  env.GITHUB_CLIENT_ID = "Iv23liNotInstalled";
  env.GITHUB_APP_PRIVATE_KEY = key.pkcs1;
  fakeApp(key.publicKey, { installed: false });
  const res = await call(ghPath("commits"), { token });
  assert.equal(res.status, 502);
  assert.match(res.data.message, /インストールされていません/);

  const calls = fakeGithub(() => undefined);
  for (const broken of ["not a key", "-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----"]) {
    env.GITHUB_APP_PRIVATE_KEY = broken;
    const r = await call(ghPath("commits"), { token });
    assert.equal(r.status, 502);
    assert.match(r.data.message, /GITHUB_APP_PRIVATE_KEY/);
    assert.ok(!JSON.stringify(r.data).includes("AAAA"), "鍵の中身は返さない");
  }
  assert.equal(calls.length, 0, "読めない鍵では GitHub に送らない");
});

test("PAT：GITHUB_APP_PRIVATE_KEY がないときは，これまでどおり GITHUB_TOKEN で読み書きする", async () => {
  const token = await loginAs("boss", "admin");
  env.GITHUB_TOKEN = "github_pat_fortest";
  env.GITHUB_TOKEN_EXPIRES = "2027-04-01";
  const calls = fakeGithub((req) => (req.url.startsWith(REPO_API) ? { auth: req.headers.get("authorization") } : undefined));
  const res = await call(ghPath("contents/docs/data/news.json"), { token });
  assert.equal(res.data.auth, "Bearer github_pat_fortest");
  assert.ok(!calls.some((c) => c.url.includes("/installation")), "GitHub App は使わない");
  const me = await call("/auth/me", { token });
  assert.equal(me.data.githubKey, "pat");
  assert.equal(me.data.githubTokenExpires, "2027-04-01");

  // GitHub App の鍵を入れると App に切り替わり，PAT の期限は返さない
  env.GITHUB_APP_PRIVATE_KEY = rsaKey().pkcs1;
  env.GITHUB_CLIENT_ID = "Iv23liSwitch";
  const me2 = await call("/auth/me", { token });
  assert.equal(me2.data.githubKey, "app");
  assert.equal(me2.data.githubTokenExpires, null);

  // どちらもないとき
  delete env.GITHUB_APP_PRIVATE_KEY;
  delete env.GITHUB_TOKEN;
  assert.equal((await call("/auth/me", { token })).data.githubKey, "none");
  assert.equal((await call(ghPath("commits"), { token })).status, 501);
});

// ===== GitHubでログイン：/login と /callback =====
const RETURN = `${ORIGIN}/shigei-lab/admin/`;
const cookieOf = (res) => (res.headers.get("set-cookie") || "").split(";")[0];
const savedOf = (cookie) => JSON.parse(decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1)));

function setupGithubLogin() {
  env.ACCOUNTS ||= fakeKV();
  env.GITHUB_CLIENT_ID = "Iv23liLoginTest";
  env.GITHUB_CLIENT_SECRET = "client-secret-for-test";
}
async function startLogin(ret = RETURN) {
  return worker.fetch(new Request(`https://w.example/login?return=${encodeURIComponent(ret)}`), env);
}

test("/login：許可した編集画面にだけ戻す．よその場所や，よく似た別の場所は断る", async () => {
  setupGithubLogin();
  for (const bad of ["https://evil.example/shigei-lab/admin/", "https://pyonp4.github.io/other/", "https://pyonp4.github.io/shigei-lab/", "", "javascript:alert(1)"]) {
    const res = await startLogin(bad);
    assert.equal(res.status, 400, bad);
    assert.equal(res.headers.get("set-cookie"), null);
  }
  assert.equal((await startLogin()).status, 302);
});

test("/login：state と PKCE（S256）を付けて GitHub へ送り，state・code_verifier・戻り先を /callback だけに送られる Cookie に置く", async () => {
  setupGithubLogin();
  const res = await startLogin();
  const to = new URL(res.headers.get("location"));
  assert.equal(to.origin + to.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(to.searchParams.get("client_id"), "Iv23liLoginTest");
  assert.equal(to.searchParams.get("redirect_uri"), "https://w.example/callback");
  assert.equal(to.searchParams.get("code_challenge_method"), "S256");
  assert.equal(to.searchParams.get("scope"), null, "広い権限（scope）を頼まない");
  const setCookie = res.headers.get("set-cookie");
  for (const attr of ["Path=/callback", "HttpOnly", "Secure", "SameSite=Lax", "Max-Age=600"]) assert.ok(setCookie.includes(attr), attr);
  const saved = savedOf(cookieOf(res));
  assert.equal(saved.state, to.searchParams.get("state"));
  assert.equal(saved.ret, RETURN);
  assert.match(saved.verifier, /^[A-Za-z0-9_-]{43}$/);
  const challenge = createHash("sha256").update(saved.verifier).digest("base64url");
  assert.equal(to.searchParams.get("code_challenge"), challenge);
  // 毎回ちがう
  const again = savedOf(cookieOf(await startLogin()));
  assert.notEqual(again.state, saved.state);
  assert.notEqual(again.verifier, saved.verifier);
});

test("/login：GitHub でのログインの準備がないときは，その旨を出す", async () => {
  env.ACCOUNTS = fakeKV();
  const res = await startLogin();
  assert.equal(res.status, 501);
  assert.match(await res.text(), /準備がまだ/);
});

// GitHub の偽物（ログイン）．push は書き込めるかどうか
function fakeGithubLogin({ push = true, login = "Octo-Cat", id = 101, tokenOk = true } = {}) {
  const state = { exchanges: [], revoked: [] };
  state.calls = fakeGithub(async (req) => {
    if (req.url === "https://github.com/login/oauth/access_token") {
      state.exchanges.push(JSON.parse(req.body));
      return tokenOk ? { access_token: "ghu_usertokenfortest", token_type: "bearer" } : { error: "bad_verification_code" };
    }
    if (req.url === "https://api.github.com/user") {
      assert.equal(req.headers.get("authorization"), "Bearer ghu_usertokenfortest");
      return { login, id, name: "オクト キャット" };
    }
    if (req.url === REPO_API) return { full_name: "pyonp4/shigei-lab", permissions: { admin: false, push, pull: true } };
    if (req.url === `https://api.github.com/applications/Iv23liLoginTest/token` && req.method === "DELETE") {
      state.revoked.push(JSON.parse(req.body).access_token);
      assert.equal(req.headers.get("authorization"), `Basic ${btoa("Iv23liLoginTest:client-secret-for-test")}`);
      return new Response(null, { status: 204 });
    }
    return undefined;
  });
  return state;
}
async function finishLogin({ cookie, state, code = "code-from-github" } = {}) {
  const url = new URL("https://w.example/callback");
  if (code) url.searchParams.set("code", code);
  if (state !== undefined) url.searchParams.set("state", state);
  return worker.fetch(new Request(url, { headers: cookie ? { cookie } : {} }), env);
}

test("/callback：state が違う・Cookie がない・戻り先が書き換えられたときは，GitHub に何も頼まずに断る", async () => {
  setupGithubLogin();
  const gh = fakeGithubLogin();
  const cookie = cookieOf(await startLogin());
  const saved = savedOf(cookie);
  const tampered = `shigei_lab_login=${encodeURIComponent(JSON.stringify({ ...saved, ret: "https://evil.example/" }))}`;
  for (const [name, args] of [
    ["state が違う", { cookie, state: "wrong-state" }],
    ["state がない", { cookie }],
    ["Cookie がない", { state: saved.state }],
    ["戻り先の書き換え", { cookie: tampered, state: saved.state }],
    ["code がない", { cookie, state: saved.state, code: "" }],
  ]) {
    const res = await finishLogin(args);
    assert.equal(res.status, 400, name);
    assert.equal(res.headers.get("location"), null, name);
  }
  assert.equal(gh.calls.length, 0);
});

test("/callback：code と code_verifier で受け取った GitHub の合言葉は，確かめたらすぐ無効にし，URL にも KV にも残さない", async () => {
  setupGithubLogin();
  const gh = fakeGithubLogin();
  const cookie = cookieOf(await startLogin());
  const saved = savedOf(cookie);
  const res = await finishLogin({ cookie, state: saved.state });
  assert.equal(res.status, 302);
  assert.deepEqual(gh.exchanges[0], {
    client_id: "Iv23liLoginTest",
    client_secret: "client-secret-for-test",
    code: "code-from-github",
    code_verifier: saved.verifier,
    redirect_uri: "https://w.example/callback",
  });
  const location = res.headers.get("location");
  assert.match(location, new RegExp(`^${RETURN.replace(/[.?/]/g, "\\$&")}#ghcode=[A-Za-z0-9_-]{43}$`));
  assert.ok(res.headers.get("set-cookie").includes("Max-Age=0"), "Cookie を消す");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  assert.deepEqual(gh.revoked, ["ghu_usertokenfortest"], "GitHub の合言葉は無効にする");
  const everything = JSON.stringify([...res.headers]) + (await res.text()) + JSON.stringify([...env.ACCOUNTS.store]);
  assert.ok(!everything.includes("ghu_usertokenfortest"), "GitHub の合言葉はどこにも残さない");
  const ticketKeys = [...env.ACCOUNTS.store.keys()].filter((k) => k.startsWith("ghcode:"));
  assert.equal(ticketKeys.length, 1);
  assert.ok(!ticketKeys[0].includes(location.split("#ghcode=")[1]), "KV には引換券のハッシュだけ");
  assert.equal(env.ACCOUNTS.putOptions.get(ticketKeys[0]).expirationTtl, 60);
});

test("/callback：リポジトリに書き込めない人は断り，引換券を作らない（GitHub の合言葉は無効にする）", async () => {
  setupGithubLogin();
  const gh = fakeGithubLogin({ push: false, login: "Visitor" });
  const cookie = cookieOf(await startLogin());
  const res = await finishLogin({ cookie, state: savedOf(cookie).state });
  assert.equal(res.status, 400);
  const text = await res.text();
  assert.match(text, /書き込む権限がないか，GitHub App がこのリポジトリにインストールされていません/);
  assert.match(text, /編集画面に戻る/);
  assert.equal([...env.ACCOUNTS.store.keys()].filter((k) => k.startsWith("ghcode:") || k.startsWith("gsess:")).length, 0);
  assert.deepEqual(gh.revoked, ["ghu_usertokenfortest"]);
  const log = [...env.ACCOUNTS.store].filter(([k]) => k.startsWith("log:")).map(([, v]) => v.metadata);
  assert.ok(log.some((m) => m.action === "login_fail" && m.who === "github:visitor"));
});

test("/callback：GitHub から合言葉を受け取れないときは断る", async () => {
  setupGithubLogin();
  fakeGithubLogin({ tokenOk: false });
  const cookie = cookieOf(await startLogin());
  const res = await finishLogin({ cookie, state: savedOf(cookie).state });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /受け取れませんでした/);
});

// ログインを最後まで通し，引換券を返す
async function githubTicket(opts) {
  setupGithubLogin();
  fakeGithubLogin(opts);
  const cookie = cookieOf(await startLogin());
  const res = await finishLogin({ cookie, state: savedOf(cookie).state });
  return res.headers.get("location").split("#ghcode=")[1];
}
const exchange = (code, { origin = ORIGIN } = {}) =>
  worker.fetch(
    new Request("https://w.example/auth/github", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ code }) }),
    env
  );

test("/auth/github：引換券は1回だけ使え，この Worker の合言葉（sg_…）に替わる", async () => {
  const ticket = await githubTicket();
  const res = await exchange(ticket);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.match(data.token, /^sg_octo-cat\.[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(data.user, { id: "octo-cat", name: "オクト キャット", role: "editor", inbox: false, mustChange: false, github: "Octo-Cat" });
  assert.equal([...env.ACCOUNTS.store.keys()].filter((k) => k.startsWith("ghcode:")).length, 0, "使った引換券は消す");
  const again = await exchange(ticket);
  assert.equal(again.status, 400);
  assert.match((await again.json()).message, /やり直して/);
  // KV にはセッションのハッシュだけを置く
  const sessionKeys = [...env.ACCOUNTS.store.keys()].filter((k) => k.startsWith("gsess:"));
  assert.equal(sessionKeys.length, 1);
  assert.ok(!JSON.stringify([...env.ACCOUNTS.store]).includes(data.token.split(".")[1]));
  // 受け取った合言葉で，ほかのお願いができる
  const me = await call("/auth/me", { token: data.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.via, "github");
  assert.equal(me.data.user.role, "editor");
  const log = [...env.ACCOUNTS.store].filter(([k]) => k.startsWith("log:")).map(([, v]) => v.metadata);
  assert.ok(log.some((m) => m.action === "login" && m.who === "github:octo-cat"));
});

test("/auth/github：60秒を過ぎた引換券・作り物の引換券・よそのページからは断る", async () => {
  const ticket = await githubTicket();
  const key = [...env.ACCOUNTS.store.keys()].find((k) => k.startsWith("ghcode:"));
  const rec = JSON.parse(env.ACCOUNTS.store.get(key).value);
  env.ACCOUNTS.store.get(key).value = JSON.stringify({ ...rec, at: Date.now() - 61 * 1000 });
  assert.equal((await exchange(ticket)).status, 400, "期限切れ");
  assert.equal((await exchange("A".repeat(43))).status, 400, "作り物");
  assert.equal((await exchange("")).status, 400);
  const ticket2 = await githubTicket();
  assert.equal((await exchange(ticket2, { origin: "https://evil.example" })).status, 403, "よそのページから");
  assert.equal((await exchange(ticket2)).status, 200, "断ったときは引換券を使っていない");
});

// ===== GitHub でログインした人のセッション =====
test("GitHub のセッション：何もしないまま8時間・ログインから24時間で切れ，KV からも消す", async () => {
  const idle = await loginAsGithub("idle-user", 1, { created: Date.now() - 9 * 3600e3, seen: Date.now() - (8 * 3600e3 + 1000) });
  const res = await call("/auth/me", { token: idle });
  assert.equal(res.status, 401);
  assert.equal([...env.ACCOUNTS.store.keys()].filter((k) => k.startsWith("gsess:idle-user:")).length, 0);
  const old = await loginAsGithub("old-user", 2, { created: Date.now() - 24 * 3600e3 - 1000, seen: Date.now() - 1000 });
  assert.equal((await call(ghPath("commits"), { token: old })).status, 401);
  const fresh = await loginAsGithub("fresh-user", 3, { created: Date.now() - 23 * 3600e3, seen: Date.now() - 7 * 3600e3 });
  assert.equal((await call("/auth/me", { token: fresh })).status, 200);
  // 使ったら期限を延ばす（残りは24時間までの分）
  const key = [...env.ACCOUNTS.store.keys()].find((k) => k.startsWith("gsess:fresh-user:"));
  assert.ok(env.ACCOUNTS.putOptions.get(key).expirationTtl <= 3600);
});

test("GitHub のセッション：ログアウトすると KV から消え，もう使えない．記録に残る", async () => {
  const token = await loginAsGithub("Octo-Cat", 101);
  assert.equal((await call("/auth/me", { token })).status, 200);
  assert.equal((await call("/auth/logout", { token, method: "POST", body: {} })).status, 200);
  assert.equal([...env.ACCOUNTS.store.keys()].filter((k) => k.startsWith("gsess:")).length, 0);
  assert.equal((await call("/auth/me", { token })).status, 401);
  const log = [...env.ACCOUNTS.store].filter(([k]) => k.startsWith("log:")).map(([, v]) => v.metadata);
  assert.ok(log.some((m) => m.action === "logout" && m.who === "github:octo-cat"));
});

test("GitHub のセッション：お問い合わせ・アカウント・操作の記録・パスワードの変更は使えない", async () => {
  const token = await loginAsGithub("Octo-Cat", 101);
  await loginAs("writer", "editor");
  for (const [method, path, body] of [
    ["GET", "/messages"],
    ["GET", "/accounts"],
    ["POST", "/accounts", { id: "new-user", name: "新人", role: "admin" }],
    ["PATCH", "/accounts/writer", { role: "admin" }],
    ["DELETE", "/accounts/writer"],
    ["GET", "/log"],
    ["POST", "/auth/password", { current: "x", next: "y" }],
  ]) {
    const res = await call(path, { token, method, body });
    assert.equal(res.status, 403, `${method} ${path}`);
  }
  assert.ok(env.ACCOUNTS.store.has("user:writer"));
  assert.ok(!env.ACCOUNTS.store.has("user:new-user"));
});

test("GitHub の合言葉そのもの（gho_・ghu_・github_pat_）や形のおかしい合言葉は，どこでも受け付けず，GitHub にも送らない", async () => {
  env.ACCOUNTS = fakeKV();
  env.GITHUB_CLIENT_ID = "Iv23liRaw";
  env.GITHUB_TOKEN = "github_pat_fortest";
  env.CF_ACCOUNT_ID = "a".repeat(32);
  env.CF_API_TOKEN = "cf-token";
  const calls = fakeGithub(() => undefined);
  for (const raw of ["gho_abcdefghijklmnopqrstuvwxyz0123456789", "ghu_abcdefghijklmnopqrstuvwxyz0123456789", "github_pat_11AAAAAAA0abcdef", "sg_octo-cat.short", "sg_Octo-Cat." + "B".repeat(43), "sl_../x." + "A".repeat(43)]) {
    for (const [method, path] of [["GET", ghPath("commits")], ["GET", "/stats?days=7"], ["GET", "/auth/me"], ["GET", "/messages"], ["GET", "/accounts"]]) {
      const res = await call(path, { token: raw, method });
      assert.equal(res.status, 401, `${raw} ${path}`);
    }
  }
  assert.equal(calls.length, 0);
});

test("GitHub のセッションでも /gh は決めた操作だけを通す（ほかのブランチ・強制上書き・.github と auth-worker の書き換えは断る）", async () => {
  const token = await loginAsGithub("Octo-Cat", 101);
  env.GITHUB_TOKEN = "github_pat_fortest";
  const sent = [];
  fakeGithub((req) => {
    if (!req.url.startsWith(REPO_API)) return undefined;
    sent.push({ method: req.method, url: req.url, body: req.body ? JSON.parse(req.body) : null });
    return { sha: "b".repeat(40) };
  });
  const refused = [
    ["DELETE", ghPath("contents/docs/index.html")],
    ["PUT", ghPath("contents/docs/index.html"), { content: "" }],
    ["GET", ghPath("git/ref/heads/other")],
    ["PATCH", ghPath("git/refs/heads/other"), { sha: "a".repeat(40) }],
    ["POST", ghPath("git/trees"), { base_tree: "x", tree: [{ path: ".github/workflows/x.yml", mode: "100644", type: "blob", sha: "a" }] }],
    ["POST", ghPath("git/trees"), { base_tree: "x", tree: [{ path: "auth-worker/worker.js", mode: "100644", type: "blob", sha: "a" }] }],
    ["POST", ghPath("git/trees"), { base_tree: "x", tree: [{ path: "docs/run.sh", mode: "100755", type: "blob", sha: "a" }] }],
    ["GET", "/gh/repos/someone/else/contents/x"],
    ["GET", ghPath("collaborators")],
    ["DELETE", ghPath("git/refs/heads/main")],
  ];
  for (const [method, path, body] of refused) {
    const res = await call(path, { token, method, body });
    assert.equal(res.status, 403, `${method} ${path}`);
  }
  assert.equal(sent.length, 0);
  // main の更新は，送られた force に関係なく強制しない
  const ok = await call(ghPath("git/refs/heads/main"), { token, method: "PATCH", body: { sha: "a".repeat(40), force: true } });
  assert.equal(ok.status, 200);
  assert.deepEqual(sent[0].body, { sha: "a".repeat(40), force: false });
});

test("GitHub のセッションの保存：作者は GitHub のユーザー名と noreply のメールアドレスにし，記録に残す", async () => {
  const token = await loginAsGithub("Octo-Cat", 101, { name: "オクト" });
  env.GITHUB_TOKEN = "github_pat_fortest";
  const sent = [];
  fakeGithub((req) => {
    if (!req.url.startsWith(REPO_API)) return undefined;
    sent.push(JSON.parse(req.body));
    return { sha: "c".repeat(40) };
  });
  const res = await call(ghPath("git/commits"), {
    token,
    method: "POST",
    body: { message: "update:テスト（編集画面から．octo-cat）\n\n本文", tree: "t".repeat(40), parents: ["p".repeat(40), "q".repeat(40)], author: { name: "なりすまし", email: "x@example.com" } },
  });
  assert.equal(res.status, 200);
  assert.equal(sent[0].author.name, "Octo-Cat");
  assert.equal(sent[0].author.email, "101+Octo-Cat@users.noreply.github.com");
  assert.deepEqual(sent[0].parents, ["p".repeat(40)]);
  const log = [...env.ACCOUNTS.store].filter(([k]) => k.startsWith("log:")).map(([, v]) => v.metadata);
  assert.ok(log.some((m) => m.action === "save" && m.who === "github:octo-cat" && m.detail === "update:テスト（編集画面から．octo-cat）"));

  // ID とパスワードの人は，これまでどおり表示名
  const pw = await loginAs("writer", "editor");
  await call(ghPath("git/commits"), { token: pw, method: "POST", body: { message: "m", tree: "t", parents: [] } });
  assert.deepEqual({ name: sent[1].author.name, email: sent[1].author.email }, { name: "writer さん", email: "writer@users.shigei-lab.invalid" });
});

test("GitHub のセッションでもアクセス数（/stats）は見られる", async () => {
  const token = await loginAsGithub("Octo-Cat", 101);
  const res = await call("/stats?days=7", { token });
  assert.equal(res.status, 501, "ログインは通る（アクセス数の設定がまだなので 501）");
});

test("Worker が返すお知らせの HTML には，すべてを止める CSP が付く（#100）", async () => {
  const res = await worker.fetch(new Request("https://w.example/login?return=https://evil.example/"), {});
  assert.equal(res.status, 400);
  assert.match(res.headers.get("content-type"), /text\/html/);
  const csp = res.headers.get("content-security-policy");
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /script-src/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});

// ===== パスワードログインの制限（#153） =====
const tryLogin = (id = "writer", password = "wrong-for-test", ip) =>
  call("/auth/login", { method: "POST", body: { id, password }, ip });
const trySetup = (code = "wrong-for-test") =>
  call("/auth/setup", { method: "POST", body: { code, id: "boss", name: "管理者", password: "example-password" } });

async function makeEditor() {
  const token = await loginAs("boss", "admin");
  const create = () => call("/accounts", { method: "POST", token, body: { id: "writer", name: "編集者" } });
  const { data } = await create();
  assert.ok(data.password);
  return { token, create, password: data.password };
}

test("ログイン：4回の失敗後に成功するとリセットし，5回目で直ちにロックする", async () => {
  const { token, password } = await makeEditor();
  for (let i = 0; i < 4; i++) assert.equal((await tryLogin()).status, 401);
  assert.equal((await tryLogin("writer", password)).status, 200);
  for (let i = 0; i < 4; i++) assert.equal((await tryLogin()).status, 401);
  const fifth = await tryLogin(" WRITER ", "wrong", "192.0.2.2");
  assert.equal(fifth.status, 429);
  assert.equal(fifth.data.error, "locked");
  assert.equal(fifth.retry, "900");
  assert.match(fifth.data.message, /15分間ロックしました/);
  const list = () => call("/accounts", { token });
  assert.equal((await list()).data.items.find((u) => u.id === "writer").locked, true);
  const retry = await tryLogin("writer", password);
  assert.equal(retry.status, 429);
  assert.match(retry.data.message, /ロック中/);
  assert.equal((await call("/accounts/writer", { method: "PATCH", token, body: { unlock: true } })).status, 200);
  assert.equal((await list()).data.items.find((u) => u.id === "writer").locked, false);
  assert.equal((await tryLogin("writer", password)).status, 200);
  assert.ok(!env.ACCOUNTS.puts.some((key) => /^(lock|ipfail):/.test(key)));
});

test("ログイン：同時の失敗を取りこぼさず，再起動後もロックを保持する", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { token, password } = await makeEditor();
  const results = await Promise.all(Array.from({ length: 4 }, () => tryLogin()));
  assert.deepEqual(results.map((r) => r.status), [401, 401, 401, 401]);
  const ns = env.LOGIN_LIMITER;
  ns.object = new LoginLimiter({ storage: ns.storage });
  const pair = await Promise.all([tryLogin(), tryLogin()]);
  assert.deepEqual(pair.map((r) => r.data.error), ["locked", "locked"]);
  t.mock.timers.tick(899999);
  assert.equal((await tryLogin("writer", password)).retry, "1");
  t.mock.timers.tick(1);
  assert.equal((await call("/accounts", { token })).data.items.some((u) => u.locked), false);
  assert.equal((await tryLogin("writer", password)).status, 200);
});

test("ログイン：途中の失敗は最後の失敗から15分で消え，アクセスがなくてもアラームで片付ける", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 300000 });
  env.ACCOUNTS = fakeKV();
  for (let i = 0; i < 3; i++) await tryLogin();
  t.mock.timers.tick(60000);
  await tryLogin();
  t.mock.timers.tick(900000);
  assert.equal((await tryLogin()).status, 401);
  const { object, storage } = env.LOGIN_LIMITER;
  assert.ok(storage.alarmAt <= Date.now());
  storage.alarmAt = null;
  await object.alarm();
  assert.equal(storage.alarmAt, 2400000); // 31分目の失効を次の5分境界で掃除する
  t.mock.timers.tick(storage.alarmAt - Date.now());
  storage.alarmAt = null;
  await object.alarm();
  assert.equal(storage.alarmAt, null);
  for (const table of ["failures", "ip_failures", "attempts"]) {
    assert.equal(storage.db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0);
  }
});

test("ログイン：初期設定と IP の失敗を共有し，最古の失敗から15分で1件分だけ戻る", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  env.ACCOUNTS = fakeKV();
  env.SETUP_CODE = "example-setup";
  assert.equal((await trySetup()).status, 401);
  t.mock.timers.tick(60000);
  for (let i = 0; i < 18; i++) assert.equal((await tryLogin(`user-${i}`)).status, 401);
  assert.equal((await trySetup()).status, 401);
  assert.equal((await trySetup(env.SETUP_CODE)).status, 429);
  const blocked = await tryLogin("other");
  assert.equal(blocked.data.error, "too_many");
  assert.equal(blocked.retry, "840");
  assert.equal((await tryLogin("other", "wrong", "192.0.2.2")).status, 401);
  t.mock.timers.tick(840000);
  assert.equal((await tryLogin("other")).status, 401);
  assert.equal((await trySetup()).retry, "60");
  t.mock.timers.tick(60000);
  assert.equal((await trySetup(env.SETUP_CODE)).status, 200);
  assert.equal((await trySetup()).status, 409);
});

test("ログイン：入口の121件目は照合前に断り，IP やパスワードは制限の保存先・ログに残さない", async () => {
  env.ACCOUNTS = fakeKV();
  const ip = "192.0.2.1";
  await tryLogin();
  const keys = [...env.LOGIN_TRY.counts.keys()];
  assert.match(keys[0], /^[0-9a-f]{64}$/);
  env.LOGIN_TRY.counts.set(keys[0], 120);
  env.LOGIN_LIMITER.broken = true;
  const res = await tryLogin();
  assert.equal(res.status, 429);
  assert.equal(res.retry, "60");
  assert.equal(res.data.error, "rate");
  assert.equal(env.ACCOUNTS.puts.length, 1);
  const { db } = env.LOGIN_LIMITER.storage;
  const records = ["failures", "ip_failures", "attempts"].map((table) => db.prepare(`SELECT * FROM ${table}`).all());
  assert.ok(!JSON.stringify([records, logs]).includes(ip));
  assert.ok(!JSON.stringify([records, logs]).includes("wrong-for-test"));
  assert.deepEqual(logs.map((line) => JSON.parse(line).loginLimit), ["rate"]);
});

test("ログイン：入口・照合前・確定時の障害やメンテナンス中はセッションを作らない", async () => {
  const { password } = await makeEditor();
  const check = async () => {
    const res = await tryLogin("writer", password);
    assert.equal(res.status, 503);
    assert.equal(res.data.token, undefined);
    assert.ok(!env.ACCOUNTS.puts.some((key) => key.startsWith("sess:")));
  };
  const secret = env.LOGIN_IP_SECRET;
  delete env.LOGIN_IP_SECRET;
  await check();
  env.LOGIN_IP_SECRET = secret;
  env.LOGIN_TRY.broken = true;
  await check();
  env.LOGIN_TRY.broken = false;
  env.LOGIN_LIMITER.broken = true;
  await check();
  env.LOGIN_LIMITER.broken = false;
  const get = env.ACCOUNTS.get;
  env.ACCOUNTS.get = async (key) => {
    env.LOGIN_LIMITER.broken = true;
    return get(key);
  };
  await check();
  env.LOGIN_LIMITER.broken = false;
  env.LOGIN_PAUSED = "1";
  await check();
  assert.equal((await trySetup()).status, 503);
});

for (const method of ["PATCH", "DELETE"]) {
  test(`ログイン：${method} による解除・削除の前に始まった照合結果は新しい状態に反映しない`, async () => {
    const { token, create } = await makeEditor();
    const get = env.ACCOUNTS.get;
    const started = Promise.withResolvers();
    const resume = Promise.withResolvers();
    env.ACCOUNTS.get = async (key) => {
      const value = await get(key);
      if (key === "user:writer") {
        env.ACCOUNTS.get = get;
        started.resolve();
        await resume.promise;
      }
      return value;
    };
    const pending = tryLogin();
    await started.promise;
    const body = method === "PATCH" ? { unlock: true } : undefined;
    assert.equal((await call("/accounts/writer", { token, method, body })).status, 200);
    if (method === "DELETE") assert.equal((await create()).status, 200);
    resume.resolve();
    assert.equal((await pending).status, 503);
    for (let i = 0; i < 4; i++) assert.equal((await tryLogin()).status, 401);
  });
}


test("ログイン：成功しても IP の失敗は残り，同時要求で20回に達したら以降は拒否する", async () => {
  const { password } = await makeEditor();
  for (let i = 0; i < 19; i++) assert.equal((await tryLogin(`user-${i}`)).status, 401);
  assert.equal((await tryLogin("writer", password)).status, 200);
  const pair = await Promise.all([tryLogin("other-a"), tryLogin("other-b")]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [401, 429]);
  assert.equal((await tryLogin("writer", password)).data.error, "too_many");
  assert.equal(env.LOGIN_LIMITER.storage.db.prepare("SELECT count(*) AS n FROM ip_failures").get().n, 20);
});

test("ログイン確定後に同じIDを再登録しても旧アカウントを書き戻さず，旧セッションを受け付けない", async () => {
  const { token, password, create } = await makeEditor();
  const prior = await tryLogin("writer", password);
  const priorKey = [...env.ACCOUNTS.store.keys()].find((k) => k.startsWith("sess:writer:"));
  const priorSession = env.ACCOUNTS.store.get(priorKey);
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const put = env.ACCOUNTS.put.bind(env.ACCOUNTS);
  env.ACCOUNTS.put = async (key, ...args) => {
    if (key.startsWith("last-login:")) {
      started.resolve();
      await resume.promise;
    }
    return put(key, ...args);
  };
  const pending = tryLogin("writer", password);
  await started.promise;
  assert.equal((await call("/accounts/writer", { token, method: "DELETE" })).status, 200);
  const replacement = await create();
  resume.resolve();
  const old = await pending;
  assert.equal(old.status, 401);
  assert.equal(old.data.token, undefined);
  // 古いセッションが KV の一覧に反映されず，削除後にも残った場合．
  env.ACCOUNTS.store.set(priorKey, priorSession);
  assert.equal((await call("/auth/me", { token: prior.data.token })).status, 401);
  assert.equal((await tryLogin("writer", password)).status, 401);
  assert.equal((await tryLogin("writer", replacement.data.password)).status, 200);
});

test("ロック解除の障害時には再発行前のパスワードとセッションを保つ", async () => {
  const { token, password } = await makeEditor();
  const session = (await tryLogin("writer", password)).data.token;
  env.LOGIN_LIMITER.broken = true;
  const res = await call("/accounts/writer", { token, method: "PATCH", body: { unlock: true, resetPassword: true } });
  assert.equal(res.status, 503);
  assert.equal((await call("/auth/me", { token: session })).status, 200);
  env.LOGIN_LIMITER.broken = false;
  assert.equal((await tryLogin("writer", password)).status, 200);
});

// ===== お問い合わせの対応状況・通知 =====
test("既存の問い合わせは未対応・担当者なしで，既読・担当者・対応状況は別々に変更できる", async () => {
  const admin = await loginAs("boss", "admin");
  const helper = await loginAs("helper", "editor", { inbox: true });
  await loginAs("writer", "editor");
  await loginAs("newbie", "editor", { inbox: true, mustChange: true });
  const key = oldMessage(env.MESSAGES, Date.now(), 1);
  const path = "/messages/" + encodeURIComponent(key);
  const change = (token, body) => call(path, { method: "PATCH", token, body });
  const list = (await call("/messages", { token: admin })).data;
  assert.deepEqual(list.assignees.map((u) => u.id), ["boss", "helper"]);
  assert.equal(list.items[0].status, "open");
  assert.equal(list.items[0].assignee, null);
  assert.equal((await change(admin, { assignee: "writer" })).status, 400);
  assert.equal((await change(admin, { assignee: "newbie" })).status, 400);
  assert.deepEqual((await call(path, { token: admin })).data.assignees, list.assignees);
  assert.equal((await change(helper, { assignee: "helper" })).status, 403);
  assert.equal((await change(helper, { status: "invalid" })).status, 400);
  assert.equal((await change(admin, { assignee: "helper" })).status, 200);
  assert.equal((await change(helper, { status: "working" })).status, 200);
  await change(helper, { read: true });
  await change(helper, { read: false });
  const { data } = await call(path, { token: helper });
  assert.equal(data.read, false);
  assert.equal(data.status, "working");
  assert.equal(data.assignee, "helper");
  assert.equal((await change(admin, { status: "done", assignee: null })).status, 200);
  assert.equal((await call(path, { token: admin })).data.assignee, null);
  assert.equal((await call("/notifications", { token: helper })).status, 403);
});

function fakeEmail() {
  const addresses = new Map();
  const sent = [];
  const failed = new Set();
  env.CF_ACCOUNT_ID = "account";
  env.CF_EMAIL_TOKEN = "test-only";
  env.EMAIL_FROM = "lab@example.com";
  env.EMAIL = { async send(mail) {
    if (failed.has(mail.to)) throw new Error("send failed");
    sent.push(mail);
  } };
  const turnstile = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url) === SITEVERIFY) return turnstile(url, init);
    assert.equal(new URL(url).pathname, "/client/v4/accounts/account/email/routing/addresses");
    if (init.method === "POST") {
      const { email } = JSON.parse(init.body);
      addresses.set(email, null);
      return Response.json({ success: true, result: { email, verified: null } });
    }
    return Response.json({ success: true, result: [...addresses].map(([email, verified]) => ({ email, verified })) });
  };
  return { addresses, sent, failed };
}

test("通知先を確認して新着を送り，失敗した宛先だけ再送する．削除した宛先には送らない", async () => {
  const { addresses, sent, failed } = fakeEmail();
  const token = await loginAs("boss", "admin");
  const first = "first@example.com";
  const second = "second@example.com";
  const add = (email) => call("/notifications", { token, method: "POST", body: { email } });
  assert.deepEqual((await add(first)).data.items, [{ email: first, verified: false }]);
  addresses.set(second, new Date().toISOString());
  await add(second);
  failed.add(second);
  assert.equal((await send(goodBody())).status, 200);
  assert.equal(sent.length, 0);
  assert.ok(logs.some((line) => line.includes("inbox_notification") && !line.includes(second)));
  addresses.set(first, new Date().toISOString());
  failed.clear();
  await worker.scheduled({}, env);
  await worker.scheduled({}, env);
  assert.deepEqual(sent.map((m) => m.to), [second]);
  assert.ok(sent[0].text.includes(env.ALLOWED_RETURN + "#/inbox"));
  for (const value of [goodBody().message, goodBody().email, goodBody().name, goodBody().subject]) {
    assert.ok(!JSON.stringify(sent).includes(value));
  }
  await call("/notifications", { token, method: "DELETE", body: { email: second } });
  await send(goodBody({ token: "another" }), { ip: "203.0.113.2" });
  assert.deepEqual(sent.map((m) => m.to), [second, first]);
});

test("3日後・7日後は担当者なしの未対応だけをまとめ，失敗後に担当が決まったものは再送しない", async (t) => {
  const { addresses, sent, failed } = fakeEmail();
  const token = await loginAs("boss", "admin");
  const email = "team@example.com";
  addresses.set(email, new Date().toISOString());
  await call("/notifications", { token, method: "POST", body: { email } });
  const start = Date.parse("2026-12-28T09:00:00+09:00");
  let time = start - 3600000;
  t.mock.method(Date, "now", () => time);
  for (let i = 0; i < 4; i++) await send(goodBody({ token: "token-" + i }), { ip: "203.0.113." + (i + 1) });
  const keys = messagePuts();
  const change = async (i, body) => {
    const token = await loginAs("boss", "admin");
    assert.equal((await call("/messages/" + encodeURIComponent(keys[i]), { token, method: "PATCH", body })).status, 200);
  };
  await change(0, { assignee: "boss" });
  await change(1, { status: "working" });
  assert.equal(sent.length, 4);
  sent.length = 0;
  time = start + 3 * DAY_MS - 1;
  await worker.scheduled({}, env);
  assert.equal(sent.length, 0);
  time = start + 3 * DAY_MS;
  failed.add(email);
  await worker.scheduled({}, env);
  failed.clear();
  await worker.scheduled({}, env);
  await worker.scheduled({}, env);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /3日.*2件/);
  time = start + 7 * DAY_MS;
  failed.add(email);
  await worker.scheduled({}, env);
  failed.clear();
  await change(2, { assignee: "boss" });
  await worker.scheduled({}, env);
  await worker.scheduled({}, env);
  assert.equal(sent.length, 2);
  assert.match(sent[1].text, /7日.*1件/);
});

test("導入初日の朝9時に，受付後の最初の朝9時から7日目の既存分を通知する", async (t) => {
  const { addresses, sent } = fakeEmail();
  const time = Date.parse("2026-12-28T09:00:00+09:00");
  t.mock.method(Date, "now", () => time);
  const token = await loginAs("boss", "admin");
  const email = "team@example.com";
  addresses.set(email, new Date(time).toISOString());
  await call("/notifications", { token, method: "POST", body: { email } });
  // 前週の朝9時の直前は7日目，ちょうど9時なら翌日が起点で6日目
  oldMessage(env.MESSAGES, time - 7 * DAY_MS - 1, 1);
  oldMessage(env.MESSAGES, time - 7 * DAY_MS, 2);
  oldMessage(env.MESSAGES, time - 8 * DAY_MS - 1, 3);
  await worker.scheduled({}, env);
  await worker.scheduled({}, env);
  assert.deepEqual(sent.map((m) => m.text.split("\n")[0]), [
    "未対応のお問い合わせ（受付から3日）が1件あります．",
    "未対応のお問い合わせ（受付から7日）が1件あります．",
  ]);
});
