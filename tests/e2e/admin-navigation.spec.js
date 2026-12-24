// 編集画面（docs/admin/）の入口と，お試しモードでのページの移動（#129）
// - ふつうに開くとログインの画面だけが出て，編集の画面は出ない（本物のログイン・GitHub・Worker には通信しない．fixtures.js で止める）
// - 手元（127.0.0.1）で ?demo を付けると，ログインせずに手元のファイルで画面を確かめられる（お試しモード）
import { test, expect } from "./fixtures.js";

const PAGES = [
  ["ラボニュース", "#/news"],
  ["メンバー", "#/members"],
  ["就職先", "#/careers"],
  ["行事紹介", "#/events"],
  ["お問い合わせ", "#/inbox"],
  ["アクセス解析", "#/analytics"],
  ["ダッシュボード", "#/"],
];

const h1 = (page) => page.locator("main h1");
const sideNav = (page) => page.getByRole("navigation", { name: "編集画面のメニュー" });

// スマホの幅ではメニューを開いてから押す
async function openMenuIfNeeded(page) {
  const button = page.locator("#menu-btn");
  if ((await button.isVisible()) && (await button.getAttribute("aria-expanded")) !== "true") await button.click();
}

test("ログインしていないときは，ログインの画面だけが出て，編集の画面は出ない", async ({ page }) => {
  await page.goto("admin/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("編集画面にログイン");
  await expect(page.getByLabel("ログインID")).toBeVisible();
  await expect(page.getByLabel("パスワード", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "ログイン", exact: true })).toBeVisible();
  const github = page.getByRole("link", { name: "GitHubでログイン" });
  await expect(github).toBeVisible();
  await expect(github).toHaveAttribute("href", /\/login\?return=/);

  await expect(sideNav(page)).toBeHidden();
  await expect(page.locator("#menu-btn")).toBeHidden();
  await expect(page.getByText("お試しモード")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "ダッシュボード" })).toHaveCount(0);
});

test("ログインIDとパスワードが空のままでは，入れるよう案内する（通信しない）", async ({ page, blockedRequests }) => {
  await page.goto("admin/");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("ログインIDとパスワードを入れてください．");
  await expect(page.getByLabel("ログインID")).toBeFocused();
  expect(blockedRequests.filter((r) => r.url.includes("/auth/login"))).toEqual([]);
});

test("お試しモードでダッシュボードと案内が出て，各ページへ移動できる", async ({ page }) => {
  await page.goto("admin/?demo");
  await expect(h1(page)).toHaveText("ダッシュボード");
  await expect(page.getByText("お試しモード（保存されません）")).toBeVisible();

  for (const [label, hash] of PAGES) {
    await openMenuIfNeeded(page);
    const link = sideNav(page).getByRole("link", { name: label });
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${hash.replace("/", "\\/")}$`));
    await expect(h1(page)).toHaveText(label);
    // 今のページがメニューで印が付く（スマホではメニューが閉じているので，見えなくても確かめる）
    await expect(page.locator('#nav a[aria-current="page"]')).toHaveAttribute("data-page", hash.slice(2));
    await expect(page.locator("main .notice--error")).toHaveCount(0);
  }
});

test("スマホの幅では，編集画面のメニューを開閉できる", async ({ page, isMobile }) => {
  test.skip(!isMobile, "スマホの幅だけで出るメニューのボタン");
  await page.goto("admin/?demo");
  await expect(h1(page)).toHaveText("ダッシュボード");
  const button = page.getByRole("button", { name: "メニュー" });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(sideNav(page)).toBeHidden();

  await button.click();
  await expect(sideNav(page)).toBeVisible();
  await expect(page.locator("#menu-btn")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#menu-btn")).toHaveText("閉じる");

  await page.locator("#menu-btn").click();
  await expect(sideNav(page)).toBeHidden();
  await expect(page.locator("#menu-btn")).toHaveText("メニュー");

  // メニューから移動すると，メニューは閉じる
  await page.locator("#menu-btn").click();
  await sideNav(page).getByRole("link", { name: "就職先" }).click();
  await expect(h1(page)).toHaveText("就職先");
  await expect(sideNav(page)).toBeHidden();
  await expect(page.locator("#menu-btn")).toHaveAttribute("aria-expanded", "false");
});
