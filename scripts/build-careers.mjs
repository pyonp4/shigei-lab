// content/careers.yml（就職先．Pages CMS の「就職先」から編集する）を確かめ，
// docs/careers.html の自動で作る部分（careers の印の間）を作り直す
//
//   npm run build:careers   … careers.html を作り直す（GitHub Actions が保存のたびに自動で実行する）
//   npm run check:careers   … 確かめるだけ（careers.html は書き換えない）
//
// 期間も会社も，content/careers.yml に書いてある順番で並ぶ．問題が1つでもあれば careers.html は書き換えずに失敗にする
import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "yaml";

const SRC = "content/careers.yml";
const PAGE = "docs/careers.html";
const checkOnly = process.argv.includes("--check");

const str = (v) => (v === undefined || v === null ? "" : String(v).trim());
const toSitePunctuation = (text) => text.replace(/、/g, "，").replace(/。/g, "．");
const esc = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const en = (ja, enText) => (enText && enText !== ja ? ` data-en="${esc(esc(enText))}"` : "");

let data;
try {
  data = parse(readFileSync(SRC, "utf8").replace(/^﻿/, "")) ?? {};
} catch (e) {
  console.error(`${SRC} を読み取れません（${e.message.split("\n")[0]}）`);
  process.exit(1);
}

const errors = [];
const periods = [];
(Array.isArray(data.periods) ? data.periods : []).forEach((raw, i) => {
  const p = raw && typeof raw === "object" ? raw : {};
  const period = {
    title_ja: toSitePunctuation(str(p.title_ja)),
    title_en: str(p.title_en),
    companies: [],
  };
  const where = `${i + 1}つ目の期間（${period.title_ja || "見出しなし"}）`;
  (Array.isArray(p.companies) ? p.companies : []).forEach((c, j) => {
    const r = c && typeof c === "object" ? c : { name: c };
    const company = { name: toSitePunctuation(str(r.name)), former: toSitePunctuation(str(r.former)) };
    if (!company.name && !company.former) return; // 空の行は無視する
    if (!company.name) return errors.push(`${where}の${j + 1}社目：会社名が空です`);
    period.companies.push(company);
  });
  if (!period.title_ja && !period.companies.length) return; // 空の期間は無視する
  if (!period.title_ja) errors.push(`${where}：見出し（期間）が空です`);
  if (!period.companies.length) errors.push(`${where}：会社が1つもありません`);
  periods.push(period);
});

if (errors.length) {
  console.error(`就職先のデータに ${errors.length} 件の問題があります:`);
  errors.forEach((e) => console.error(`- ${e}`));
  process.exit(1);
}

const html = periods
  .map((p) =>
    [
      `<h3 class="career-period"${en(p.title_ja, p.title_en)}>${esc(p.title_ja)}</h3>`,
      `<ul class="career-list">`,
      ...p.companies.map(
        (c) => `  <li>${esc(c.name)}${c.former ? `<span class="career-former">（旧：${esc(c.former)}）</span>` : ""}</li>`
      ),
      `</ul>`,
    ].join("\n")
  )
  .join("\n\n");

const page = readFileSync(PAGE, "utf8");
const nl = page.includes("\r\n") ? "\r\n" : "\n";
const re = /(<!-- careers:start[^>]*-->)[\s\S]*?(\n?[ \t]*<!-- careers:end -->)/;
if (!re.test(page)) {
  console.error(`${PAGE} に careers の印が見つかりません`);
  process.exit(1);
}
const body = html
  .split("\n")
  .map((line) => (line ? " ".repeat(8) + line : line))
  .join(nl);
const next = page.replace(re, (all, start, end) => `${start}${nl}${body}${nl}${end.replace(/^\r?\n/, "")}`);

const count = `${periods.length} 期間，${periods.reduce((n, p) => n + p.companies.length, 0)} 社`;
if (checkOnly) {
  console.log(`${SRC}: ${count}，問題ありません`);
} else {
  if (next !== page) writeFileSync(PAGE, next);
  console.log(`${PAGE} を作り直しました：${count}`);
}
