// content/research/*.md（研究1件が1ファイル）を確かめ，サイトの次のファイルを作り直す
//   - 各研究ページ docs/research1.html など：ひな形 scripts/research-page.html に，見出し・本文・「他の研究」を入れてまるごと作る
//   - 研究紹介ページ docs/research.html の分野とカード（content/research/categories.json の順）
//   - 編集画面で使う研究の一覧 docs/data/research.json
//
//   npm run build:research … 作り直す（GitHub Actions が保存のたびに自動で実行する）
//   npm run check:research … 確かめるだけ（サイトのファイルは書き換えない）
//
// 本文（body_ja・body_en）は Markdown で書く．使ってよい HTML は docs/admin/js/render/research.js の BODY_… に書いたものだけで，
// それ以外（<script> や onclick など）があるとエラーにする（消して進めるのではなく，止めて知らせる）．
// 「他の研究」とカードには，hidden でない研究が order の順に並ぶ（「他の研究」は自分以外）．
// 確かめ方とカードなどの HTML は render/research.js にある（編集画面と同じもの）．
// 問題が1つでもあれば，どのファイルも書き換えずに失敗にする．
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import sizeOf from "image-size";
import { marked } from "marked";
import sanitizeHtml from "sanitize-html";
import * as cheerio from "cheerio";
import {
  parseCategories, normalizeResearch, visibleResearch, sideItem, renderCards, researchList,
  BODY_TAGS, BODY_ATTRS, BODY_CLASSES, LEFT_BOLD, checkBodyElement, esc, bodyImageSrc, toSitePunctuation, renderArticle, pageValues, fillTemplate,
} from "../docs/admin/js/render/research.js";

const SRC = "content/research";
const SITE = "docs";
const TEMPLATE = "scripts/research-page.html";
const LIST_PAGE = "docs/research.html";
const JSON_OUT = "docs/data/research.json";
const NEW_TAB = { ja: "（新しいタブで開きます）", en: "(opens in a new tab)" };

const checkOnly = process.argv.includes("--check");

const errors = [];
const categories = parseCategories(readFileSync(join(SRC, "categories.json"), "utf8"));
const researches = [];
const pages = new Map();
const files = readdirSync(SRC).filter((file) => file.endsWith(".md")).sort();

// サイトの画像があるか確かめ，縦横の大きさを返す（なければ errors に入れて null）
function imageSize(src, where, label) {
  const path = join(SITE, src);
  try {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
      errors.push(`${where}: ${label}（${src}）が見つかりません`);
      return null;
    }
    return sizeOf(readFileSync(path));
  } catch {
    errors.push(`${where}: ${label}（${src}）を画像として読み取れません`);
    return null;
  }
}

