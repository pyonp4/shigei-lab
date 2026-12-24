// 公開ページの表示・主要リンク・スマホ表示（#124）
// - すべての公開ページが開き，見出しと本文が出る（読み込みエラーと JavaScript のエラーは fixtures.js がテストの終わりに確かめる）
// - 横スクロールが出ない（スマホの幅375pxでも）
// - トップから主要なページとお問い合わせへ移動できる
import { test, expect } from "./fixtures.js";
import { readResearch, globalNav, pageOverflow } from "./helpers.js";

// [ファイル, 見出し（h1）]．研究詳細は content/research/*.md の題名から作る
const PAGES = [
  ["index.html", "重井研究室"],
  ["news.html", "ニュース"],
  ["research.html", "研究紹介"],
  ["seminar.html", "ゼミ紹介"],
  ["events.html", "行事紹介"],
  ["members.html", "メンバー"],
  ["careers.html", "就職先"],
  ["contact.html", "お問い合わせ"],
  ...readResearch().map((r) => [r.page, r.title_ja]),
];

test("研究詳細のページが6件以上ある", () => {
  expect(PAGES.filter(([file]) => /^research\d+\.html$/.test(file)).length).toBeGreaterThanOrEqual(6);
});

for (const [file, heading] of PAGES) {
  test(`${file} が表示され，横スクロールがない`, async ({ page }) => {
    const res = await page.goto(file);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(page.locator("header.site-header")).toBeVisible();
    await expect(page.locator("main")).toContainText(/\S{10,}/);
    await page.waitForLoadState("load");
    expect(await pageOverflow(page), "ページの幅が画面からはみ出していないこと").toBeLessThanOrEqual(0);
  });
}

test("トップから主要なページへメニューで移動できる", async ({ page }) => {
  const targets = [
    ["ニュース", /news\.html$/, "ニュース"],
    ["研究紹介", /research\.html$/, "研究紹介"],
    ["ゼミ紹介", /seminar\.html$/, "ゼミ紹介"],
    ["行事紹介", /events\.html$/, "行事紹介"],
    ["メンバー", /members\.html$/, "メンバー"],
    ["就職先", /careers\.html$/, "就職先"],
    ["ホーム", /index\.html$/, "重井研究室"],
  ];
  await page.goto("index.html");
  for (const [label, url, heading] of targets) {
    const nav = await globalNav(page);
    await nav.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(url);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
  }
});

test("トップからお問い合わせへ移動できる", async ({ page }) => {
  await page.goto("index.html");
  await page.locator("footer").getByRole("link", { name: "お問い合わせ", exact: true }).click();
  await expect(page).toHaveURL(/contact\.html$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("お問い合わせ");
  await expect(page.locator("#contact-form")).toBeVisible();
});

test("トップの「研究を見る」から研究紹介へ移動できる", async ({ page }) => {
  await page.goto("index.html");
  await page.getByRole("link", { name: "研究を見る" }).click();
  await expect(page).toHaveURL(/research\.html$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("研究紹介");
});
