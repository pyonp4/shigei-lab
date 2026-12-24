// お問い合わせフォームの入力・送信・エラーの表示（#128）
// - 送り先（手元では http://127.0.0.1:8787/contact）は page.route で横取りし，返事をテストの中で作る．本物の Worker には送らない
// - ロボット対策（Cloudflare Turnstile）は fixtures.js の mockTurnstile で偽物にする
// - 名前やメールアドレスは架空のもの
import { test, expect, mockTurnstile, FAKE_TURNSTILE_TOKEN } from "./fixtures.js";

const ENDPOINT = "http://127.0.0.1:8787/contact";
const INPUT = {
  name: "テスト 太郎",
  email: "taro@example.com",
  subject: "E2E テストの問い合わせ",
  message: "これは自動テストの架空のお問い合わせです．",
};

// 送り先を横取りする．reply(request) で返事を決める（既定は成功）．送られた中身は requests に入る
async function mockEndpoint(page, reply = () => ({ status: 200, json: { ok: true } })) {
  const requests = [];
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
  };
  await page.route(ENDPOINT, async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    requests.push(req.postDataJSON());
    const r = await reply(req, requests.length);
    if (r === "abort") return route.abort("connectionrefused");
    return route.fulfill({ status: r.status, headers: cors, json: r.json });
  });
  return requests;
}

const form = (page) => page.locator("#contact-form");
const status = (page) => page.locator("#cf-status");
const field = (page, name) => form(page).locator(`[name="${name}"]`);
const submit = (page) => form(page).locator('button[type="submit"]');

async function open(page, { turnstile = "pass" } = {}) {
  await mockTurnstile(page, { mode: turnstile });
  await page.goto("contact.html");
  await page.waitForLoadState("load");
  await expect(form(page)).toBeVisible();
}

// 英語の表示でも使えるよう，欄の name で探して入れる（日本語のラベルは最初のテストで確かめる）
async function fillAll(page, values = INPUT) {
  for (const [name, value] of Object.entries(values)) await field(page, name).fill(value);
}

async function expectKept(page) {
  for (const [name, value] of Object.entries(INPUT)) await expect(field(page, name)).toHaveValue(value);
  await expect(submit(page)).toBeEnabled();
}

test.afterEach(async ({ blockedRequests }) => {
  // 本物の Worker（workers.dev）には，1件も送ろうとしていない
  expect(blockedRequests.filter((r) => r.url.includes("workers.dev"))).toEqual([]);
});

test("空欄や形の正しくないメールアドレスでは，欄ごとにエラーが出て送られない．直すと消える", async ({ page }) => {
  const requests = await mockEndpoint(page);
  await open(page);
  for (const label of ["お名前", "メールアドレス（返信先）", "件名", "お問い合わせ内容"]) await expect(page.getByLabel(label)).toBeVisible();

  await submit(page).click();
  await expect(page.locator("#cf-name-error")).toHaveText("お名前を書いてください．");
  await expect(page.locator("#cf-email-error")).toHaveText("返信先のメールアドレスを書いてください．");
  await expect(page.locator("#cf-subject-error")).toHaveText("件名を書いてください．");
  await expect(page.locator("#cf-message-error")).toHaveText("お問い合わせ内容を書いてください．");
  await expect(field(page, "name")).toHaveAttribute("aria-invalid", "true");
  await expect(field(page, "name")).toBeFocused();

  await page.getByLabel("お名前").fill(INPUT.name);
  await expect(page.locator("#cf-name-error")).toHaveCount(0);
  await expect(field(page, "name")).not.toHaveAttribute("aria-invalid", /.*/);

  await fillAll(page, { ...INPUT, email: "not-an-email" });
  await submit(page).click();
  await expect(page.locator("#cf-email-error")).toHaveText("メールアドレスの形が正しくありません（例：name@example.com）．");
  await expect(page.locator(".form-error")).toHaveCount(1);
  await expect(field(page, "email")).toBeFocused();

  expect(requests).toHaveLength(0);
});

test("正しく入力して送ると，期待する中身が送られ，完了の案内が出てフォームが空になる", async ({ page }) => {
  const requests = await mockEndpoint(page);
  await open(page);
  await fillAll(page);
  await submit(page).click();

  await expect(status(page)).toContainText("送信しました．お問い合わせありがとうございます．");
  await expect(status(page)).toHaveClass(/is-ok/);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ ...INPUT, website: "", lang: "ja", page: "/docs/contact.html" });
  expect(requests[0].token).toContain(FAKE_TURNSTILE_TOKEN);
  expect(requests[0].elapsed).toBeGreaterThan(0);

  for (const name of Object.keys(INPUT)) await expect(field(page, name)).toHaveValue("");
  await expect(submit(page)).toBeEnabled();
  await expect(submit(page)).toHaveText("送信する");
});

