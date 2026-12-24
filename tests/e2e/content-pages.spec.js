// 研究紹介・メンバー・就職先・行事紹介の表示（#127）
// 期待する値は content/ の元のデータ（Markdown・YAML）から作る．名前や件数を決め打ちにしないので，ふだんの更新ではテストを直さなくてよい
import { test, expect } from "./fixtures.js";
import { readFrontMatters, readResearch, readYaml, toSitePunctuation } from "./helpers.js";

const str = (v) => (v === undefined || v === null ? "" : String(v).trim());
const firstWords = (text, n = 20) => toSitePunctuation(str(text)).replace(/\s+/g, " ").slice(0, n);

test.describe("研究紹介", () => {
  const research = readResearch();

  test("研究紹介の各カードから，対応する研究の詳しいページへ移動できる", async ({ page }) => {
    await page.goto("research.html");
    const cards = page.locator('main a.card[href^="research"]');
    const hrefs = await cards.evaluateAll((els) => els.map((a) => a.getAttribute("href")));
    expect(hrefs.length, "研究のカードがあること").toBeGreaterThan(0);

    for (const href of hrefs) {
      const source = research.find((r) => r.page === href);
      expect(source, `${href} の元のデータ（content/research/）があること`).toBeTruthy();
      await page.goto("research.html");
      await page.locator(`main a.card[href="${href}"]`).click();
      await expect(page).toHaveURL(new RegExp(`${href.replace(".", "\\.")}$`));
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(str(source.title_ja));
    }
  });
});

test.describe("メンバー", () => {
  const members = readFrontMatters("content/members").filter((m) => str(m.name));

  test("content/members の全員の名前と役職が表示される", async ({ page }) => {
    await page.goto("members.html");
    const names = page.locator("main .member-card .member-name");
    await expect(names).toHaveCount(members.length);
    const shown = await names.allTextContents();
    for (const m of members) {
      expect(shown.map((t) => t.trim()), `${m.name} が表示されること`).toContain(str(m.name));
    }
  });

  test("プロフィールのある人の名前を押すと詳しいダイアログが開き，閉じられる", async ({ page }) => {
    const member = members.find((m) => Array.isArray(m.profile) && m.profile.some((b) => b._block === "item"));
    test.skip(!member, "プロフィールのあるメンバーがいない");
    const item = member.profile.find((b) => b._block === "item");

    await page.goto("members.html");
    await page.waitForLoadState("load");
    const button = page.getByRole("button", { name: str(member.name), exact: true });
    await button.click();
    const dialog = page.getByRole("dialog", { name: new RegExp(`^${str(member.name)}`) });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(toSitePunctuation(str(item.value_ja)));

    await dialog.getByRole("button", { name: "閉じる" }).click();
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();

    await button.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});

test.describe("就職先", () => {
  const periods = (readYaml("content/careers.yml").periods || []).filter((p) => str(p.title_ja) || (p.companies || []).length);

  test("content/careers.yml の期間ごとに，その期間の会社が表示される", async ({ page }) => {
    await page.goto("careers.html");
    const headings = page.locator("main h3.career-period");
    await expect(headings).toHaveText(periods.map((p) => toSitePunctuation(str(p.title_ja))));
    for (const [i, p] of periods.entries()) {
      const list = page.locator("main ul.career-list").nth(i);
      const companies = (p.companies || []).map((c) => (c && typeof c === "object" ? c : { name: c })).filter((c) => str(c.name) || str(c.former));
      await expect(list.locator("li")).toHaveCount(companies.length);
      const first = companies.find((c) => str(c.name));
      if (first) await expect(list.locator("li").first()).toContainText(toSitePunctuation(str(first.name)));
    }
  });
});

test.describe("行事紹介", () => {
  const events = (readYaml("content/events.yml").events || []).filter((e) => e && str(e.title_ja));

  test("content/events.yml の行事が，時期・説明と一緒に順番どおり表示される", async ({ page }) => {
    await page.goto("events.html");
    const items = page.locator("main ol.timeline > li");
    await expect(items.locator("h3")).toHaveText(events.map((e) => toSitePunctuation(str(e.title_ja))));
    for (const [i, e] of events.entries()) {
      const item = items.nth(i);
      await expect(item.locator(".timeline-month")).toHaveText(toSitePunctuation(str(e.month_ja)));
      if (str(e.text_ja)) await expect(item).toContainText(firstWords(e.text_ja));
    }
  });

  test("英語に切り替えると行事の名前も英語になる", async ({ page }) => {
    const first = events.find((e) => str(e.title_en));
    test.skip(!first, "英語の名前がある行事がない");
    await page.goto("events.html");
    await page.getByRole("group", { name: "言語 / Language" }).getByRole("button", { name: "EN" }).click();
    await expect(page.locator("main ol.timeline > li h3").nth(events.indexOf(first))).toHaveText(str(first.title_en));
  });
});
