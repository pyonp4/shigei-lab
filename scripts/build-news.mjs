// content/news/*.md（ニュース1件が1ファイル。Pages CMS の画面から追加・編集する）を確かめ、
// 新しい順に並べて docs/data/news.json にまとめる（サイトはこの JSON を読んで表示する）
//
//   npm run build:news   … news.json を作り直す（GitHub Actions が保存のたびに自動で実行する）
//   npm run check:news   … 確かめるだけ（news.json は書き換えない）
//
// 問題が1つでもあれば news.json は書き換えずに失敗にする（壊れたデータでニュースが消えないように）
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

const SRC = "content/news";
const OUT = "docs/data/news.json";
const CATEGORIES = ["news", "presentation", "paper", "award", "event"];
const checkOnly = process.argv.includes("--check");

const errors = [];
const items = [];

for (const file of readdirSync(SRC).filter((f) => f.endsWith(".md")).sort()) {
  const where = `${SRC}/${file}`;
  const text = readFileSync(join(SRC, file), "utf8").replace(/^﻿/, "");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) {
    errors.push(`${where}: 先頭の --- で囲まれた部分がありません`);
    continue;
  }
  let data;
  try {
    data = parse(m[1]) ?? {};
  } catch (e) {
    errors.push(`${where}: 読み取れません（${e.message.split("\n")[0]}）`);
    continue;
  }

  const str = (v) => (v === undefined || v === null ? "" : String(v).trim());
  const item = {
    date: str(data.date),
    category: str(data.category),
    // 入力欄で改行しても1行にする（日本語はそのままつなぎ，英語は空白でつなぐ）
    title_ja: str(data.title_ja).replace(/\s*\n\s*/g, ""),
    title_en: str(data.title_en).replace(/\s*\n\s*/g, " "),
  };
  if (str(data.link)) item.link = str(data.link);

  if (!/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(item.date)) {
    errors.push(`${where}: 日付は 2026-11-04（日が不明なら 2026-09）の形で書いてください（今：${item.date || "空"}）`);
  }
  if (!CATEGORIES.includes(item.category)) {
    errors.push(`${where}: カテゴリーを選んでください`);
  }
  if (!item.title_ja) errors.push(`${where}: タイトル（日本語）が空です`);
  if (!item.title_en) errors.push(`${where}: タイトル（英語）が空です`);
  if (/[、。]/.test(item.title_ja)) {
    errors.push(`${where}: 日本語のタイトルは「、」「。」ではなく「，」「．」を使ってください`);
  }
  if (item.link && !/^(https?:\/\/\S+|[\w-]+\.html(#[\w-]*)?)$/.test(item.link)) {
    errors.push(`${where}: 詳細ページは news-lab-intro.html のようなファイル名か，https:// から始まる URL にしてください`);
  }
  items.push({ file, item });
}

if (errors.length) {
  console.error(`ニュースのデータに ${errors.length} 件の問題があります:`);
  errors.forEach((e) => console.error(`- ${e}`));
  process.exit(1);
}

// 日付の新しい順。日が不明（2026-09）はその月の最後として並べ、同じ日付はファイル名の順
const key = (date) => (date.length === 7 ? `${date}-99` : date);
items.sort((a, b) => key(b.item.date).localeCompare(key(a.item.date)) || a.file.localeCompare(b.file));

const json = `${JSON.stringify({ items: items.map((x) => x.item) }, null, 2)}\n`;
if (checkOnly) {
  console.log(`${SRC}: ${items.length} 件，問題ありません`);
} else {
  writeFileSync(OUT, json);
  console.log(`${OUT} を ${items.length} 件で作り直しました`);
}
