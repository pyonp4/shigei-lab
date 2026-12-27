// 編集画面（docs/admin/）のログイン（#99・#109・#129）
// - 「GitHubでログイン」から戻ると，URL の #ghcode=…（1回だけ使える引換券）を Worker のログインの合言葉（sg_…）に替え，URL から消す
// - GitHub の合言葉（トークン）は，sessionStorage にも localStorage にも置かない．前の仕組みで残ったものは読まずに消す
// - ログインの方法にかかわらず，GitHub への読み書きは Worker（/gh）を通し，api.github.com には直接送らない
// 本物の Worker・GitHub には通信しない．Worker の返事は page.route() で作る（fixtures.js が外への通信を止める）
import { test, expect } from "./fixtures.js";

const WORKER = "https://shigei-lab-auth.shigei-pluto.workers.dev";
const TICKET = "T".repeat(40) + "abc"; // 43文字の引換券（架空）
const GITHUB_SESSION = `sg_octo-cat.${"G".repeat(43)}`;
const PASSWORD_SESSION = `sl_e2e-editor.${"P".repeat(43)}`;
// GitHub の合言葉らしいもの（これが画面のどこかに残ったり，送られたりしてはいけない）
const GITHUB_TOKEN_LIKE = /gho_|ghu_|ghp_|ghs_|github_pat_/;

const b64 = (text) => Buffer.from(text, "utf8").toString("base64");

