// content/research/*.md（研究1件が1ファイル）の基本情報を確かめる．
// npm run check:research … front matter を検証する．
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import sizeOf from "image-size";

const SRC = "content/research";
const SITE = "docs";
const CATEGORIES = ["vision", "iot", "nlp", "ee"];

const errors = [];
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

if (errors.length) {
  console.error("研究のデータに " + errors.length + " 件の問題があります:");
  errors.forEach((error) => console.error("- " + error));
  process.exit(1);
}

console.log(SRC + ": " + files.length + " 件，問題ありません");
