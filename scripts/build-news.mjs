// content/news/*.md（ニュース1件が1ファイル。Pages CMS の「ラボニュース」から追加・編集する）を確かめ、
// 新しい順に並べて docs/data/news.json にまとめる（サイトはこの JSON を読んで一覧と詳細ページを表示する）
//
//   npm run build:news   … news.json を作り直す（GitHub Actions が保存のたびに自動で実行する）
//   npm run check:news   … 確かめるだけ（news.json は書き換えない）
//
// 問題が1つでもあれば news.json は書き換えずに失敗にする（壊れたデータでニュースが消えないように）
// 日本語の「、」「。」は，サイトの文章のルールに合わせて「，」「．」に直す
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import sanitizeHtml from "sanitize-html";
import sizeOf from "image-size";

const SRC = "content/news";
const OUT = "docs/data/news.json";
const SITE = "docs";
const CATEGORIES = ["news", "presentation", "paper", "award", "event"];
const checkOnly = process.argv.includes("--check");

const NEW_TAB = { ja: "（新しいタブで開きます）", en: "(opens in a new tab)" };

const str = (v) => (v === undefined || v === null ? "" : String(v).trim());
const toSitePunctuation = (text) => text.replace(/、/g, "，").replace(/。/g, "．");
const escapeHtml = (text) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// 外部リンク（http/https）は新しいタブで開き，読み上げ用に「新しいタブで開きます」を添える
const externalLink = (url, label, lang) =>
  `<a class="ext-link" href="${url}" target="_blank" rel="noopener">${label}<span class="visually-hidden">${NEW_TAB[lang]}</span></a>`;

// 本文（Pages CMS のリッチテキスト＝HTML）から，使ってよいタグだけを残す
const cleanBody = (html, lang) => {
  const clean = sanitizeHtml(html, {
    allowedTags: ["p", "br", "strong", "b", "em", "i", "a", "ul", "ol", "li", "h2", "h3", "blockquote"],
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: { b: "strong", i: "em", h1: "h2" },
  });
  return clean
    .replace(/<a href="(https?:\/\/[^"]*)">([\s\S]*?)<\/a>/g, (all, url, label) => externalLink(url, label, lang))
    .replace(/<p>(\s|&nbsp;|<br \/>)*<\/p>/g, "")
    .trim();
};

// 表の内容など1行の文：[文字](URL) をリンクに，改行を <br> にする
const formatInline = (text, lang) =>
  escapeHtml(text)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, label, url) => {
      if (/^https?:\/\//i.test(url)) return externalLink(url, label, lang);
      if (/^mailto:/i.test(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url)) return `<a href="${url}">${label}</a>`;
      return label;
    })
    .replace(/\r?\n/g, "<br>");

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

  // 日付：カレンダーの入力（2026-11-04）のほか，2026/11/04 や 2026/1/4 と手で書いても受け付ける
  // 「日はわからない」（month_only）が付いていれば，サイトには 2026.09 のように年月だけ出す
  let date = data.date instanceof Date ? data.date.toISOString().slice(0, 10) : str(data.date);
  const parts = date.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (parts) date = `${parts[1]}-${parts[2].padStart(2, "0")}-${parts[3].padStart(2, "0")}`;
  if (data.month_only === true && /^\d{4}-\d{2}-\d{2}$/.test(date)) date = date.slice(0, 7);

  const item = {
    id: file.replace(/\.md$/, ""),
    date,
    category: str(data.category),
    // 入力欄で改行しても1行にする（日本語はそのままつなぎ，英語は空白でつなぐ）
    title_ja: toSitePunctuation(str(data.title_ja).replace(/\s*\n\s*/g, "")),
    title_en: str(data.title_en).replace(/\s*\n\s*/g, " "),
  };
  if (str(data.link)) item.link = str(data.link);

  if (!/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(item.date)) {
    errors.push(`${where}: 日付をカレンダーから選んでください（今：${str(data.date) || "空"}）`);
  }
  if (!CATEGORIES.includes(item.category)) errors.push(`${where}: カテゴリーを選んでください`);
  if (!item.title_ja) errors.push(`${where}: タイトル（日本語）が空です`);
  if (!item.title_en) errors.push(`${where}: タイトル（英語）が空です`);
  if (item.link && !/^(https?:\/\/\S+|[\w-]+\.html(\?[\w=&-]*)?(#[\w-]*)?)$/.test(item.link)) {
    errors.push(`${where}: リンク先は https:// から始まる URL かサイト内のファイル名にしてください`);
  }

  // ===== 詳細ページ（本文・情報の表・写真のどれかがあれば作る） =====
  const d = data.detail && typeof data.detail === "object" ? data.detail : {};
  const detail = {
    body_ja: toSitePunctuation(cleanBody(str(d.body_ja), "ja")),
    body_en: cleanBody(str(d.body_en), "en"),
    info: [],
    photos: [],
  };

  (Array.isArray(d.info) ? d.info : []).forEach((row, i) => {
    const r = row || {};
    const label_ja = toSitePunctuation(str(r.label_ja));
    const value_ja = toSitePunctuation(str(r.value_ja));
    if (!label_ja && !value_ja) return; // 空の行は無視する
    if (!label_ja || !value_ja) {
      errors.push(`${where}: 情報の表の${i + 1}行目は「項目」と「内容」の両方を書いてください`);
      return;
    }
    detail.info.push({
      label_ja: escapeHtml(label_ja),
      label_en: escapeHtml(str(r.label_en) || label_ja),
      value_ja: formatInline(value_ja, "ja"),
      value_en: formatInline(str(r.value_en) || value_ja, "en"),
    });
  });

  (Array.isArray(d.photos) ? d.photos : []).forEach((photo, i) => {
    const p = photo || {};
    const src = str(p.image).replace(/^\/+/, "").replace(/^docs\//, "");
    if (!src) return;
    const alt_ja = toSitePunctuation(str(p.alt_ja));
    if (!alt_ja) errors.push(`${where}: 写真${i + 1}の説明（日本語）を書いてください（画面を読み上げて使う人のため）`);
    const path = join(SITE, decodeURI(src));
    if (!existsSync(path)) {
      errors.push(`${where}: 写真${i + 1}の画像（${src}）が見つかりません`);
      return;
    }
    let size = {};
    try {
      size = sizeOf(path);
    } catch (e) {
      errors.push(`${where}: 写真${i + 1}（${src}）を画像として読めません`);
      return;
    }
    detail.photos.push({
      src,
      width: size.width,
      height: size.height,
      alt_ja,
      alt_en: str(p.alt_en) || alt_ja,
    });
  });

  if (detail.body_ja || detail.info.length || detail.photos.length) {
    if (!detail.body_en) detail.body_en = detail.body_ja;
    item.detail = detail;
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
  console.log(`${OUT} を ${items.length} 件で作り直しました（詳細ページあり：${items.filter((x) => x.item.detail).length} 件）`);
}
