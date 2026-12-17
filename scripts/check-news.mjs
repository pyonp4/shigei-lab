// docs/data/news.json の中身を確かめる（GitHub Actions で自動実行。手元では node scripts/check-news.mjs）
// JSON が壊れているとニュースが1件も表示されなくなるため、形と書き方のルールを確かめ、問題があれば失敗にする
import { readFileSync } from "node:fs";

const FILE = "docs/data/news.json";
const CATEGORIES = ["news", "presentation", "paper", "award", "event"];
const errors = [];

let data;
try {
  data = JSON.parse(readFileSync(FILE, "utf8"));
} catch (e) {
  console.error(`${FILE} を JSON として読めません: ${e.message}`);
  process.exit(1);
}

if (!Array.isArray(data.items)) {
  errors.push('"items" の一覧がありません');
} else {
  data.items.forEach((item, i) => {
    const where = `${i + 1}件目（${item?.date ?? "日付なし"}）`;
    if (!item || typeof item !== "object") {
      errors.push(`${where}: 中身が空です`);
      return;
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(item.date ?? "")) {
      errors.push(`${where}: 日付は 2026-11-04（または 2026-09）の形で書いてください`);
    }
    if (!CATEGORIES.includes(item.category)) {
      errors.push(`${where}: カテゴリーは ${CATEGORIES.join(" / ")} のどれかにしてください`);
    }
    for (const key of ["title_ja", "title_en"]) {
      if (typeof item[key] !== "string" || !item[key].trim()) {
        errors.push(`${where}: ${key} が空です`);
      }
    }
    if (/[、。]/.test(item.title_ja ?? "")) {
      errors.push(`${where}: 日本語のタイトルは「、」「。」ではなく「，」「．」を使ってください`);
    }
    if (item.link !== undefined && item.link !== "" && !/^(https?:\/\/|[\w-]+\.html(#[\w-]*)?$)/.test(item.link)) {
      errors.push(`${where}: 詳細ページは news-lab-intro.html のようなファイル名か，https:// から始まる URL にしてください`);
    }
  });
}

if (errors.length) {
  console.error(`${FILE} に ${errors.length} 件の問題があります:`);
  errors.forEach((e) => console.error(`- ${e}`));
  process.exit(1);
}
console.log(`${FILE}: ${data.items.length} 件，問題ありません`);