// Worker の偽物．routes の「メソッド パス」に返事を決め，/gh/ はダッシュボードが読むものをそれらしく返す
async function mockWorker(page, routes = {}) {
  const calls = [];
  await page.route(`${WORKER}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const origin = req.headers().origin || "*";
    const headers = {
      "access-control-allow-origin": origin,
      "access-control-allow-headers": "authorization, content-type, accept, x-github-api-version",
      "access-control-allow-methods": "GET, POST, PATCH, DELETE",
      vary: "origin",
    };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const call = { method: req.method(), path: url.pathname, auth: req.headers().authorization || "", body: req.postData() || "" };
    calls.push(call);
    let reply = routes[`${req.method()} ${url.pathname}`];
    if (typeof reply === "function") reply = await reply(call);
    if (!reply && url.pathname.startsWith("/gh/")) reply = { body: githubReply(url.pathname) };
    if (!reply && url.pathname === "/auth/setup") reply = { body: { needed: false } };
    if (!reply && url.pathname === "/stats") reply = { status: 501, body: { error: "not_configured", message: "アクセス数の設定がまだです" } };
    if (!reply) reply = { status: 404, body: { error: "not_found", message: "見つかりません" } };
    return route.fulfill({ status: reply.status || 200, headers, contentType: "application/json", body: JSON.stringify(reply.body) });
  });
  return calls;
}

// /gh/repos/pyonp4/shigei-lab/… の返事（ダッシュボードが読むもの）
function githubReply(path) {
  const rest = path.replace(/^\/gh\/repos\/[^/]+\/[^/]+\//, "");
  if (rest === "actions/runs") return { workflow_runs: [] };
  if (rest === "commits") return [];
  if (rest.startsWith("contents/")) {
    const file = rest.slice("contents/".length);
    if (!/\.[a-z]+$/.test(file)) return []; // フォルダ
    return { content: b64(file.endsWith(".json") ? '{"items":[]}' : ""), sha: "e2e" };
  }
  return {};
}

const me = (user, extra = {}) => ({ body: { user: { inbox: false, mustChange: false, ...user }, githubKey: "app", githubTokenExpires: null, ...extra } });
const githubMe = me({ id: "octo-cat", name: "オクト キャット", role: "editor", github: "Octo-Cat" }, { via: "github" });

// sessionStorage と localStorage の中身をすべて
const storage = (page) =>
  page.evaluate(() => ({
    session: Object.fromEntries(Object.entries(sessionStorage)),
    local: Object.fromEntries(Object.entries(localStorage)),
  }));

// 左のメニューの項目（data-page はページの場所．password・inbox・accounts・log など）
const navLink = (page, id) => page.locator(`#nav a[data-page="${id}"]`);
const toGithub = (blockedRequests) => blockedRequests.filter((r) => /^https:\/\/(api\.)?github\.com\//.test(r.url));

test("GitHubでログインから戻ると，引換券を Worker の合言葉に替えて URL から消し，GitHub の合言葉はどこにも置かない", async ({ page, blockedRequests }) => {
  const calls = await mockWorker(page, {
    "POST /auth/github": { body: { token: GITHUB_SESSION, user: githubMe.body.user } },
    "GET /auth/me": githubMe,
  });
  await page.goto(`admin/#ghcode=${TICKET}`);
  await expect(page.locator("main h1")).toHaveText("ダッシュボード");
  await expect(page.locator("#user")).toContainText("オクト キャット");
  await expect(page).not.toHaveURL(/ghcode/);

  // 引換券は1回だけ，合言葉を付けずに送る
  const exchanges = calls.filter((c) => c.path === "/auth/github");
  expect(exchanges).toHaveLength(1);
  expect(JSON.parse(exchanges[0].body)).toEqual({ code: TICKET });
  expect(exchanges[0].auth).toBe("");

  // その後のお願いは，すべて Worker の合言葉（sg_…）で Worker に送る
  await expect.poll(() => calls.filter((c) => c.path.startsWith("/gh/")).length).toBeGreaterThan(0);
  for (const c of calls.filter((c) => c.path !== "/auth/github" && c.path !== "/auth/setup")) expect(c.auth, c.path).toBe(`Bearer ${GITHUB_SESSION}`);
  expect(toGithub(blockedRequests)).toEqual([]);

  // 覚えているのは Worker の合言葉だけ
  const saved = await storage(page);
  expect(Object.values(saved.session)).toEqual([GITHUB_SESSION]);
  expect(JSON.stringify(saved)).not.toMatch(GITHUB_TOKEN_LIKE);
  expect(JSON.stringify(saved)).not.toContain(TICKET);

  // GitHub でログインした人は編集者．パスワード・お問い合わせ・アカウント・操作の記録はメニューに出ない
  // （スマホの幅ではメニューが閉じているので，見えなくても数える）
  await expect(navLink(page, "news")).toHaveCount(1);
  for (const id of ["password", "inbox", "accounts", "log"]) await expect(navLink(page, id)).toHaveCount(0);
});

test("引換券が使えない（期限切れ・使用済み）ときは，ログインの画面に理由を出し，何も覚えない", async ({ page }) => {
  const calls = await mockWorker(page, {
    "POST /auth/github": { status: 400, body: { error: "ghcode", message: "GitHub でのログインをやり直してください（時間が経ちすぎたか，すでに使われました）" } },
  });
  await page.goto(`admin/#ghcode=${TICKET}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("編集画面にログイン");
  await expect(page.locator(".notice--error")).toHaveText("GitHub でのログインをやり直してください（時間が経ちすぎたか，すでに使われました）．");
  await expect(page).not.toHaveURL(/ghcode/);
  expect(calls.filter((c) => c.path === "/auth/me")).toEqual([]);
  expect(await storage(page)).toEqual({ session: {}, local: {} });
});

test("前の仕組みで残った GitHub の合言葉（#token=… や sessionStorage・localStorage）は，読まずに消し，どこにも送らない", async ({ page, blockedRequests }) => {
  const calls = await mockWorker(page);
  await page.goto("admin/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("編集画面にログイン");
  await page.evaluate(() => {
    sessionStorage.setItem("shigeiLabAdminToken", "gho_oldtokenfromtheoldflow0000000000000");
    localStorage.setItem("shigeiLabAdminToken", "gho_oldtokenfromtheoldflow0000000000000");
  });
  await page.goto("admin/#token=gho_oldtokenfromtheurl000000000000000000");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("編集画面にログイン");
  await expect(page).not.toHaveURL(/token=/);
  const saved = await storage(page);
  expect(JSON.stringify(saved)).not.toMatch(GITHUB_TOKEN_LIKE);
  expect(calls.filter((c) => GITHUB_TOKEN_LIKE.test(c.auth))).toEqual([]);
  expect(calls.filter((c) => c.path === "/auth/me")).toEqual([]);
  expect(toGithub(blockedRequests)).toEqual([]);
});

test("ID とパスワードでログインしても，読み書きはすべて Worker を通し，覚えるのは Worker の合言葉だけ", async ({ page, blockedRequests }) => {
  const user = { id: "e2e-editor", name: "テスト 編集者", role: "editor" };
  const calls = await mockWorker(page, {
    "POST /auth/login": { body: { token: PASSWORD_SESSION, user } },
    "GET /auth/me": me(user, { via: "password" }),
  });
  await page.goto("admin/");
  await page.getByLabel("ログインID").fill("e2e-editor");
  await page.getByLabel("パスワード", { exact: true }).fill("e2e-password-not-real");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page.locator("main h1")).toHaveText("ダッシュボード");
  await expect.poll(() => calls.filter((c) => c.path.startsWith("/gh/")).length).toBeGreaterThan(0);
  for (const c of calls.filter((c) => c.path.startsWith("/gh/"))) expect(c.auth).toBe(`Bearer ${PASSWORD_SESSION}`);
  expect(toGithub(blockedRequests)).toEqual([]);
  const saved = await storage(page);
  expect(Object.values(saved.session)).toEqual([PASSWORD_SESSION]);
  expect(saved.local).toEqual({});
  await expect(navLink(page, "password")).toHaveCount(1);
});

test("管理者のダッシュボードに，GitHub への保存に使っている鍵が出る．PAT の期限の知らせは PAT のときだけ", async ({ page }) => {
  const admin = { id: "e2e-admin", name: "テスト 管理者", role: "admin" };
  const soon = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  let key = "app";
  await mockWorker(page, {
    "GET /auth/me": () => me(admin, { via: "password", githubKey: key, githubTokenExpires: key === "pat" ? soon : null }),
    "GET /log": { body: { items: [] } },
    "GET /messages": { body: { items: [], unread: 0 } },
  });
  await page.addInitScript((token) => sessionStorage.setItem("shigeiLabAdminToken", token), `sl_e2e-admin.${"A".repeat(43)}`);
  await page.goto("admin/");
  await expect(page.locator("main h1")).toHaveText("ダッシュボード");
  await expect(page.getByText("GitHub への保存に使っている鍵：GitHub App")).toBeVisible();
  await expect(page.getByText(/研究室用の GitHub の鍵が\d+日後/)).toHaveCount(0);

  key = "pat";
  await page.reload();
  await expect(page.getByText(/GitHub への保存に使っている鍵：個人用アクセストークン/)).toBeVisible();
  await expect(page.getByText(/研究室用の GitHub の鍵が\d+日後/)).toBeVisible();
});

async function submitLogin(page, id) {
  await page.getByLabel("ログインID").fill(id);
  await page.getByLabel("パスワード", { exact: true }).fill("e2e-password-not-real");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
}

test("5回目の失敗で直ちにロックを案内し，管理者が解除したら再ログインできる", async ({ page }) => {
  const editor = { id: "e2e-editor", name: "テスト 編集者", role: "editor" };
  const admin = { id: "boss", name: "テスト 管理者", role: "admin" };
  let failures = 0;
  let locked = false;
  let unlocked = false;
  let current;
  await mockWorker(page, {
    "POST /auth/login": ({ body }) => {
      current = JSON.parse(body).id === admin.id ? admin : editor;
      if (current === admin || unlocked) return { body: { token: PASSWORD_SESSION, user: current } };
      if (!locked && ++failures < 5) return { status: 401, body: { error: "wrong", message: "ログインIDかパスワードが違います" } };
      locked = true;
      return { status: 429, body: { error: "locked", message: "このログインIDを15分間ロックしました．15分後にもう一度試してください．急ぐ場合は編集画面の管理者に連絡してください．" } };
    },
    "GET /auth/me": () => me(current, { via: "password" }),
    "GET /accounts": () => ({ body: { me: admin.id, items: [admin, { ...editor, locked }] } }),
    "PATCH /accounts/e2e-editor": ({ body }) => {
      expect(JSON.parse(body)).toEqual({ unlock: true });
      locked = false;
      unlocked = true;
      return { body: { user: editor } };
    },
    "POST /auth/logout": { body: { ok: true } },
  });
  await page.goto("admin/");
  for (let i = 0; i < 4; i++) {
    await submitLogin(page, editor.id);
    await expect(page.getByText("ログインIDかパスワードが違います．")).toBeVisible();
    await expect(page.getByLabel("パスワード", { exact: true })).toHaveValue("");
  }
  await submitLogin(page, editor.id);
  await expect(page.getByText("このログインIDを15分間ロックしました．15分後にもう一度試してください．急ぐ場合は編集画面の管理者に連絡してください．")).toBeVisible();
  await submitLogin(page, admin.id);
  await expect(page.getByRole("heading", { name: "ダッシュボード" })).toBeVisible();
  const menu = page.getByRole("button", { name: "メニュー" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("link", { name: "アカウント", exact: true }).click();
  await expect(page.getByText("ロック中（失敗が続いたため）")).toBeVisible();
  await page.getByRole("button", { name: "ロックを解く" }).click();
  await expect(page.getByText("ロック中（失敗が続いたため）")).toHaveCount(0);
  await page.getByRole("button", { name: "ログアウト" }).click();
  await submitLogin(page, editor.id);
  await expect(page.getByRole("heading", { name: "ダッシュボード" })).toBeVisible();
  await expect(navLink(page, "accounts")).toHaveCount(0);
});

for (const [status, error, message] of [
  [429, "rate", "このネットワークからのログインが集中しています．1分ほど待ってから，もう一度ログインしてください．"],
  [503, "unavailable", "ただいまログインの制限を確認できません．しばらくしてからもう一度試してください．"],
]) {
  test(`ログイン制限の応答（${status}）を案内し，自動で再送しない`, async ({ page }) => {
    const calls = await mockWorker(page, { "POST /auth/login": { status, body: { error, message } } });
    await page.goto("admin/");
    await submitLogin(page, "e2e-editor");
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    await expect(page.getByLabel("パスワード", { exact: true })).toHaveValue("");
    await expect(page.getByRole("button", { name: "ログイン", exact: true })).toBeEnabled();
    expect(calls.filter((c) => c.path === "/auth/login")).toHaveLength(1);
  });
}

test("お問い合わせ担当の編集者は対応状況だけを変更できる", async ({ page }) => {
  const user = { id: "e2e-editor", name: "テスト 編集者", role: "editor", inbox: true };
  const message = {
    id: "example", name: "テスト 送信者", email: "sender@example.com", subject: "見学の相談",
    message: "見学を希望します．", at: new Date().toISOString(), read: true,
    status: "open", assignee: "boss", assigneeName: "テスト 管理者",
  };
  const calls = await mockWorker(page, {
    "GET /auth/me": me(user, { via: "password" }),
    "GET /messages": { body: { items: [message], unread: 0 } },
    "GET /messages/example": { body: message },
    "PATCH /messages/example": { body: { id: message.id, status: "done" } },
  });
  await page.addInitScript((token) => sessionStorage.setItem("shigeiLabAdminToken", token), PASSWORD_SESSION);
  await page.goto("admin/#/inbox");
  const link = page.getByRole("link", { name: new RegExp(message.subject) });
  await expect(link).toBeVisible();
  await expect(page.getByRole("link", { name: "通知設定" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: /担当者/ })).toHaveCount(0);
  await link.click();
  await expect(page.getByText(message.assigneeName)).toBeVisible();
  await expect(page.getByRole("combobox", { name: /担当者/ })).toHaveCount(0);
  await page.getByLabel("対応状況").selectOption({ label: "対応完了" });
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByRole("status")).toHaveText("保存しました．");
  expect(calls.filter((c) => c.method === "PATCH").map((c) => JSON.parse(c.body))).toEqual([{ status: "done" }]);
});

test("お問い合わせの保存中は対応状況と担当者を選び直せず，失敗したら再入力できる", async ({ page }) => {
  const user = { id: "boss", name: "テスト 管理者", role: "admin" };
  const message = {
    id: "example", name: "テスト 送信者", email: "sender@example.com", subject: "見学の相談",
    message: "見学を希望します．", at: new Date().toISOString(), read: true,
    status: "open", assignee: null, assignees: [user],
  };
  const { promise, resolve } = Promise.withResolvers();
  await mockWorker(page, {
    "GET /auth/me": me(user, { via: "password" }),
    "GET /messages": { body: { items: [message], unread: 0 } },
    "GET /messages/example": { body: message },
    "PATCH /messages/example": () => promise,
  });
  await page.addInitScript((token) => sessionStorage.setItem("shigeiLabAdminToken", token), "sl_boss." + "A".repeat(43));
  await page.goto("admin/#/inbox/example");
  const status = page.getByLabel("対応状況");
  const person = page.getByLabel("担当者", { exact: true });
  const save = page.getByRole("button", { name: "保存する" });
  await status.selectOption({ label: "対応中" });
  await person.selectOption({ label: user.name });
  await save.click();
  await expect(status).toBeDisabled();
  await expect(person).toBeDisabled();
  await expect(save).toBeDisabled();
  resolve({ status: 503, body: { message: "保存できませんでした．" } });
  await expect(page.getByRole("status")).toHaveText("保存できませんでした．");
  await expect(status).toBeEnabled();
  await expect(person).toBeEnabled();
  await expect(save).toBeEnabled();
});
