// 動作確認用の最小のテスト：トップページが開いて，研究室の名前の見出しが出る
import { test, expect } from "./fixtures.js";

test("トップページが開き，見出しが表示される", async ({ page }) => {
  await page.goto("index.html");
  await expect(page).toHaveTitle(/重井研究室/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("重井研究室");
});
