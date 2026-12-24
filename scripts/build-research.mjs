// content/research/*.md（研究1件が1ファイル）を確かめ，サイトの次の部分を作り直す
//   - 各研究ページの「他の研究」（research:side の印の間）
//   - 研究紹介ページ docs/research.html の分野ごとのカード（research:cards:<分野> の印の間）
//   - 編集画面で使う研究の一覧 docs/data/research.json
//
//   npm run build:research … 作り直す（GitHub Actions が保存のたびに自動で実行する）
//   npm run check:research … 確かめるだけ（サイトのファイルは書き換えない）
//
// 「他の研究」とカードには，hidden でない研究が order の順に並ぶ（「他の研究」は自分以外）．
// 確かめ方とカードなどの HTML は docs/admin/js/render/research.js にある（編集画面と同じもの）．
// 問題が1つでもあれば，どのファイルも書き換えずに失敗にする．
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import sizeOf from "image-size";
import { CATEGORIES, normalizeResearch, visibleResearch, sideItem, renderCards, researchList } from "../docs/admin/js/render/research.js";

const SRC = "content/research";
const SITE = "docs";
const LIST_PAGE = "docs/research.html";
const JSON_OUT = "docs/data/research.json";

const checkOnly = process.argv.includes("--check");

const errors = [];
const researches = [];
const pages = new Map();
const files = readdirSync(SRC).filter((file) => file.endsWith(".md")).sort();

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
  const before = errors.length;
  const r = normalizeResearch(data, file, where, errors);
  if (errors.length > before && !r.page) continue;

  if (r.page && /^[\w-]+\.html$/.test(r.page)) {
    if (pages.has(r.page)) {
      errors.push(where + ": page（" + r.page + "）が " + pages.get(r.page) + " と重複しています");
      continue;
    }
    pages.set(r.page, where);
  }
  researches.push(r);

  // カードの画像がサイトにあるか確かめ，縦横の大きさを調べる
  const image = r.card.image;
  if (!image || errors.some((e) => e.startsWith(where + ": card.image"))) continue;
  const path = join(SITE, image);
  try {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
      errors.push(where + ": card.image（" + image + "）が見つかりません");
      continue;
    }
    const size = sizeOf(readFileSync(path));
    r.card.width = size.width;
    r.card.height = size.height;
  } catch {
    errors.push(where + ": card.image（" + image + "）を画像として読み取れません");
  }
}

const count = (text, part) => text.split(part).length - 1;
// 印（<!-- name:start … --> と <!-- name:end -->）が1組だけあるか確かめる
const markerRe = (name) => new RegExp(`(<!-- ${name}:start[^>]*-->)[\\s\\S]*?([ \\t]*<!-- ${name}:end -->)`);
const hasMarker = (html, name) => count(html, `<!-- ${name}:start`) === 1 && count(html, `<!-- ${name}:end -->`) === 1 && markerRe(name).test(html);

// 研究ページを読み，「他の研究」の印を確かめる
const htmls = new Map();
for (const [page, where] of pages) {
  const path = join(SITE, page);
  let html;
  try {
    html = readFileSync(path, "utf8");
  } catch {
    errors.push(where + ": 研究ページ（" + path + "）が見つかりません");
    continue;
  }
  if (!hasMarker(html, "research:side")) {
    errors.push(path + ": 「他の研究」の印（research:side:start と research:side:end）を1組だけ書いてください");
    continue;
  }
  htmls.set(page, html);
}

// 研究紹介ページを読み，分野ごとのカードの印を確かめる
let listHtml = "";
try {
  listHtml = readFileSync(LIST_PAGE, "utf8");
  for (const category of Object.keys(CATEGORIES)) {
    if (!hasMarker(listHtml, `research:cards:${category}`))
      errors.push(`${LIST_PAGE}: カードの印（research:cards:${category}:start と research:cards:${category}:end）を1組だけ書いてください`);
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

// 印の間を body（行の配列）で入れ替える．行の頭は indent 文字ぶん下げる
const replaceMarker = (html, name, lines, indent) => {
  const nl = html.includes("\r\n") ? "\r\n" : "\n";
  const body = lines.map((line) => (line ? " ".repeat(indent) + line : line) + nl).join("");
  return html.replace(markerRe(name), (all, start, end) => start + nl + body + end);
};
const write = (path, before, next) => {
  if (next === before) return 0;
  writeFileSync(path, next);
  return 1;
};

const visible = visibleResearch(researches);
let changed = 0;
for (const [page, html] of htmls) {
  const lines = visible.filter((r) => r.page !== page).flatMap(sideItem);
  changed += write(join(SITE, page), html, replaceMarker(html, "research:side", lines, 12));
}

let nextList = listHtml;
for (const category of Object.keys(CATEGORIES)) {
  nextList = replaceMarker(nextList, `research:cards:${category}`, renderCards(visible, category).split("\n"), 8);
}
changed += write(LIST_PAGE, listHtml, nextList);

let oldJson = "";
try {
  oldJson = readFileSync(JSON_OUT, "utf8");
} catch {
  // まだないときは新しく作る
}
changed += write(JSON_OUT, oldJson, JSON.stringify({ items: researchList(researches) }, null, 2) + "\n");

console.log(`研究のページを作り直しました：研究ページ ${htmls.size} ページ・${LIST_PAGE}・${JSON_OUT}（変更 ${changed} ファイル）`);