// 本文（Markdown）を，サイトに出す HTML にする．規則は編集画面の docs/admin/js/render/research-body.js と同じ（どちらかを変えたら，もう一方も変える）
//  - 使ってよいタグ・属性だけか確かめる（ほかのものがあればエラー）．念のため sanitize-html でも使ってよいものだけを残す
//  - h1→h2，h4→h3，b→strong，i→em．「**太字：**説明」のように太字にならずに残った **…** も太字にする
//  - <div class="point-list"> で囲んだ箇条書きは，枠線の付いた箇条書き（<ul class="point-list">）にする
//  - 箇条書きの1項目が <span lang="en"> だけのときは，項目（<li>）に lang="en" を付ける
//  - 画像だけの段落は図（<figure>）にし，画像の title（![説明](場所 "図の説明") の "…"）を図の説明（<figcaption>）にする．縦横の大きさを付ける
//  - 表は情報の表（info-table）にし，各行の1列目を項目（th）にする
//  - 外部リンクは新しいタブで開く．日本語の本文は「、」「。」を「，」「．」に直す
function renderBody(markdown, lang, where) {
  const label = `本文（${lang === "ja" ? "日本語" : "英語"}）`;
  const raw = marked.parse(markdown, { gfm: true, breaks: false });
  let $ = cheerio.load(raw, null, false);
  let ok = true;
  $("*").each((i, el) => {
    for (const p of checkBodyElement(el.tagName.toLowerCase(), el.attribs)) {
      errors.push(`${where}: ${label}：${p}`);
      ok = false;
    }
  });
  if (!ok) return "";

  const clean = sanitizeHtml(raw, {
    allowedTags: BODY_TAGS,
    allowedAttributes: BODY_ATTRS,
    allowedClasses: BODY_CLASSES,
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: { b: "strong", i: "em", h1: "h2", h4: "h3" },
  });
  $ = cheerio.load(clean, null, false);

  $("div.point-list").each((i, el) => {
    const kids = $(el).contents().toArray().filter((n) => !(n.type === "text" && !n.data.trim()));
    if (kids.length !== 1 || !["ul", "ol"].includes(kids[0].tagName)) {
      errors.push(`${where}: ${label}の <div class="point-list"> の中には，箇条書きを1つだけ書いてください（前後に空行を入れる）`);
      return;
    }
    $(kids[0]).addClass("point-list");
    $(el).replaceWith(kids[0]);
  });

  // 太字にならずに残った **…** を太字にする（コードの中はそのまま）
  const fixBold = (node) => {
    if (node.type === "text" && LEFT_BOLD.test(node.data)) {
      LEFT_BOLD.lastIndex = 0;
      $(node).replaceWith(esc(node.data).replace(LEFT_BOLD, "<strong>$1</strong>"));
    } else if (node.type === "tag" && node.tagName !== "code") [...(node.children || [])].forEach(fixBold);
    LEFT_BOLD.lastIndex = 0;
  };
  $.root().contents().toArray().forEach(fixBold);

  // 箇条書きの1項目がまるごと英語（<span lang="en">…</span> だけ）のときは，項目に lang="en" を付ける（番号も英語の字形にする）
  $("li").each((i, el) => {
    const kids = $(el).contents().toArray().filter((n) => !(n.type === "text" && !n.data.trim()));
    if (kids.length === 1 && kids[0].tagName === "span" && $(kids[0]).attr("lang") === "en" && !$(kids[0]).attr("class")) {
      $(el).attr("lang", "en").html($(kids[0]).html());
    }
  });

  $("img").each((i, el) => {
    const img = $(el);
    const src = bodyImageSrc(img.attr("src"));
    const alt = (img.attr("alt") || "").trim();
    const caption = (img.attr("title") || "").trim();
    if (!alt) errors.push(`${where}: ${label}の画像（${src}）に説明を書いてください（画面を読み上げて使う人のため）`);
    const size = imageSize(src, where, `${label}の画像`);
    img.removeAttr("title").removeAttr("width").removeAttr("height");
    img.attr({ src, alt });
    if (size) img.attr({ width: String(size.width), height: String(size.height) });
    // 画像だけの段落は図にする
    const p = img.parent("p");
    if (p.length && p.contents().toArray().every((n) => n === el || (n.type === "text" && !n.data.trim()))) {
      const cap = caption ? `<figcaption>${esc(caption)}</figcaption>` : "";
      p.replaceWith(`<figure>${$.html(img)}${cap}</figure>`);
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

  $("a").each((i, el) => {
    const a = $(el);
    if (/^https?:\/\//i.test(a.attr("href") || "")) {
      a.attr({ class: "ext-link", target: "_blank", rel: "noopener" });
      a.append(`<span class="visually-hidden">${NEW_TAB[lang]}</span>`);
    }
  });

  if (lang === "ja") {
    const walk = (node) => {
      if (node.type === "text") node.data = toSitePunctuation(node.data);
      (node.children || []).forEach(walk);
    };
    $.root().contents().each((i, n) => walk(n));
  }

  $("p").each((i, el) => {
    if (!$(el).text().trim() && !$(el).find("img").length) $(el).remove();
  });
  return $.html().trim();
}

for (const file of files) {
  const where = SRC + "/" + file;
  let data;
  try {
    const text = readFileSync(join(SRC, file), "utf8").replace(/^\uFEFF/, "");
    const frontMatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
    if (!frontMatter) {
      errors.push(where + ": 先頭の --- で囲まれた部分がありません");
      continue;
    }
    data = parse(frontMatter[1]);
  } catch (e) {
    errors.push(where + ": 読み取れません（" + e.message.split("\n")[0] + "）");
    continue;
  }
  const r = normalizeResearch(data, file, where, errors, categories);
  if (r.page && /^[\w-]+\.html$/.test(r.page)) {
    if (pages.has(r.page)) {
      errors.push(where + ": page（" + r.page + "）が " + pages.get(r.page) + " と重複しています");
      continue;
    }
    if (r.page === "research.html") errors.push(where + ": page に research.html（研究紹介ページ）は使えません");
    pages.set(r.page, where);
  }
  researches.push(r);

  // カードの画像がサイトにあるか確かめ，縦横の大きさを調べる
  const image = r.card.image;
  if (image && !errors.some((e) => e.startsWith(where + ": card.image"))) {
    const size = imageSize(image, where, "card.image");
    if (size) {
      r.card.width = size.width;
      r.card.height = size.height;
    }
  }

  // 本文
  r.html_ja = r.body_ja ? renderBody(r.body_ja, "ja", where) : "";
  r.html_en = r.body_en ? renderBody(r.body_en, "en", where) : "";
}

const count = (text, part) => text.split(part).length - 1;
// 印（<!-- name:start … --> と <!-- name:end -->）が1組だけあるか確かめる
const markerRe = (name) => new RegExp(`(<!-- ${name}:start[^>]*-->)[\\s\\S]*?([ \\t]*<!-- ${name}:end -->)`);
const hasMarker = (html, name) => count(html, `<!-- ${name}:start`) === 1 && count(html, `<!-- ${name}:end -->`) === 1 && markerRe(name).test(html);

// ひな形（先頭の説明のコメントは外す）
let template = "";
try {
  template = readFileSync(TEMPLATE, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/^<!--[\s\S]*?-->\n/, "");
  for (const key of ["article", "side", "title_ja", "menu", "areas"]) if (!template.includes(`{{${key}}}`)) errors.push(`${TEMPLATE}: {{${key}}} がありません`);
} catch {
  errors.push(TEMPLATE + " が見つかりません");
}

// 研究紹介ページを読み，分野ごとのカードの印を確かめる
let listHtml = "";
try {
  listHtml = readFileSync(LIST_PAGE, "utf8");
  for (const name of ["research:menu", "research:nav", "research:areas"]) {
    if (!hasMarker(listHtml, name)) errors.push(`${LIST_PAGE}: ${name}:start と ${name}:end を1組だけ書いてください`);
  }
} catch {
  errors.push(LIST_PAGE + " が見つかりません");
}

if (errors.length) {
  console.error("研究のデータに " + errors.length + " 件の問題があります:");
  errors.forEach((error) => console.error("- " + error));
  process.exit(1);
}

if (checkOnly) {
  console.log(SRC + ": " + files.length + " 件，問題ありません");
  process.exit(0);
}

// 前と同じ改行（CRLF か LF）で書く．中身が同じなら書かない
const read = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};
const write = (path, before, next) => {
  if (before !== null && before.includes("\r\n")) next = next.replace(/\r?\n/g, "\r\n");
  if (next === before) return 0;
  writeFileSync(path, next);
  return 1;
};
// 印の間を body（行の配列）で入れ替える．行の頭は indent 文字ぶん下げる
const replaceMarker = (html, name, lines, indent) => {
  const nl = html.includes("\r\n") ? "\r\n" : "\n";
  const body = lines.map((line) => (line ? " ".repeat(indent) + line : line) + nl).join("");
  return html.replace(markerRe(name), (all, start, end) => start + nl + body + end);
};

const visible = visibleResearch(researches);
const entries = Object.entries(categories);
const links = entries.map(([id, cat]) =>
  `<li><a href="research.html#${id}"${cat.ja === cat.en ? "" : ` data-en="${esc(esc(cat.en))}"`}>${esc(cat.ja)}</a></li>`);
const menu = links.map((line) => " ".repeat(14) + line).join("\n");
const areas = links.map((line) => " ".repeat(12) + line).join("\n");
let changed = 0;
for (const r of researches) {
  const article = renderArticle(r, r.html_ja, r.html_en);
  const side = visible.filter((x) => x.page !== r.page).flatMap(sideItem);
  const path = join(SITE, r.page);
  changed += write(path, read(path), fillTemplate(template, { ...pageValues(r, article, side, categories), menu, areas }));
}

const nav = entries.map(([id, cat]) =>
  `<li><a href="#${id}"><span class="category-nav__en">${esc(cat.tag)}</span><span data-en="${esc(esc(cat.nav_en || cat.en))}">${esc(cat.ja)}</span></a></li>`);
const sections = entries.map(([id, cat], i) => [
  `<section class="section${i % 2 ? " section--sub" : ""} research-category" id="${id}" aria-labelledby="${id}-title">`,
  '  <div class="container">',
  `    <span class="category-label">${esc(cat.tag)}</span>`,
  `    <h2 class="section-title" id="${id}-title" data-en="${esc(esc(cat.en))}">${esc(cat.ja)}</h2>`,
  ...(cat.lead_ja ? [`    <p class="section-lead" data-en="${esc(esc(cat.lead_en || cat.lead_ja))}">${esc(cat.lead_ja)}</p>`] : []),
  ...renderCards(visible, id, categories).split("\n").map((line) => "    " + line),
  "  </div>",
  "</section>",
].join("\n"));
let nextList = replaceMarker(listHtml, "research:menu", links, 14);
nextList = replaceMarker(nextList, "research:nav", nav, 10);
nextList = replaceMarker(nextList, "research:areas", sections.join("\n\n").split("\n"), 4);
changed += write(LIST_PAGE, listHtml, nextList);
changed += write(JSON_OUT, read(JSON_OUT), JSON.stringify({ items: researchList(researches) }, null, 2) + "\n");

console.log(`研究のページを作り直しました：研究ページ ${researches.length} ページ・${LIST_PAGE}・${JSON_OUT}（変更 ${changed} ファイル）`);
