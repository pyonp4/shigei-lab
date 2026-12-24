// content/research/*.md（研究1件が1ファイル）の基本情報を確かめ，
// 各研究ページの「他の研究」（research:side の印の間）を作り直す．
//
//   npm run build:research … 研究ページを作り直す（GitHub Actions が保存のたびに自動で実行する）
//   npm run check:research … 確かめるだけ（研究ページは書き換えない）
//
// 「他の研究」には，自分以外の研究（hidden でないもの）が order の順に並ぶ．
// 問題が1つでもあれば，どのページも書き換えずに失敗にする．
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import sizeOf from "image-size";
import { esc } from "../docs/admin/js/render/events.js";

const SRC = "content/research";
const SITE = "docs";
const CATEGORIES = ["vision", "iot", "nlp", "ee"];

const checkOnly = process.argv.includes("--check");

const errors = [];
const researches = [];
const pages = new Map();
const files = readdirSync(SRC).filter((file) => file.endsWith(".md")).sort();

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// 文字列が必須の項目を確かめる．
function checkString(value, field, where) {
  if (typeof value !== "string" || !value.trim()) {
    errors.push(where + ": " + field + " は空でない文字列にしてください");
    return false;
  }
  return true;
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
  if (!isRecord(data)) {
    errors.push(where + ": front matter は項目名と値の組み合わせで書いてください");
    continue;
  }

  for (const field of ["tag_ja", "tag_en", "title_ja", "title_en", "researcher_ja", "researcher_en"]) {
    checkString(data[field], field, where);
  }

  if (checkString(data.page, "page", where)) {
    if (!/^[\w-]+\.html$/.test(data.page)) {
      errors.push(where + ": page は HTML のファイル名にしてください");
    } else if (pages.has(data.page)) {
      errors.push(where + ": page（" + data.page + "）が " + pages.get(data.page) + " と重複しています");
    } else {
      pages.set(data.page, where);
      researches.push(data);
    }
  }

  if (!Number.isSafeInteger(data.order) || data.order < 1) {
    errors.push(where + ": order は正の整数にしてください");
  }
  if (typeof data.hidden !== "boolean") {
    errors.push(where + ": hidden は true または false にしてください");
  }
  if (!CATEGORIES.includes(data.category)) {
    errors.push(where + ": category は " + CATEGORIES.join("・") + " から選んでください");
  }

  if (!isRecord(data.card)) {
    errors.push(where + ": card の項目がありません");
    continue;
  }

  for (const field of ["title_ja", "title_en", "summary_ja", "summary_en"]) {
    checkString(data.card[field], "card." + field, where);
  }

  const image = data.card.image;
  if (!checkString(image, "card.image", where)) continue;
  if (!image.startsWith("images/") || image.includes("\\") ||
      image.split("/").some((part) => part === "" || part === "." || part === "..")) {
    errors.push(where + ": card.image は images/ から始まる画像のパスにしてください");
    continue;
  }
  const path = join(SITE, image);
  try {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
      errors.push(where + ": card.image（" + image + "）が見つかりません");
      continue;
    }
    sizeOf(readFileSync(path));
  } catch {
    errors.push(where + ": card.image（" + image + "）を画像として読み取れません");
  }
}

// 研究ページを読み，「他の研究」の印が1組だけあることを確かめる．
const SIDE = /(<!-- research:side:start[^>]*-->)[\s\S]*?([ \t]*<!-- research:side:end -->)/;
const count = (text, part) => text.split(part).length - 1;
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
  if (count(html, "<!-- research:side:start") !== 1 || count(html, "<!-- research:side:end -->") !== 1 || !SIDE.test(html)) {
    errors.push(path + ": 「他の研究」の印（research:side:start と research:side:end）を1組だけ書いてください");
    continue;
  }
  htmls.set(page, html);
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

// data-en は表示のときに HTML として読まれるので，2回エスケープする．
const en = (text) => ` data-en="${esc(esc(text))}"`;
const sideItem = (r) => [
  "<li>",
  `  <a href="${esc(r.page)}">`,
  `    <span class="research-side__tag"${en(r.tag_en)}>${esc(r.tag_ja)}</span>`,
  `    <span${en(r.title_en)}>${esc(r.title_ja)}</span>`,
  "  </a>",
  "</li>",
];

const visible = researches.filter((r) => !r.hidden).sort((a, b) => a.order - b.order || a.page.localeCompare(b.page));
let changed = 0;
for (const [page, html] of htmls) {
  const nl = html.includes("\r\n") ? "\r\n" : "\n";
  const lines = visible.filter((r) => r.page !== page).flatMap(sideItem);
  const body = lines.map((line) => " ".repeat(12) + line + nl).join("");
  const next = html.replace(SIDE, (all, start, end) => start + nl + body + end);
  if (next === html) continue;
  writeFileSync(join(SITE, page), next);
  changed += 1;
}
console.log("研究ページの「他の研究」を作り直しました：" + htmls.size + " ページ（変更 " + changed + " ページ）");
