// 編集画面のラボニュースの追加・見え方の確認・保存（お試しモード）（#130）
// お試しモードの保存は GitHub に送らず，保存しようとした中身を window.demoCommits に入れるだけ（手元のファイルも変わらない）
import { test, expect } from "./fixtures.js";

const NEWS = {
  title_ja: "E2Eテストのお知らせ（架空）",
  title_en: "E2E test announcement (fictional)",
  body: "これは自動テストで書いた架空の本文です．",
};

const demoCommits = (page) => page.evaluate(() => window.demoCommits || []);

// お試しモードでは保存しても手元のファイルはできないので，保存の直後に新しいファイルを読み直すと見つからない．
// 本番（GitHub に保存した後）と同じく読み直せるよう，まだ手元にないニュースのファイルは，保存しようとした中身（demoCommits）を返す
async function serveSavedFiles(page) {
  await page.route(/\/content\/news\/[^/]+\.md(\?.*)?$/, async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*?\/content\//, "content/");
    const saved = await page.evaluate((p) => {
      const files = (window.demoCommits || []).flatMap((c) => c.files);
      return files.filter((f) => f.path === p).pop()?.text ?? null;
    }, path);
    return saved === null ? route.fallback() : route.fulfill({ contentType: "text/markdown; charset=utf-8", body: saved });
  });
}

async function openNewNews(page) {
  await serveSavedFiles(page);
  await page.goto("admin/?demo#/news");
  await expect(page.locator("main h1")).toHaveText("ラボニュース");
  await page.getByRole("link", { name: "＋ ニュースを追加" }).click();
  await expect(page).toHaveURL(/#\/news\/new$/);
  await expect(page.locator("main h1")).toHaveText("ニュースを追加");
}

test("ニュースを追加すると，見え方に入力が出て，保存の中身が記録され，保存できたと出る", async ({ page }) => {
  await openNewNews(page);
  const saveButton = page.getByRole("button", { name: "保存する" });
  await expect(saveButton).toBeDisabled();

  await page.getByLabel("日付").fill("2026-04-01");
  await page.getByRole("radio", { name: "論文" }).check();
  await page.getByLabel("タイトル（日本語）").fill(NEWS.title_ja);
  await page.getByLabel("タイトル（英語）").fill(NEWS.title_en);
  await page.getByRole("checkbox", { name: /詳細ページを作る/ }).check();
  await page.getByLabel("詳細ページの本文（日本語）").fill(`## 見出し\n\n${NEWS.body}`);
  await expect(page.getByRole("status").filter({ hasText: "保存していない変更があります" })).toBeVisible();
  await expect(saveButton).toBeEnabled();

  // 本文の横の見え方（その場で変わる）
  const live = page.frameLocator('iframe[title="サイトでの見え方"]').first();
  await expect(live.locator("#v")).toContainText(NEWS.body);
  await expect(live.locator("#v h2")).toHaveText("見出し");

  // 「サイトでの見え方」の確認画面
  await page.locator(".savebar").getByRole("button", { name: "サイトでの見え方" }).click();
  const dialog = page.getByRole("dialog", { name: "サイトでの見え方（保存前の確認）" });
  await expect(dialog).toBeVisible();
  const preview = dialog.frameLocator("iframe");
  await expect(preview.locator("h1")).toHaveText(NEWS.title_ja);
  await expect(preview.locator(".news-date")).toHaveText("2026.04.01");
  await expect(preview.locator(".news-cat")).toHaveText("論文");
  await expect(preview.locator("body")).toContainText(NEWS.body);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  expect(await demoCommits(page)).toEqual([]);
  await saveButton.click();
  await expect(page.locator("#toast")).toHaveText("保存しました．1〜2分でサイトに反映されます．");

  const commits = await demoCommits(page);
  expect(commits).toHaveLength(1);
  const [c] = commits;
  expect(c.message).toContain(`ラボニュース「${NEWS.title_ja}」を追加する`);
  expect(c.files).toHaveLength(1);
  expect(c.files[0].path).toMatch(/^content\/news\/\d{4}-\d{2}-\d{2}-\d{6}\.md$/);
  // 新しいファイルなので「まだないこと」を確かめて保存する
  expect(c.expect).toEqual({ [c.files[0].path]: null });
  const text = c.files[0].text;
  expect(text).toMatch(/^---\n/);
  expect(text).toMatch(/^date: "?2026-04-01"?$/m);
  expect(text).toContain("category: paper");
  expect(text).toContain(`title_ja: ${NEWS.title_ja}`);
  expect(text).toContain(`title_en: ${NEWS.title_en}`);
  expect(text).toContain(NEWS.body);

  // 保存した後は，そのニュースの編集ページに移り，保存した内容が入っている
  const id = c.files[0].path.replace(/^content\/news\/|\.md$/g, "");
  await expect(page).toHaveURL(new RegExp(`#/news/${id}$`));
  await expect(page.locator("main h1")).toHaveText("ニュースの編集");
  await expect(page.getByLabel("タイトル（日本語）")).toHaveValue(NEWS.title_ja);
  await expect(page.getByRole("status").filter({ hasText: "変更はありません" })).toBeVisible();
});

test("必須の項目が足りないときは，直すところを示して保存しない", async ({ page }) => {
  await openNewNews(page);
  // 日本語のタイトルだけ書き，英語のタイトルを空のままにする
  await page.getByLabel("タイトル（日本語）").fill(NEWS.title_ja);
  await page.getByRole("button", { name: "保存する" }).click();

  const dialog = page.getByRole("dialog", { name: "保存できません" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("タイトル（英語）を書いてください");
  await expect(dialog).not.toContainText("タイトル（日本語）を書いてください");
  expect(await demoCommits(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // 英語のタイトルを書いても，日本語のタイトルを空白だけにすると，それを知らせる
  await page.getByLabel("タイトル（英語）").fill(NEWS.title_en);
  await page.getByLabel("タイトル（日本語）").fill(" ");
  await expect(page.getByLabel("タイトル（日本語）")).toHaveClass(/is-error/);
  await page.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByRole("dialog", { name: "保存できません" })).toContainText("タイトル（日本語）を書いてください");
  await expect(page.getByRole("dialog", { name: "保存できません" })).not.toContainText("タイトル（英語）を書いてください");
  expect(await demoCommits(page)).toEqual([]);
  await expect(page.locator("main h1")).toHaveText("ニュースを追加");
});
