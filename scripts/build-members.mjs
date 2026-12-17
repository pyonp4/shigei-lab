// content/members/*.md（メンバー1人が1ファイル）と content/members-order.yml（並び順）を確かめ、
// docs/members.html の自動で作る部分（members:faculty と members:students の印の間）を作り直す
// 編集は編集画面（docs/admin/）か Pages CMS から行う
//
//   npm run build:members   … members.html を作り直す（GitHub Actions が保存のたびに自動で実行する）
//   npm run check:members   … 確かめるだけ（members.html は書き換えない）
//
// 問題が1つでもあれば members.html は書き換えずに失敗にする
// できあがるのはふつうの HTML なので、JavaScript が動かない環境でも表示され、名前を押すとプロフィールが開く（js/main.js の setupDialogs）
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { normalizeMember, sortMembers, renderMembers, indent } from "../docs/admin/js/render/members.js";

const SRC = "content/members";
const ORDER = "content/members-order.yml";
const PAGE = "docs/members.html";
const SITE = "docs";
const checkOnly = process.argv.includes("--check");

const errors = [];
const members = [];

for (const file of readdirSync(SRC).filter((f) => f.endsWith(".md")).sort()) {
  const where = `${SRC}/${file}`;
  const text = readFileSync(join(SRC, file), "utf8").replace(/^\uFEFF/, "");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) {
    errors.push(`${where}: 先頭の --- で囲まれた部分がありません`);
    continue;
  }
  let d;
  try {
    d = parse(m[1]) ?? {};
  } catch (e) {
    errors.push(`${where}: 読み取れません（${e.message.split("\n")[0]}）`);
    continue;
  }
  const member = normalizeMember(d, file, where, errors);
  if (member.photo && !member.photo.split("/").includes("..") && !existsSync(join(SITE, member.photo)))
    errors.push(`${where}: 写真（${member.photo}）が見つかりません`);
  members.push(member);
}

if (errors.length) {
  console.error(`メンバーのデータに ${errors.length} 件の問題があります:`);
  errors.forEach((e) => console.error(`- ${e}`));
  process.exit(1);
}

// 並び順（content/members-order.yml）．メンバーの名前（またはファイルの場所）で書く
// ここにない人は，そのグループの最後に（ファイル名の順で）並ぶ．もういない人が残っていても無視する
let order = [];
if (existsSync(ORDER)) {
  try {
    order = (parse(readFileSync(ORDER, "utf8").replace(/^\uFEFF/, "")) ?? {}).order;
  } catch (e) {
    console.error(`${ORDER} を読み取れません（${e.message.split("\n")[0]}）`);
    process.exit(1);
  }
}
const sorted = sortMembers(members, order);
const { facultyHtml, studentsHtml, byGroup } = renderMembers(sorted);
const faculty = byGroup.faculty;

// ===== members.html の印の間を入れ替える =====
const page = readFileSync(PAGE, "utf8");
const nl = page.includes("\r\n") ? "\r\n" : "\n";
const replaceBlock = (html, name, body) => {
  const re = new RegExp(`(<!-- members:${name}:start[^>]*-->)[\\s\\S]*?(\\n?[ \\t]*<!-- members:${name}:end -->)`);
  if (!re.test(html)) {
    console.error(`${PAGE} に members:${name} の印が見つかりません`);
    process.exit(1);
  }
  const inner = body ? `${nl}${indent(body, 8).split("\n").join(nl)}${nl}` : nl;
  return html.replace(re, (all, start, end) => `${start}${inner}${end.replace(/^\r?\n/, "")}`);
};
const next = replaceBlock(replaceBlock(page, "faculty", facultyHtml), "students", studentsHtml);

const count = `${members.length} 人（教員・スタッフ ${faculty.length} 人，学生 ${members.length - faculty.length} 人）`;
if (checkOnly) {
  console.log(`${SRC}: ${count}，問題ありません`);
} else {
  if (next !== page) writeFileSync(PAGE, next);
  console.log(`${PAGE} を作り直しました：${count}`);
}
