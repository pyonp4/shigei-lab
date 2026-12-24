// worker.js の /contact（お問い合わせの受け付け）を確かめるテスト
//   node --test auth-worker/worker.test.mjs
// Cloudflare に送る代わりに fetch を差し替え，KV（MESSAGES）も書き込みを数えるだけの偽物にする
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

const ORIGIN = "https://pyonp4.github.io";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

// 書き込み（put）を記録する KV の偽物
function fakeKV() {
  const store = new Map();
  const puts = [];
  return {
    puts,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value, options) {
      puts.push(key);
      store.set(key, value);
    },
    async delete(key) {
      store.delete(key);
    },
    async list() {
      return { keys: [], list_complete: true };
    },
  };
}

let env;
let siteverify; // Siteverify の代わりに返すもの（関数なら呼んだ結果）
let siteverifyCalls;
const realFetch = globalThis.fetch;

beforeEach(() => {
  env = {
    ALLOWED_RETURN: `${ORIGIN}/shigei-lab/admin/`,
    MESSAGES: fakeKV(),
    TURNSTILE_SECRET_KEY: "secret-for-test",
  };
  siteverify = { success: true, hostname: "pyonp4.github.io", action: "contact", "error-codes": [] };
  siteverifyCalls = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), SITEVERIFY, "Siteverify 以外には送らない");
    siteverifyCalls.push(Object.fromEntries(init.body));
    const r = typeof siteverify === "function" ? await siteverify() : siteverify;
    return r instanceof Response ? r : Response.json(r);
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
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

async function send(body, { origin = ORIGIN, raw } = {}) {
  const res = await worker.fetch(
    new Request("https://shigei-lab-auth.example.workers.dev/contact", {
      method: "POST",
      headers: { origin, "content-type": "application/json", "cf-connecting-ip": "203.0.113.1" },
      body: raw ?? JSON.stringify(body),
    }),
    env
  );
  return { status: res.status, data: await res.json() };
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

test("続けて送られたものは 429 にし，2件目は保存しない", async () => {
  assert.equal((await send(goodBody())).status, 200);
  const second = await send(goodBody());
  assert.equal(second.status, 429);
  assert.equal(messagePuts().length, 1);
});

test("保存する内容は，送られた欄だけ（トークンは保存しない）", async () => {
  await send(goodBody({ extra: "x", lang: "fr", page: 42 }));
  const key = messagePuts()[0];
  const saved = JSON.parse(await env.MESSAGES.get(key));
  assert.deepEqual(Object.keys(saved).sort(), ["at", "email", "lang", "message", "name", "page", "read", "subject"]);
  assert.equal(saved.lang, "ja");
  assert.equal(saved.page, "");
});
