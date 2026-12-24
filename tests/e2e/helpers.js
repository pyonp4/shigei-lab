// E2E テストで使う小さな道具（ソースのデータを読む・スマホのメニューを開くなど）
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { expect } from "@playwright/test";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));

// サイトの文章のルールに合わせ，「、」「。」を「，」「．」にそろえる（docs/js/main.js と同じ）
export const toSitePunctuation = (text) => String(text).replace(/、/g, "，").replace(/。/g, "．");

// YAML のファイルを読む（content/careers.yml など）
export const readYaml = (path) => parse(readFileSync(ROOT + path, "utf8"));

// Markdown の頭（--- と --- の間）を読む．content/members/*.md など
export function readFrontMatter(path) {
  const text = readFileSync(ROOT + path, "utf8");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return m ? parse(m[1]) || {} : {};
}

// フォルダの中の Markdown を，ファイル名の順にすべて読む
export const readFrontMatters = (dir) =>
  readdirSync(ROOT + dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => ({ file: f, ...readFrontMatter(`${dir}/${f}`) }));

// 生成したニュースのデータ（docs/data/news.json）を，サイトと同じ新しい順で
const newsSortKey = (item) => (item.date.length === 7 ? `${item.date}-99` : item.date);
export function readNews() {
  const data = JSON.parse(readFileSync(ROOT + "docs/data/news.json", "utf8"));
  return (data.items || [])
    .filter((item) => item && item.date && item.title_ja)
    .map((item, index) => ({ item, index }))
    .sort((a, b) => newsSortKey(b.item).localeCompare(newsSortKey(a.item)) || a.index - b.index)
    .map(({ item }) => item);
}

// 研究紹介（content/research/*.md）．hidden は一覧の「他の研究」に出さないだけで，ページはある
export const readResearch = () => readFrontMatters("content/research").filter((r) => r.page);

// スマホの幅ではハンバーガーメニューを開いてから，メインメニューを返す
export async function globalNav(page) {
  const toggle = page.locator(".menu-toggle");
  if (await toggle.isVisible()) {
    // ページの JavaScript が動き出す前に押しても開かないので，開くまで押し直す
    await expect(async () => {
      if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
    }).toPass();
  }
  return page.getByRole("navigation", { name: "メインメニュー" });
}

// 横スクロールが出ていないか（ページの幅が画面の幅より広くないか）
export const pageOverflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
