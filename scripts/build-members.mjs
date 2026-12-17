// content/members/*.md（メンバー1人が1ファイル。Pages CMS の「メンバー」から追加・編集する）と
// content/members-order.yml（並び順。Pages CMS の「メンバーの並び順」で並び替える）を確かめ、
// docs/members.html の自動で作る部分（members:faculty と members:students の印の間）を作り直す
//
//   npm run build:members   … members.html を作り直す（GitHub Actions が保存のたびに自動で実行する）
//   npm run check:members   … 確かめるだけ（members.html は書き換えない）
//
// 問題が1つでもあれば members.html は書き換えずに失敗にする
// できあがるのはふつうの HTML なので、JavaScript が動かない環境でも表示され、名前を押すとプロフィールが開く（js/main.js の setupDialogs）
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

const SRC = "content/members";
const ORDER = "content/members-order.yml";
const PAGE = "docs/members.html";
const SITE = "docs";
const checkOnly = process.argv.includes("--check");

// グループ（この順に並ぶ）。faculty は「教員・スタッフ」、それ以外は「学生」の欄に入る
// 博士課程と研究生は横に並べる（row: true）
const GROUPS = {
  faculty: { ja: "教員・スタッフ", en: "Faculty & Staff" },
  doctor: { ja: "博士課程", en: "Doctoral Students", row: true },
  research: { ja: "研究生", en: "Research Students", row: true },
  m2: { ja: "修士2年（M2）", en: "Master’s 2nd Year (M2)" },
  m1: { ja: "修士1年（M1）", en: "Master’s 1st Year (M1)" },
  b4: { ja: "学部4年（B4）", en: "Undergraduate 4th Year (B4)" },
};

// 役職・学年（Pages CMS で選ぶ）→ どのグループに並ぶか，英語の表示
const ROLES = {
  教授: { group: "faculty", en: "Professor" },
  准教授: { group: "faculty", en: "Associate Professor" },
  助教: { group: "faculty", en: "Assistant Professor" },
  技術職員: { group: "faculty", en: "Technical Staff" },
  D3: { group: "doctor", en: "D3" },
  D2: { group: "doctor", en: "D2" },
  D1: { group: "doctor", en: "D1" },
  研究生: { group: "research", en: "Research Student" },
  M2: { group: "m2", en: "M2" },
  M1: { group: "m1", en: "M1" },
  B4: { group: "b4", en: "B4" },
};

