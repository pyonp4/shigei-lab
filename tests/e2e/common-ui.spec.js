// 全ページ共通の操作（docs/js/main.js）：言語の切り替え，文字サイズ，スマホのメニュー，QR コード（#125）
// テストごとにブラウザの保存（localStorage）は空から始まる
import { test, expect } from "./fixtures.js";
import { globalNav } from "./helpers.js";

const h1 = (page) => page.getByRole("heading", { level: 1 });

test.describe("言語の切り替え", () => {
  test("EN に切り替えると英語になり，ページを移っても再読み込みしても保たれ，JA に戻せる", async ({ page }) => {
    await page.goto("index.html");
    const langs = page.getByRole("group", { name: "言語 / Language" });
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect(langs.getByRole("button", { name: "JA" })).toHaveAttribute("aria-pressed", "true");

    await langs.getByRole("button", { name: "EN" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(langs.getByRole("button", { name: "EN" })).toHaveAttribute("aria-pressed", "true");
    await expect(h1(page)).toHaveText("Shigei Lab");
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    await expect(page).toHaveTitle("Shigei Lab | Kagoshima University");

    // メニューで移動しても英語のまま
    const nav = await globalNav(page);
    await expect(nav.getByRole("link", { name: "News", exact: true })).toBeVisible();
    await nav.getByRole("link", { name: "Members", exact: true }).click();
    await expect(page).toHaveURL(/members\.html$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(h1(page)).toHaveText("Members");

    // 再読み込みしても英語のまま
    await page.reload();
    await expect(h1(page)).toHaveText("Members");

    // JA に戻す
    await page.getByRole("group", { name: "言語 / Language" }).getByRole("button", { name: "JA" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect(h1(page)).toHaveText("メンバー");
    await page.goto("news.html");
    await expect(h1(page)).toHaveText("ニュース");
  });
});

test.describe("文字サイズ", () => {
  const choose = async (page, label) => {
    await page.getByRole("button", { name: "文字サイズ" }).click();
    await page.locator(".font-menu__list").getByRole("button", { name: label, exact: true }).click();
  };
  const option = (page, size) => page.locator(`.font-menu__list [data-font-size="${size}"]`);

  test("大・中・小を選ぶと文字の大きさが変わり，ページを移っても保たれる", async ({ page }) => {
    await page.goto("index.html");
    // まだ選んでいないときは「小」
    await expect(page.locator("html")).toHaveAttribute("data-font-size", "small");
    await expect(option(page, "small")).toHaveAttribute("aria-pressed", "true");
    const sizeOf = () => page.locator("main p.section-lead").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const small = await sizeOf();

    await choose(page, "大");
    await expect(page.locator("html")).toHaveAttribute("data-font-size", "large");
    await expect(option(page, "large")).toHaveAttribute("aria-pressed", "true");
    await expect(option(page, "small")).toHaveAttribute("aria-pressed", "false");
    expect(await sizeOf()).toBeGreaterThan(small);

    await page.goto("members.html");
    await expect(page.locator("html")).toHaveAttribute("data-font-size", "large");
    await expect(option(page, "large")).toHaveAttribute("aria-pressed", "true");

    await choose(page, "中");
    await expect(page.locator("html")).not.toHaveAttribute("data-font-size", /.*/);
    await expect(option(page, "medium")).toHaveAttribute("aria-pressed", "true");
    await page.goto("index.html");
    await expect(page.locator("html")).not.toHaveAttribute("data-font-size", /.*/);
    await expect(option(page, "medium")).toHaveAttribute("aria-pressed", "true");

    await choose(page, "小");
    await expect(page.locator("html")).toHaveAttribute("data-font-size", "small");
    await page.reload();
    await expect(option(page, "small")).toHaveAttribute("aria-pressed", "true");
  });
});

test("分野が多いときもメニュー内をスクロールして下のリンクを選べる", async ({ page, isMobile }) => {
  await page.goto("research.html");
  // 分野が増えたときのリンクを，公開ページと同じ位置に追加する．
  await page.locator(".global-nav .submenu").evaluate((menu) => {
    for (let i = 1; i <= 20; i++) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = `research.html#area-${i}`;
      link.textContent = `分野${i}`;
      item.append(link);
      menu.append(item);
    }
  });
  const nav = await globalNav(page);
  if (!isMobile) await nav.getByRole("link", { name: "研究紹介", exact: true }).hover();
  const scrollArea = isMobile ? nav : nav.locator(".submenu");
  const last = nav.getByRole("link", { name: isMobile ? "就職先" : "分野20", exact: true });
  await expect(scrollArea).toBeVisible();
  await expect(last).not.toBeInViewport();
  await scrollArea.hover();
  await page.mouse.wheel(0, 2000);
  await expect(last).toBeInViewport({ ratio: 1 });
  expect(await scrollArea.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(page.getByRole("banner")).toBeInViewport({ ratio: 1 });
  await last.click();
  await expect(page).toHaveURL(isMobile ? /careers\.html$/ : /research\.html#area-20$/);
});

test.describe("スマホのメニュー", () => {
  test("ハンバーガーメニューを開閉でき，メニューのリンクで移動できる", async ({ page, isMobile }) => {
    test.skip(!isMobile, "スマホの幅だけで出るメニュー");
    await page.goto("index.html");
    await page.waitForLoadState("load");
    const toggle = page.locator(".menu-toggle");
    const nav = page.getByRole("navigation", { name: "メインメニュー" });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(nav.getByRole("link", { name: "メンバー", exact: true })).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(toggle).toHaveAccessibleName("メニューを閉じる");
    await expect(nav.getByRole("link", { name: "メンバー", exact: true })).toBeVisible();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toHaveAccessibleName("メニューを開く");
    await expect(nav.getByRole("link", { name: "メンバー", exact: true })).toBeHidden();

    await toggle.click();
    await nav.getByRole("link", { name: "メンバー", exact: true }).click();
    await expect(page).toHaveURL(/members\.html$/);
    await expect(h1(page)).toHaveText("メンバー");
  });

  test("パソコンの幅ではハンバーガーメニューを出さず，メニューがそのまま見える", async ({ page, isMobile }) => {
    test.skip(isMobile, "パソコンの幅だけ");
    await page.goto("index.html");
    await expect(page.locator(".menu-toggle")).toBeHidden();
    await expect(page.getByRole("navigation", { name: "メインメニュー" }).getByRole("link", { name: "メンバー", exact: true })).toBeVisible();
  });
});

test.describe("スマホで見る（QR コード）", () => {
  test("スマホの幅では「スマホで見る」ボタンを出さない", async ({ page, isMobile }) => {
    test.skip(!isMobile, "スマホの幅だけ");
    await page.goto("index.html");
    await expect(page.locator(".btn--qr")).toBeHidden();
  });

  test("ダイアログが開いて QR コードが出て，閉じるボタンと Esc で閉じる", async ({ page, isMobile }) => {
    test.skip(isMobile, "ボタンはパソコンの幅だけで出る（スマホで見ている人には不要なため）");
    await page.goto("index.html");
    await page.waitForLoadState("load");
    const dialog = page.getByRole("dialog", { name: "スマホで見る" });
    const open = page.getByRole("button", { name: "スマホで見る" });

    await open.click();
    await expect(dialog).toBeVisible();
    const img = dialog.getByRole("img", { name: /QR コード/ });
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth)).toBeGreaterThan(0);

    await dialog.getByRole("button", { name: "閉じる" }).click();
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();

    await open.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});
