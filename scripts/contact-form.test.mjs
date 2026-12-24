// お問い合わせフォームの送信と Turnstile の動きを確かめる
// node --test scripts/contact-form.test.mjs
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../docs/js/main.js", import.meta.url), "utf8");
const productionEndpoint = "https://shigei-lab-auth.shigei-pluto.workers.dev/contact";
const values = {
  name: "鹿児島 太郎",
  email: "taro@example.com",
  subject: "見学の相談",
  message: "研究室を見学したいです．",
  website: "",
};

// ブラウザのフォームと Turnstile を置き換え、実際の送信処理を動かす
function setup({ hostname = "localhost", search = "", lang = "ja", resetWidget = () => {} } = {}) {
  const fieldset = { disabled: true }; // HTML では使えないようにしてある（JavaScript が動いたときだけ使える）
  const button = { innerHTML: "送信する" };
  const status = { textContent: "" };
  const captchaStatus = { textContent: "" };
  const elements = Object.fromEntries(Object.entries(values).map(([name, value]) => [
    name, { id: `cf-${name}`, value, addEventListener() {}, removeAttribute() {} },
  ]));
  let submit;
  const form = {
    dataset: { endpoint: productionEndpoint, sitekey: "production-sitekey" },
    elements,
    querySelector: (selector) => selector === "fieldset" ? fieldset : button,
    querySelectorAll: () => Object.values(elements),
    addEventListener: (_, handler) => { submit = handler; },
    reset: () => Object.values(elements).forEach((input) => { input.value = ""; }),
  };
  const byId = {
    "contact-form": form,
    "cf-status": status,
    "cf-captcha-status": captchaStatus,
    "cf-captcha": {},
  };
  const requests = [];
  let options;
  let resets = 0;
  let response = () => Response.json({ ok: true });
  const navigations = []; // ページの移動（location.href などへの代入）を記録する
  const window = {
    turnstile: {
      render: (_, config) => { options = config; return "widget"; },
      reset: () => { resets++; resetWidget(); },
    },
  };
  runInNewContext(script + "\nsetupContactForm();", {
    document: {
      documentElement: { lang },
      addEventListener() {},
      getElementById: (id) => byId[id] || null,
      createElement: () => ({}),
      head: { append() {} },
    },
    location: {
      hostname, search, pathname: "/docs/contact.html",
      set href(v) { navigations.push(v); },
      assign: (v) => navigations.push(v),
      replace: (v) => navigations.push(v),
    },
    URLSearchParams,
    window,
    setTimeout() {},
    fetch: async (url, init) => {
      requests.push({ url, method: init.method, body: JSON.parse(init.body) });
      return response();
    },
  });
  window.onTurnstileLoad();
  return {
    form, fieldset, status, captchaStatus, options, requests, navigations,
    get resets() { return resets; },
    respond: (fn) => { response = fn; },
    submit: (event = { preventDefault() {} }) => submit(event),
  };
}

test("送信成功後の認証エラーとその解消で送信結果が消えない", async () => {
  const page = setup();
  page.options.callback("first-token");
  await page.submit();
  assert.match(page.status.textContent, /送信しました/);
  assert.equal(page.resets, 1);
  assert.equal(page.form.elements.message.value, "");

  page.options["error-callback"]();
  assert.match(page.captchaStatus.textContent, /確認でエラー/);
  assert.match(page.status.textContent, /送信しました/);

  page.options.callback("next-token");
  assert.equal(page.captchaStatus.textContent, "");
  assert.match(page.status.textContent, /送信しました/);
});

test("通信が切れた後は入力を残し、新しいトークンで再送する", async () => {
  const page = setup({ lang: "en" });
  page.respond(() => { throw new TypeError("Network error"); });
  page.options.callback("used-token");
  await page.submit();
  assert.match(page.status.textContent, /could not be sent/);
  assert.equal(page.resets, 1);
  assert.equal(page.fieldset.disabled, false);
  for (const [name, value] of Object.entries(values)) {
    assert.equal(page.form.elements[name].value, value);
  }

  await page.submit();
  assert.equal(page.requests.length, 1);
  assert.match(page.captchaStatus.textContent, /not complete/);
  assert.match(page.status.textContent, /could not be sent/);

  page.respond(() => Response.json({ ok: true }));
  page.options.callback("new-token");
  await page.submit();
  assert.equal(page.requests[1].body.token, "new-token");
  assert.equal(page.resets, 2);
  assert.match(page.status.textContent, /has been sent/);
});

test("Worker が認証を断った後も入力を残してリセットする", async () => {
  const page = setup();
  page.respond(() => Response.json({ error: "captcha" }, { status: 403 }));
  page.options.callback("expired-token");
  await page.submit();
  assert.equal(page.resets, 1);
  assert.match(page.status.textContent, /確認ができませんでした/);
  assert.equal(page.form.elements.message.value, values.message);
});

