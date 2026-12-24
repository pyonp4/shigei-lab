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
import { marked } from "marked";
import * as cheerio from "cheerio";

const SRC = "content/news";
const OUT = "docs/data/news.json";
const SITE = "docs";
const CATEGORIES = ["news", "presentation", "paper", "award", "event"];
const checkOnly = process.argv.includes("--check");

const NEW_TAB = { ja: "（新しいタブで開きます）", en: "(opens in a new tab)" };

const str = (v) => (v === undefined || v === null ? "" : String(v).trim());
const toSitePunctuation = (text) => text.replace(/、/g, "，").replace(/。/g, "．");

// 本文（Pages CMS のリッチテキスト．Markdown で保存される）を，サイトに出す HTML にする
//  - 使ってよいタグだけを残す（<script> や onclick などは消える）．下線・取り消し線・マーカー・コードは使える
//    文字の色・大きさはサイトのデザインをそろえるため使わない（文字だけ残り，色・大きさは消える）
//  - 表は情報の表（info-table）にし，各行の1列目を項目（th）にする．Markdown の表の1行目（見出し行）も普通の行として扱う
//  - 1つだけ置いた画像は，横幅いっぱいの写真（<figure>）にし，縦横のサイズを付ける
//  - 外部リンクは新しいタブで開く．日本語の本文は「、」「。」を「，」「．」に直す
const renderBody = (markdown, lang, where, errors) => {
  const raw = marked.parse(markdown, { gfm: true, breaks: false });
  const clean = sanitizeHtml(raw, {
    allowedTags: ["p", "br", "strong", "b", "em", "i", "a", "ul", "ol", "li", "h1", "h2", "h3", "h4", "blockquote", "u", "s", "del", "mark", "code",
      "table", "thead", "tbody", "tr", "th", "td", "img"],
    allowedAttributes: { a: ["href"], img: ["src", "alt"] },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: { b: "strong", i: "em", h1: "h2", h4: "h3" },
  });
  const $ = cheerio.load(clean, null, false);

  if (lang === "ja") {
    const walk = (node) => {
      if (node.type === "text") node.data = toSitePunctuation(node.data);
      (node.children || []).forEach(walk);
    };
    $.root().contents().each((i, n) => walk(n));
  }

  $("a").each((i, el) => {
    const a = $(el);
    const href = a.attr("href") || "";
    if (/^https?:\/\//i.test(href)) {
      a.attr({ class: "ext-link", target: "_blank", rel: "noopener" });
      a.append(`<span class="visually-hidden">${NEW_TAB[lang]}</span>`);
    }
  });

  $("table").each((i, el) => {
    const rows = $(el).find("tr").toArray()
      .map((tr) => $(tr).children("th,td").toArray().map((c) => $(c).html().trim()))
      .filter((cells) => cells.some((c) => c !== ""));
    const body = rows
      .map((cells) => `<tr><th scope="row">${cells[0]}</th>${cells.slice(1).map((c) => `<td>${c}</td>`).join("")}</tr>`)
      .join("");
    $(el).replaceWith(`<table class="info-table">${body}</table>`);
  });

  $("img").each((i, el) => {
    const img = $(el);
    let src = (img.attr("src") || "").replace(/^\/+/, "").replace(/^docs\//, "");
    const alt = (img.attr("alt") || "").trim();
    if (!alt) errors.push(`${where}: 本文（${lang === "ja" ? "日本語" : "英語"}）の画像（${src}）に説明を書いてください（画面を読み上げて使う人のため）`);
    let size = null;
    if (/^https?:\/\//i.test(src)) {
      errors.push(`${where}: 画像（${src}）は Pages CMS からアップロードしてください（外部の画像は使えません）`);
    } else {
      let path = "";
      try {
        path = src.split("/").includes("..") ? "" : join(SITE, decodeURI(src));
      } catch (e) {
        // 読めない書き方の URL は「見つかりません」として扱う
      }
      if (!path || !existsSync(path)) errors.push(`${where}: 画像（${src}）が見つかりません`);
      else {
        try {
          size = sizeOf(readFileSync(path));
        } catch (e) {
          errors.push(`${where}: ${src} を画像として読めません`);
        }
      }
    }
    img.attr({ src, alt, loading: "lazy" });
    if (size) img.attr({ width: String(size.width), height: String(size.height) });
    // 画像だけの段落は，写真（figure）にする
    const p = img.parent("p");
    if (p.length && p.contents().toArray().every((n) => n === el || (n.type === "text" && !n.data.trim()))) {
      p.replaceWith(`<figure>${$.html(img)}</figure>`);
    }
  });

  $("p").each((i, el) => {
    if (!$(el).text().trim() && !$(el).find("img").length) $(el).remove();
  });
  return $.html().trim();
};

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

  // ===== 詳細ページ（本文があれば作る） =====
  const d = data.detail && typeof data.detail === "object" ? data.detail : {};
  const body_ja = str(d.body_ja) ? renderBody(str(d.body_ja), "ja", where, errors) : "";
  const body_en = str(d.body_en) ? renderBody(str(d.body_en), "en", where, errors) : "";
  if (body_ja) item.detail = { body_ja, body_en: body_en || body_ja };
  else if (body_en) errors.push(`${where}: 詳細ページの本文（日本語）が空です`);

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
