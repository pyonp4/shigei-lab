// メンバー（members.html）のデータの確かめ方と，自動で作る部分の HTML
// サイトを作り直すとき（scripts/build-members.mjs）と，編集画面（docs/admin/）の両方で使う

// グループ（この順に並ぶ）。faculty は「教員・スタッフ」、それ以外は「学生」の欄に入る
// 博士課程と研究生は横に並べる（row: true）
export const GROUPS = {
  faculty: { ja: "教員・スタッフ", en: "Faculty & Staff" },
  doctor: { ja: "博士課程", en: "Doctoral Students", row: true },
  research: { ja: "研究生", en: "Research Students", row: true },
  m2: { ja: "修士2年（M2）", en: "Master’s 2nd Year (M2)" },
  m1: { ja: "修士1年（M1）", en: "Master’s 1st Year (M1)" },
  b4: { ja: "学部4年（B4）", en: "Undergraduate 4th Year (B4)" },
};

// 役職・学年（Pages CMS で選ぶ）→ どのグループに並ぶか，英語の表示
export const ROLES = {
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

export const str = (v) => (v === undefined || v === null ? "" : String(v).trim());
export const toSitePunctuation = (text) => text.replace(/、/g, "，").replace(/。/g, "．");
export const esc = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// data-en="…" を付ける（英語が空か日本語と同じなら付けない）
const en = (ja, enText) => (enText && enText !== ja ? ` data-en="${esc(esc(enText))}"` : "");
export const isExternal = (url) => /^https?:\/\//i.test(url);
export const isSafeUrl = (url) => isExternal(url) || /^[\w-]+\.html(#[\w-]*)?$/.test(url);

// プロフィールの種類（Pages CMS・編集画面で選ぶ _block）
export const BLOCKS = {
  theme: { label: "研究テーマ" },
  hometown: { label: "出身地・出身校" },
  item: { label: "その他の項目" },
  button: { label: "リンクボタン" },
};

// メンバー1人のデータ（ファイルの中身）を確かめて，ページを作るための形にする．問題は errors に入れる
//   d：ファイルの --- の中身，file：ファイル名，where：エラーに出す場所
export function normalizeMember(d, file, where, errors) {
  const role = ROLES[str(d.role)];
  const member = {
    path: `content/members/${file}`,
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
  if (member.photo && member.photo.split("/").includes("..")) errors.push(`${where}: 写真（${member.photo}）が見つかりません`);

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
  return member;
}

// 並び順（content/members-order.yml の order）で並べる．名前（またはファイルの場所）で合わせ，ないものは最後に（ファイル名の順で）
export function sortMembers(members, order) {
  const rank = new Map();
  (Array.isArray(order) ? order : []).forEach((row) => {
    const key = str(row && typeof row === "object" ? row.member : row).replace(/^\/+/, "");
    if (key && !rank.has(key)) rank.set(key, rank.size);
  });
  const pos = (mb) => Math.min(rank.get(mb.name) ?? Infinity, rank.get(mb.path) ?? Infinity);
  return [...members].sort((a, b) => pos(a) - pos(b) || a.file.localeCompare(b.file));
}

export const indent = (html, n) =>
  html
    .split("\n")
    .map((line) => (line ? " ".repeat(n) + line : line))
    .join("\n");

export const hasProfile = (mb) => mb.items.length > 0 || mb.links.length > 0;

// 並べ終わったメンバーから，members.html の「教員・スタッフ」と「学生」の部分の HTML を作る
export function renderMembers(members) {
  const byGroup = {};
  Object.keys(GROUPS).forEach((g) => (byGroup[g] = []));
  members.forEach((mb) => byGroup[mb.group]?.push(mb));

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

  return { facultyHtml, studentsHtml, byGroup };
}
