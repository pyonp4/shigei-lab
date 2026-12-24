// Content Security Policy（CSP）と，危ないリンクを動かさないこと（#100・#116）
// - 各ページを開いても CSP の違反が出ない（違反は fixtures.js の pageIssues でも全テストで確かめている）
// - お問い合わせページで，Turnstile（確認欄）が CSP の下でも読み込まれて表示される
// - CSP が効いていて，ページ内に差し込んだスクリプトは動かない
// - ニュースのタイトルに javascript: などのリンクを書いても，リンクにならない
import { readdirSync } from "node:fs";
import { test, expect, mockTurnstile } from "./fixtures.js";
import { ROOT } from "./helpers.js";

const PAGES = readdirSync(ROOT + "docs").filter((f) => f.endsWith(".html"));
const REDIRECTS = ["about.html", "news-ishin2026.html", "news-lab-intro.html"];

// ページの中で起きた CSP の違反（securitypolicyviolation）を window.__csp に集める
async function watchCsp(page) {
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
}
const violations = (page) => page.evaluate(() => window.__csp);

for (const file of PAGES) {
  test(`${file} を開いても CSP の違反が出ない`, async ({ page }) => {
    await watchCsp(page);
    if (file === "contact.html") await mockTurnstile(page);
    await page.goto(file);
    // 移るページ（about.html など）は，移った先で確かめる
    if (REDIRECTS.includes(file)) await page.waitForURL((url) => !url.pathname.endsWith(`/${file}`));
    await page.waitForLoadState("load");
    expect(await violations(page)).toEqual([]);
  });
}

test("お問い合わせ：CSP の下でも Turnstile の確認欄が読み込まれて表示される（#116）", async ({ page }) => {
  await watchCsp(page);
  await mockTurnstile(page);
  await page.goto("contact.html");
  await expect(page.locator("[data-fake-turnstile]")).toHaveCount(1);
  expect(await page.evaluate(() => window.__turnstileCalls.render)).toBe(1);
  expect(await violations(page)).toEqual([]);
});

test("CSP が効いていて，ページ内に差し込んだスクリプトとイベント属性は動かない", async ({ page, pageIssues }) => {
  pageIssues.allow(/CSP の違反/);
  await watchCsp(page);
  await page.goto("index.html");
  await page.waitForLoadState("load");
  const ran = await page.evaluate(async () => {
    window.__ran = [];
    const s = document.createElement("script");
    s.textContent = "window.__ran.push('inline')";
    document.head.append(s);
    const box = document.createElement("div");
    box.innerHTML = '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" onerror="window.__ran.push(\'onerror\')" onload="window.__ran.push(\'onload\')">';
    document.body.append(box);
    await new Promise((r) => setTimeout(r, 300));
    return window.__ran;
  });
  expect(ran).toEqual([]);
  expect((await violations(page)).some((v) => v.startsWith("script-src"))).toBe(true);
});

test("ニュースのタイトルの javascript: などのリンクは，リンクにならない", async ({ page }) => {
  const dialogs = [];
  page.on("dialog", (d) => {
    dialogs.push(d.message());
    return d.dismiss();
  });
  const evil = [
    "[普通](https://example.com/)",
    "[js](javascript:alert(1))",
    "[大文字](JaVaScRiPt:alert(2))",
    "[制御文字](\u0001javascript:alert(3))",
    "[data](data:text/html,x)",
    "<img src=x onerror=alert(4)>",
  ].join(" ");
  await page.route("**/data/news.json", (route) =>
    route.fulfill({
      json: { items: [{ id: "2026-01-01-news", date: "2026-01-01", category: "news", title_ja: evil, title_en: evil }] },
    })
  );
  await page.goto("news.html");
  const item = page.locator(".news-list .news-item").first();
  await expect(item).toContainText("制御文字");
  const hrefs = await item.locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  expect(hrefs).toEqual(["https://example.com/"]);
  await expect(item.locator("img")).toHaveCount(0);
  // 英語に切り替えても（data-en を入れ替えても）同じ
  // （スマホの幅ではメニューの中にあるので，ボタンを直接押す）
  await page.evaluate(() => document.querySelector('.lang-switch button[data-lang="en"]').click());
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  expect(await item.locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href")))).toEqual(["https://example.com/"]);
  await expect(item.locator("img")).toHaveCount(0);
  expect(dialogs).toEqual([]);
});