// 送りすぎ・受付の上限・受け付けられないときは，入力を残して日英で案内する（メールの案内つき）
const limitCases = [
  ["too_many", 429, /1分ほどたってから.*メールアドレスへ/, /about a minute.*email address/],
  ["daily_limit", 429, /今日のお問い合わせの受け付けは終わりました．日本時間の9時に再開します．.*メールアドレスへ/, /today's limit.*9:00 JST.*email address/],
  ["unavailable", 503, /送信できませんでした．.*メールアドレスへ/, /could not be sent.*email address/],
];
for (const [error, status, ja, en] of limitCases) {
  for (const lang of ["ja", "en"]) {
    test(`${error}（${status}）のとき，入力を残して案内する（${lang}）`, async () => {
      const page = setup({ lang });
      page.respond(() => Response.json({ error, retryAfter: 60 }, { status }));
      page.options.callback("token");
      await page.submit();
      assert.match(page.status.textContent, lang === "ja" ? ja : en);
      assert.equal(page.form.elements.message.value, values.message);
      assert.equal(page.fieldset.disabled, false);
      assert.equal(page.resets, 1);
    });
  }
}

test("認証のリセット自体が失敗しても送信結果を維持する", async () => {
  const page = setup({ resetWidget: () => { throw new Error("Reset failed"); } });
  page.options.callback("used-token");
  await page.submit();
  assert.match(page.status.textContent, /送信しました/);
  assert.match(page.captchaStatus.textContent, /確認でエラー/);
  assert.equal(page.fieldset.disabled, false);
});

for (const hostname of ["localhost", "127.0.0.1"]) {
  test(`${hostname} では endpoint の指定なしでも手元の Worker に送る`, async () => {
    const page = setup({ hostname });
    assert.equal(page.options.sitekey, "1x00000000000000000000AA");
    page.options.callback("test-token");
    await page.submit();
    assert.equal(page.requests[0].url, `http://${hostname}:8787/contact`);
  });
}

test("手元では endpoint を指定できる", async () => {
  const endpoint = "http://localhost:9000/contact";
  const page = setup({ search: `?endpoint=${endpoint}` });
  page.options.callback("test-token");
  await page.submit();
  assert.equal(page.requests[0].url, endpoint);
});

test("公開サイトでは endpoint とテスト用キーの指定を無視する", async () => {
  const page = setup({
    hostname: "pyonp4.github.io",
    search: "?endpoint=http://localhost:8787/contact&turnstile=fail",
  });
  assert.equal(page.options.sitekey, "production-sitekey");
  page.options.callback("production-token");
  await page.submit();
  assert.equal(page.requests[0].url, productionEndpoint);
});

test("入力欄は，送る処理の準備ができてから使えるようにする（JavaScript が動かないときは使えないまま）", () => {
  const page = setup();
  assert.equal(page.fieldset.disabled, false);
});

test("通信が切れても，ページを移動せず，入力した内容を URL に付けない", async () => {
  for (const fail of [() => { throw new TypeError("Network error"); }, () => new Response("<html>", { status: 502 })]) {
    const page = setup({ hostname: "pyonp4.github.io" });
    page.respond(fail);
    page.options.callback("token");
    let prevented = 0;
    await page.submit({ preventDefault() { prevented++; } });
    assert.equal(prevented, 1, "ブラウザのふつうの送信（URL に付けて送ることがある）を止める");
    assert.deepEqual(page.navigations, []);
    assert.equal(page.requests.length, 1);
    assert.equal(page.requests[0].method, "POST");
    assert.equal(page.requests[0].url, productionEndpoint, "送り先の URL に入力した内容を付けない");
    assert.match(page.status.textContent, /送信できませんでした/);
  }
});

test("入力が足りないときも，ふつうの送信は止める", async () => {
  const page = setup();
  page.form.elements.name.value = "";
  Object.assign(page.form.elements.name, { focus() {}, after() {}, setAttribute() {} });
  let prevented = 0;
  await page.submit({ preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
  assert.equal(page.requests.length, 0);
  assert.deepEqual(page.navigations, []);
});

test("contact.html：フォームは post で，入力欄は最初は使えず，JavaScript がないときの案内がある", () => {
  const html = readFileSync(new URL("../docs/contact.html", import.meta.url), "utf8");
  const form = html.match(/<form[^>]*id="contact-form"[^>]*>/)[0];
  assert.match(form, /method="post"/);
  assert.match(html, /<fieldset class="contact-form__fields" disabled>/);
  assert.match(html, /<noscript>[\s\S]*shigei@ibe\.kagoshima-u\.ac\.jp[\s\S]*<\/noscript>/);
  // 個人情報の取り扱い（利用目的・保管期間・問い合わせ先）を日英で出す
  const privacy = html.match(/<div class="form-privacy">[\s\S]*?<\/div>/)[0];
  for (const ja of ["利用目的", "180日", "問い合わせ先"]) assert.ok(privacy.includes(ja), ja);
  for (const en of ["Purpose", "180 days", "Contact:"]) assert.ok(privacy.includes(en), en);
  assert.doesNotMatch(privacy.replace(/data-en="[^"]*"/g, ""), /[、。]/, "句読点は「，」「．」");
});
