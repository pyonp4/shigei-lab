// ニュースの一覧・絞り込み・ページ送り・詳細ページ（#126）
// - 表示の確認は，ビルドした本物の docs/data/news.json から期待する値を作る（記事が増えても手で直さなくてよい）
// - 絞り込みとページ送りの境目は，件数を決めた小さな固定データ（news.json の代わり）で確かめる
import { test, expect } from "./fixtures.js";
import { readNews, toSitePunctuation } from "./helpers.js";

const plainTitle = (text) => String(text).replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1");
const listTitle = (item) => plainTitle(toSitePunctuation(item.title_ja));
const showDate = (item) => item.date.replace(/-/g, ".");
const stripTags = (html) => String(html).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

const NEWS = readNews();

test.describe("本物のデータでの表示", () => {
  test("トップに新しい順で最新のニュースが出る", async ({ page }) => {
    const list = page.locator(".news-list[data-latest]");
    await page.goto("index.html");
    const count = Number(await list.getAttribute("data-latest"));
    const expected = NEWS.slice(0, count);
    await expect(list.locator(".news-item .news-title")).toHaveText(expected.map(listTitle));
    await expect(list.locator(".news-item .news-date")).toHaveText(expected.map(showDate));
  });

  test("ニュース一覧の1ページ目に新しい順で出て，件数に応じてページが分かれる", async ({ page }) => {
    await page.goto("news.html");
    const list = page.locator(".news-list[data-per-page]");
    const perPage = Number(await list.getAttribute("data-per-page"));
    const first = NEWS.slice(0, perPage);
    await expect(list.locator(".news-item:visible .news-title")).toHaveText(first.map(listTitle));
    const pages = Math.ceil(NEWS.length / perPage);
    const pager = page.getByRole("navigation", { name: "ニュースのページ / News pages" });
    if (pages > 1) {
      await expect(pager.locator('[aria-current="page"]')).toHaveText("1");
      await expect(pager.getByRole("link", { name: String(pages), exact: true })).toBeVisible();
    } else {
      await expect(pager).toBeHidden();
    }
  });

  test("詳細ページのあるニュースを押すと，見出し・日付・本文が出て，英語にも切り替わる", async ({ page }) => {
    const index = NEWS.findIndex((item) => item.detail);
    test.skip(index < 0, "詳細ページのあるニュースがない");
    const item = NEWS[index];
    await page.goto("news.html");
    const perPage = Number(await page.locator(".news-list[data-per-page]").getAttribute("data-per-page"));
    const pageNo = Math.floor(index / perPage) + 1;
    if (pageNo > 1) await page.goto(`news.html?page=${pageNo}`);

    await page.locator(".news-list").getByRole("link", { name: listTitle(item), exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`news-detail\\.html\\?id=${encodeURIComponent(item.id)}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(listTitle(item));
    await expect(page.locator('[data-news="date"]')).toHaveText(showDate(item));
    const bodyText = stripTags(item.detail.body_ja);
    if (bodyText) await expect(page.locator("[data-news-detail]")).toContainText(bodyText.slice(0, 20));

    await page.getByRole("group", { name: "言語 / Language" }).getByRole("button", { name: "EN" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(plainTitle(item.title_en || item.title_ja));
  });
});

test.describe("案内の表示", () => {
  test("存在しない ID の詳細ページでは「見つかりません」と案内する", async ({ page }) => {
    await page.goto("news-detail.html?id=no-such-news-e2e");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("ニュースが見つかりません");
    await expect(page.locator("[data-news-detail]")).toContainText("削除されたか，リンクが間違っている可能性があります");
  });

  test("ニュースのデータを読み込めないときは案内を出す", async ({ page, pageIssues }) => {
    pageIssues.allow(/data\/news\.json/);
    await page.route("**/data/news.json", (route) => route.fulfill({ status: 500, body: "error" }));

    await page.goto("news.html");
    await expect(page.locator(".news-list")).toContainText("ニュースを読み込めませんでした．時間をおいて開き直してください．");

    await page.goto("news-detail.html?id=anything");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("ニュースが見つかりません");

    // トップは HTML に書いた予備のニュースをそのまま出す
    await page.goto("index.html");
    await expect(page.locator(".news-list[data-latest] .news-item").first()).toBeVisible();
  });
});

// ===== 固定データでの絞り込み・ページ送り =====
// 25件：奇数番目が「お知らせ」（13件），偶数番目が「論文」（12件）．1件目がいちばん新しい
const pad = (n) => String(n).padStart(2, "0");
const fixtureItems = (count) =>
  Array.from({ length: count }, (_, i) => ({
    id: `e2e-${pad(i + 1)}`,
    date: `2026-03-${pad(30 - i)}`,
    category: i % 2 === 0 ? "news" : "paper",
    title_ja: `テスト記事${pad(i + 1)}`,
    title_en: `Test item ${pad(i + 1)}`,
  }));
const useFixture = (page, count) =>
  page.route("**/data/news.json", (route) => route.fulfill({ json: { items: fixtureItems(count) } }));

const visibleTitles = (page) => page.locator(".news-list .news-item:visible .news-title");
const titles = (numbers) => numbers.map((n) => `テスト記事${pad(n)}`);
const range = (from, to, step = 1) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

test.describe("絞り込みとページ送り（固定データ）", () => {
  test("ページ番号・次へ・前へで移動でき，URL も変わる", async ({ page }) => {
    await useFixture(page, 25);
    await page.goto("news.html");
    const pager = page.getByRole("navigation", { name: "ニュースのページ / News pages" });

    await expect(visibleTitles(page)).toHaveText(titles(range(1, 10)));
    await expect(pager.locator('[aria-current="page"]')).toHaveText("1");
    await expect(pager.getByRole("link", { name: "前へ" })).toHaveCount(0);

    await pager.getByRole("link", { name: "2", exact: true }).click();
    await expect(page).toHaveURL(/news\.html\?page=2$/);
    await expect(visibleTitles(page)).toHaveText(titles(range(11, 20)));

    await pager.getByRole("link", { name: "次へ" }).click();
    await expect(page).toHaveURL(/\?page=3$/);
    await expect(visibleTitles(page)).toHaveText(titles(range(21, 25)));
    await expect(pager.getByRole("link", { name: "次へ" })).toHaveCount(0);

    await pager.getByRole("link", { name: "前へ" }).click();
    await expect(page).toHaveURL(/\?page=2$/);
    await expect(pager.locator('[aria-current="page"]')).toHaveText("2");
  });

  test("カテゴリーを変えると，そのカテゴリーの1ページ目になり，戻る・進むで元の状態に戻る", async ({ page }) => {
    await useFixture(page, 25);
    await page.goto("news.html?page=3");
    const select = page.getByLabel("カテゴリー");
    const pager = page.getByRole("navigation", { name: "ニュースのページ / News pages" });
    await expect(visibleTitles(page)).toHaveText(titles(range(21, 25)));

    await select.selectOption("paper");
    await expect(page).toHaveURL(/\?category=paper$/);
    await expect(visibleTitles(page)).toHaveText(titles(range(2, 20, 2)));
    await expect(page.locator(".news-list .news-item:visible .news-cat")).toHaveText(Array(10).fill("論文"));
    await expect(pager.locator('[aria-current="page"]')).toHaveText("1");

    await pager.getByRole("link", { name: "2", exact: true }).click();
    await expect(page).toHaveURL(/\?category=paper&page=2$/);
    await expect(visibleTitles(page)).toHaveText(titles([22, 24]));

    await page.goBack();
    await expect(page).toHaveURL(/\?category=paper$/);
    await expect(visibleTitles(page)).toHaveText(titles(range(2, 20, 2)));

    await page.goBack();
    await expect(page).toHaveURL(/\?page=3$/);
    await expect(select).toHaveValue("");
    await expect(visibleTitles(page)).toHaveText(titles(range(21, 25)));

    await page.goForward();
    await expect(select).toHaveValue("paper");
    await expect(visibleTitles(page)).toHaveText(titles(range(2, 20, 2)));
  });

  test("URL の状態から開ける．ページ番号が大きすぎるときは最後のページ，知らないカテゴリーはすべてにする", async ({ page }) => {
    await useFixture(page, 25);
    await page.goto("news.html?category=news&page=2");
    await expect(page.getByLabel("カテゴリー")).toHaveValue("news");
    await expect(visibleTitles(page)).toHaveText(titles([21, 23, 25]));

    await page.goto("news.html?page=99");
    await expect(visibleTitles(page)).toHaveText(titles(range(21, 25)));

    await page.goto("news.html?category=unknown");
    await expect(page.getByLabel("カテゴリー")).toHaveValue("");
    await expect(visibleTitles(page)).toHaveText(titles(range(1, 10)));
  });

  test("ちょうど10件ならページ送りを出さず，11件なら2ページになる", async ({ page }) => {
    const pager = page.getByRole("navigation", { name: "ニュースのページ / News pages" });
    await useFixture(page, 10);
    await page.goto("news.html");
    await expect(visibleTitles(page)).toHaveCount(10);
    await expect(pager).toBeHidden();

    await page.unrouteAll();
    await useFixture(page, 11);
    await page.goto("news.html");
    await expect(visibleTitles(page)).toHaveCount(10);
    await expect(pager).toBeVisible();
    await pager.getByRole("link", { name: "2", exact: true }).click();
    await expect(visibleTitles(page)).toHaveText(titles([11]));
  });

  test("英語に切り替えるとカテゴリー名とページ送りも英語になる", async ({ page }) => {
    await useFixture(page, 25);
    await page.goto("news.html");
    await page.getByRole("group", { name: "言語 / Language" }).getByRole("button", { name: "EN" }).click();
    await expect(page.locator(".news-list .news-item:visible .news-title").first()).toHaveText("Test item 01");
    await expect(page.locator(".news-list .news-item:visible .news-cat").first()).toHaveText("News");
    await expect(page.getByRole("link", { name: "Next" })).toBeVisible();
  });
});