test("続けて送られた（429）ときは少し待つよう案内し，入力はそのまま残る", async ({ page }) => {
  const requests = await mockEndpoint(page, () => ({ status: 429, json: { error: "too_many" } }));
  await open(page);
  await fillAll(page);
  await submit(page).click();
  await expect(status(page)).toContainText("続けて送られました．1分ほどたってから，もう一度送ってください．");
  await expect(status(page)).toContainText("上のメールアドレスへお送りください．");
  await expect(status(page)).toHaveClass(/is-error/);
  await expectKept(page);
  expect(requests).toHaveLength(1);
});

test("1日の受付の上限（daily_limit）のときは，再開の時刻とメールでの連絡を案内する", async ({ page }) => {
  await mockEndpoint(page, () => ({ status: 429, json: { error: "daily_limit" } }));
  await open(page);
  await fillAll(page);
  await submit(page).click();
  await expect(status(page)).toContainText("今日のお問い合わせの受け付けは終わりました．日本時間の9時に再開します．");
  await expect(status(page)).toContainText("上のメールアドレスへお送りください．");
  await expectKept(page);
});

test("通信に失敗したときはメールでの連絡を案内し，入力を残したまま送り直せる", async ({ page }) => {
  const requests = await mockEndpoint(page, (req, n) => (n === 1 ? "abort" : { status: 200, json: { ok: true } }));
  await open(page);
  await fillAll(page);
  await submit(page).click();
  await expect(status(page)).toHaveText("送信できませんでした．お手数ですが，上のメールアドレスへお送りください．");
  await expectKept(page);
  // 案内しているメールアドレスがページにある
  await expect(page.locator('main a[href^="mailto:"]').first()).toBeVisible();

  await submit(page).click();
  await expect(status(page)).toContainText("送信しました．");
  expect(requests).toHaveLength(2);
  // 送り直しでは，新しい確認の印（トークン）を使う
  expect(requests[1].token).not.toBe(requests[0].token);
});

test("英語の表示では，エラーと完了の案内も英語になり，送る中身の言語も en になる", async ({ page }) => {
  const requests = await mockEndpoint(page);
  await open(page);
  await page.getByRole("group", { name: "言語 / Language" }).getByRole("button", { name: "EN" }).click();
  await submit(page).click();
  await expect(page.locator("#cf-name-error")).toHaveText("Please enter your name.");
  await expect(page.locator("#cf-email-error")).toHaveText("Please enter your email address.");

  await fillAll(page);
  await submit(page).click();
  await expect(status(page)).toContainText("Your message has been sent. Thank you.");
  expect(requests).toHaveLength(1);
  expect(requests[0].lang).toBe("en");
});

test.describe("ロボット対策（Turnstile）", () => {
  test("確認でエラーになったときは案内を出し，送らない", async ({ page }) => {
    const requests = await mockEndpoint(page);
    await open(page, { turnstile: "error" });
    const captchaStatus = page.locator("#cf-captcha-status");
    await expect(captchaStatus).toContainText("ロボットではないことの確認でエラーが起きました．");
    await fillAll(page);
    await submit(page).click();
    await expect(captchaStatus).toContainText("ロボットではないことの確認が終わっていません．");
    await expect(captchaStatus).toContainText("上のメールアドレスへお送りください．");
    await expectKept(page);
    expect(requests).toHaveLength(0);
  });

  test("確認の仕組みを読み込めないときは案内を出し，送らない", async ({ page }) => {
    const requests = await mockEndpoint(page);
    await open(page, { turnstile: "fail-load" });
    const captchaStatus = page.locator("#cf-captcha-status");
    await expect(captchaStatus).toContainText("ロボットではないことの確認を読み込めませんでした．");
    await fillAll(page);
    await submit(page).click();
    await expect(captchaStatus).toContainText("ロボットではないことの確認を読み込めませんでした．");
    expect(requests).toHaveLength(0);
  });

  test("Worker が確認の失敗（captcha）を返したときは，確認をやり直すよう案内する", async ({ page }) => {
    await mockEndpoint(page, () => ({ status: 403, json: { error: "captcha" } }));
    await open(page);
    await fillAll(page);
    await submit(page).click();
    await expect(status(page)).toContainText("ロボットではないことの確認ができませんでした．");
    await expectKept(page);
  });
});
