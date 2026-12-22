// content/events.yml（行事紹介．Pages CMS の「行事紹介」から編集する）を確かめ，
// docs/events.html の自動で作る部分（events:timeline と events:gallery の印の間）を作り直す
//
//   npm run build:events   … events.html を作り直す（GitHub Actions が保存のたびに自動で実行する）
//   npm run check:events   … 確かめるだけ（events.html は書き換えない）
//
// 行事も写真も，content/events.yml に書いてある順番で並ぶ．写真の縦横の大きさは画像から自動で読む
// 問題が1つでもあれば events.html は書き換えずに失敗にする
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import sizeOf from "image-size";
import { JOIN, TIMELINE_SIZES, GALLERY_SIZES, toSitePunctuation, renderTimeline, renderGallery } from "../docs/admin/js/render/events.js";

const SRC = "content/events.yml";
const PAGE = "docs/events.html";
const SITE = "docs";
const checkOnly = process.argv.includes("--check");

const str = (v) => (v === undefined || v === null ? "" : String(v).trim());

let data;
try {
  data = parse(readFileSync(SRC, "utf8").replace(/^﻿/, "")) ?? {};
} catch (e) {
  console.error(`${SRC} を読み取れません（${e.message.split("\n")[0]}）`);
  process.exit(1);
}

const errors = [];

// 写真1枚を確かめる（縦横の大きさは画像から読む）
const photo = (raw, where, sizes, plain) => {
  const r = raw && typeof raw === "object" ? raw : {};
  const src = str(r.image).replace(/^\/+/, "").replace(/^docs\//, "");
  const alt = toSitePunctuation(str(r.alt));
  const size = str(r.size) || plain;
  if (!src && !alt) return null; // 空なら無視する
  if (!src) return errors.push(`${where}：写真が選ばれていません`), null;
  if (src.split("/").includes("..") || !existsSync(join(SITE, src)))
    return errors.push(`${where}：写真（${src}）が見つかりません`), null;
  if (!alt) return errors.push(`${where}：写真の説明（何が写っているか）を書いてください`), null;
  if (!(size in sizes)) return errors.push(`${where}：写真の大きさ（${size}）がわかりません`), null;
  let dim;
  try {
    dim = sizeOf(readFileSync(join(SITE, src)));
  } catch {
    return errors.push(`${where}：写真（${src}）を読み取れません`), null;
  }
  return { src, width: dim.width, height: dim.height, alt, size };
};

const events = [];
(Array.isArray(data.events) ? data.events : []).forEach((raw, i) => {
  const e = raw && typeof raw === "object" ? raw : {};
  const ev = {
    month_ja: toSitePunctuation(str(e.month_ja)),
    month_en: str(e.month_en),
    title_ja: toSitePunctuation(str(e.title_ja)),
    title_en: str(e.title_en),
    join: str(e.join) || "none",
    text_ja: toSitePunctuation(str(e.text_ja)),
    text_en: str(e.text_en),
  };
  const where = `${i + 1}つ目の行事（${ev.title_ja || "名前なし"}）`;
  if (!ev.month_ja) errors.push(`${where}：時期が空です`);
  if (!ev.title_ja) errors.push(`${where}：行事名が空です`);
  if (!ev.text_ja) errors.push(`${where}：説明が空です`);
  if (!(ev.join in JOIN)) errors.push(`${where}：参加を選んでください`);
  ev.photos = (Array.isArray(e.photos) ? e.photos : [])
    .map((p, j) => photo(p, `${where}の${j + 1}枚目の写真`, TIMELINE_SIZES, "auto"))
    .filter(Boolean);
  events.push(ev);
});

const gallery = (Array.isArray(data.gallery) ? data.gallery : [])
  .map((p, j) => photo(p, `ギャラリーの${j + 1}枚目`, GALLERY_SIZES, "normal"))
  .filter(Boolean);

if (errors.length) {
  console.error(`行事紹介のデータに ${errors.length} 件の問題があります:`);
  errors.forEach((e) => console.error(`- ${e}`));
  process.exit(1);
}

const timelineHtml = renderTimeline(events);
const galleryHtml = renderGallery(gallery);

const page = readFileSync(PAGE, "utf8");
const nl = page.includes("\r\n") ? "\r\n" : "\n";
const replaceBlock = (html, name, body) => {
  const re = new RegExp(`(<!-- events:${name}:start[^>]*-->)[\\s\\S]*?(\\n?[ \\t]*<!-- events:${name}:end -->)`);
  if (!re.test(html)) {
    console.error(`${PAGE} に events:${name} の印が見つかりません`);
    process.exit(1);
  }
  const inner = body
    .split("\n")
    .map((line) => (line ? " ".repeat(8) + line : line))
    .join(nl);
  return html.replace(re, (all, start, end) => `${start}${nl}${inner}${nl}${end.replace(/^\r?\n/, "")}`);
};
const next = replaceBlock(replaceBlock(page, "timeline", timelineHtml), "gallery", galleryHtml);

const count = `行事 ${events.length} 件，ギャラリー ${gallery.length} 枚`;
if (checkOnly) {
  console.log(`${SRC}: ${count}，問題ありません`);
} else {
  if (next !== page) writeFileSync(PAGE, next);
  console.log(`${PAGE} を作り直しました：${count}`);
}