const str = (v) => (v === undefined || v === null ? "" : String(v).trim());
const toSitePunctuation = (text) => text.replace(/、/g, "，").replace(/。/g, "．");
const esc = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// data-en="…" を付ける（英語が空か日本語と同じなら付けない）
const en = (ja, enText) => (enText && enText !== ja ? ` data-en="${esc(esc(enText))}"` : "");
const isExternal = (url) => /^https?:\/\//i.test(url);
const isSafeUrl = (url) => isExternal(url) || /^[\w-]+\.html(#[\w-]*)?$/.test(url);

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
  const role = ROLES[str(d.role)];

  const member = {
    path: `${SRC}/${file}`,
    file,
    id: file.replace(/\.md$/, "").replace(/[^\w-]/g, "-"),
    name: str(d.name),
    name_en: str(d.name_en),
    group: role ? role.group : "",
    role_ja: str(d.role),
    role_en: role ? role.en : "",
    photo: str(d.photo).replace(/^\/+/, "").replace(/^docs\//, ""),
    items: [],
    links: [],
  };
  if (!member.name) errors.push(`${where}: 名前が空です`);
  if (!role) errors.push(`${where}: 役職・学年を選んでください`);
  if (member.photo) {
    const ok = !member.photo.split("/").includes("..") && existsSync(join(SITE, member.photo));
    if (!ok) errors.push(`${where}: 写真（${member.photo}）が見つかりません`);
  }

  // プロフィール：Pages CMS で選んだ種類（_block）ごとに欄が違う．上から順に窓に並ぶ（リンクボタンは一番下）
  (Array.isArray(d.profile) ? d.profile : []).forEach((row, i) => {
    const r = row && typeof row === "object" ? row : {};
    const at = `${where}: プロフィールの${i + 1}つ目`;
    const addItem = (label_ja, label_en, value_ja, value_en, link) => {
      const item = {
        label_ja: toSitePunctuation(label_ja),
        label_en,
        value_ja: toSitePunctuation(value_ja),
        value_en,
        link,
      };
      if (!item.label_ja && !item.value_ja) return; // 空なら無視する
      if (!item.label_ja || !item.value_ja) return errors.push(`${at}は「項目名」と「内容」の両方を書いてください`);
      if (item.link && !isSafeUrl(item.link))
        return errors.push(`${at}のリンク先は research1.html のようなファイル名か，https:// から始まる URL にしてください`);
      member.items.push(item);
    };
    switch (str(r._block)) {
      case "theme":
        addItem("研究テーマ", "Research theme", str(r.theme_ja), str(r.theme_en), str(r.page));
        break;
      case "hometown":
        addItem("出身地・出身校", "Hometown / Previous school", str(r.hometown_ja), str(r.hometown_en), "");
        break;
      case "item":
        addItem(str(r.label_ja), str(r.label_en), str(r.value_ja), str(r.value_en), str(r.link));
        break;
      case "button": {
        const link = { label_ja: str(r.label_ja), label_en: str(r.label_en), url: str(r.url) };
        if (!link.label_ja && !link.url) break;
        if (!link.label_ja || !isSafeUrl(link.url))
          errors.push(`${at}（リンクボタン）は，ボタンの文字と，https:// から始まる URL（またはサイト内のファイル名）を書いてください`);
        else member.links.push(link);
        break;
      }
      default:
        errors.push(`${at}の種類がわかりません（${str(r._block) || "なし"}）`);
    }
  });

  members.push(member);
}

if (errors.length) {
  console.error(`メンバーのデータに ${errors.length} 件の問題があります:`);
  errors.forEach((e) => console.error(`- ${e}`));
  process.exit(1);
}

// 並び順（content/members-order.yml）．メンバーの名前（またはファイルの場所）で書く
// ここにない人は，そのグループの最後に（ファイル名の順で）並ぶ．もういない人が残っていても無視する
const rank = new Map();
if (existsSync(ORDER)) {
  try {
    const o = parse(readFileSync(ORDER, "utf8").replace(/^\uFEFF/, "")) ?? {};
    (Array.isArray(o.order) ? o.order : []).forEach((row) => {
      const path = str(row && typeof row === "object" ? row.member : row).replace(/^\/+/, "");
      if (path && !rank.has(path)) rank.set(path, rank.size);
    });
  } catch (e) {
    console.error(`${ORDER} を読み取れません（${e.message.split("\n")[0]}）`);
    process.exit(1);
  }
}
const pos = (mb) => Math.min(rank.get(mb.name) ?? Infinity, rank.get(mb.path) ?? Infinity);
members.sort((a, b) => pos(a) - pos(b) || a.file.localeCompare(b.file));

const byGroup = {};
Object.keys(GROUPS).forEach((g) => (byGroup[g] = []));
members.forEach((mb) => byGroup[mb.group].push(mb));

const indent = (html, n) =>
  html
    .split("\n")
    .map((line) => (line ? " ".repeat(n) + line : line))
    .join("\n");

const hasProfile = (mb) => mb.items.length > 0 || mb.links.length > 0;

// 名刺（カード）1枚
const card = (mb) => {
  const photo = mb.photo
    ? `<div class="member-photo" aria-hidden="true"><img src="${esc(mb.photo)}" alt=""></div>`
    : `<div class="member-photo" aria-hidden="true">${esc(Array.from(mb.name)[0] || "")}</div>`;
  const name = hasProfile(mb)
    ? `<button type="button" class="member-name member-name--button" aria-haspopup="dialog" aria-controls="profile-${mb.id}">${esc(mb.name)}</button>`
    : `<p class="member-name">${esc(mb.name)}</p>`;
  return [
    `<li class="member-card">`,
    `  ${photo}`,
    `  <div class="member-body">`,
    `    ${name}`,
    `    <span class="member-role"${en(mb.role_ja, mb.role_en)}>${esc(mb.role_ja)}</span>`,
    `  </div>`,
    `</li>`,
  ].join("\n");
};

const grid = (list) => [`<ul class="member-grid">`, indent(list.map(card).join("\n"), 2), `</ul>`].join("\n");

const groupTitle = (g, count) => {
  const label = GROUPS[g];
  const countJa = `${count}名`;
  const countEn = `${count} ${count === 1 ? "student" : "students"}`;
  return `<h3 class="member-group-title" id="${g}"><span data-en="${esc(esc(label.en))}">${esc(label.ja)}</span><span class="member-group-count" data-en="${countEn}">${countJa}</span></h3>`;
};

// プロフィールの窓（名前を押すと開く）
const dialog = (mb) => {
  const lines = [
    `<dialog class="profile-dialog" id="profile-${mb.id}" aria-labelledby="profile-${mb.id}-name">`,
    `  <div class="profile-dialog__inner">`,
    `    <button type="button" class="profile-dialog__close" data-dialog-close><span data-en="Close">閉じる</span></button>`,
    `    <span class="member-role"${en(mb.role_ja, mb.role_en)}>${esc(mb.role_ja)}</span>`,
    `    <h3 class="faculty-name" id="profile-${mb.id}-name">${esc(mb.name)}${mb.name_en ? `<span class="faculty-name__en">${esc(mb.name_en)}</span>` : ""}</h3>`,
  ];
  if (mb.items.length) {
    lines.push(`    <dl class="faculty-data">`);
    mb.items.forEach((it) => {
      const value = it.link
        ? isExternal(it.link)
          ? `<a class="ext-link" href="${esc(it.link)}" target="_blank" rel="noopener"${en(it.value_ja, it.value_en)}>${esc(it.value_ja)}</a>`
          : `<a href="${esc(it.link)}"${en(it.value_ja, it.value_en)}>${esc(it.value_ja)}</a>`
        : null;
      lines.push(
        `      <div>`,
        `        <dt${en(it.label_ja, it.label_en)}>${esc(it.label_ja)}</dt>`,
        value ? `        <dd>${value}</dd>` : `        <dd${en(it.value_ja, it.value_en)}>${esc(it.value_ja)}</dd>`,
        `      </div>`
      );
    });
    lines.push(`    </dl>`);
  }
  if (mb.links.length) {
    lines.push(`    <ul class="faculty-links">`);
    mb.links.forEach((l) => {
      const ext = isExternal(l.url);
      lines.push(
        `      <li><a class="btn btn--outline${ext ? " btn--ext" : ""}" href="${esc(l.url)}"${ext ? ' target="_blank" rel="noopener"' : ""}>` +
          `<span${en(l.label_ja, l.label_en)}>${esc(l.label_ja)}</span>` +
          (ext ? `<span class="visually-hidden" data-en="(opens in a new tab)">（新しいタブで開きます）</span>` : "") +
          `</a></li>`
      );
    });
    lines.push(`    </ul>`);
  }
  lines.push(`  </div>`, `</dialog>`);
  return lines.join("\n");
};

// ===== 教員・スタッフ =====
const faculty = byGroup.faculty;
let facultyHtml = faculty.length ? grid(faculty) : "";
const facultyDialogs = faculty.filter(hasProfile).map(dialog);
if (facultyDialogs.length) facultyHtml += `\n\n<!-- プロフィール（名前を押すと開く） -->\n${facultyDialogs.join("\n")}`;

// ===== 学生 =====
const studentGroups = Object.keys(GROUPS).filter((g) => g !== "faculty" && byGroup[g].length);
const parts = [];
const rowGroups = studentGroups.filter((g) => GROUPS[g].row);
if (rowGroups.length) {
  parts.push(
    [
      `<!-- 博士課程と研究生は横に並べる -->`,
      `<div class="member-row">`,
      indent(
        rowGroups
          .map((g) => [`<div class="member-group">`, `  ${groupTitle(g, byGroup[g].length)}`, indent(grid(byGroup[g]), 2), `</div>`].join("\n"))
          .join("\n"),
        2
      ),
      `</div>`,
    ].join("\n")
  );
}
studentGroups
  .filter((g) => !GROUPS[g].row)
  .forEach((g) => parts.push([groupTitle(g, byGroup[g].length), grid(byGroup[g])].join("\n")));
const studentDialogs = studentGroups.flatMap((g) => byGroup[g].filter(hasProfile)).map(dialog);
if (studentDialogs.length) parts.push(`<!-- プロフィール（名前を押すと開く） -->\n${studentDialogs.join("\n")}`);
const studentsHtml = parts.join("\n\n");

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
