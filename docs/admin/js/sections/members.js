// メンバーの編集画面
//   #/members         … 一覧．グループ（役職・学年）ごとに並び，ドラッグで並び替える（content/members-order.yml を保存する）
//   #/members/<file>  … 1人の編集（content/members/<file>）．写真，名前，役職・学年，プロフィール
//   #/members/new     … メンバーを追加
import { parse, stringify } from "../../vendor/yaml.js";
import { readFile, listDir, commit, ConflictError } from "../github.js";
import { h } from "../ui.js";
import { icon } from "../icons.js";
import { openDialog, confirmDialog } from "../dialog.js";
import { sortable } from "../sortable.js";
import { openEditor, textField, isBlank } from "../editor.js";
import { thumb, fileToJpeg, cropImage, newImagePath } from "../images.js";
import { GROUPS, ROLES, BLOCKS, normalizeMember, sortMembers, renderMembers } from "../render/members.js";

const DIR = "content/members";
const ORDER = "content/members-order.yml";
const IMAGE_DIR = "images/members";
const ORDER_HEADER =
  "# メンバーの並び順（編集画面の「メンバー」で並び替える．同じ役職・学年のグループの中は，この順番でサイトに並ぶ．メンバーの名前で書く．ここにない人は，そのグループの最後に並ぶ）\n";

// 研究テーマで選べる研究ページ（[ファイル名, 日本語のタイトル]）
// サイトを作り直すときに content/research/ から作る docs/data/research.json を読む．読めないときは空（リンクしないだけ）
let researchPages = [];
async function loadResearchPages() {
  try {
    const items = JSON.parse((await readFile("docs/data/research.json")).text).items;
    researchPages = Array.isArray(items) ? items.filter((r) => r && r.page).map((r) => [String(r.page), String(r.title_ja || "")]) : [];
  } catch {
    researchPages = [];
  }
}

export function render(main, ctx) {
  const file = ctx.params[0];
  return file ? renderMember(main, ctx, file) : renderList(main, ctx);
}

// ===== 読み込み =====
const frontMatter = (text) => {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return m ? parse(m[1]) ?? {} : {};
};

async function loadAll() {
  const files = (await listDir(DIR)).filter((f) => f.name.endsWith(".md"));
  const [orderFile, ...texts] = await Promise.all([readFile(ORDER).catch(() => ({ text: "", sha: null })), ...files.map((f) => readFile(f.path))]);
  const members = files.map((f, i) => {
    const data = frontMatter(texts[i].text);
    return { ...normalizeMember(data, f.name, f.name, []), data, path: f.path, sha: texts[i].sha };
  });
  const order = (parse(orderFile.text || "") ?? {}).order || [];
  return { members: sortMembers(members, order), order, orderSha: orderFile.sha, orderText: orderFile.text };
}

// 並び順のファイルの中身（グループの順に，全員の名前を並べる）
const orderText = (members) =>
  ORDER_HEADER +
  stringify(
    { order: Object.keys(GROUPS).flatMap((g) => members.filter((m) => m.group === g)).concat(members.filter((m) => !GROUPS[m.group])).map((m) => ({ member: m.name })) },
    { lineWidth: 0 }
  );

const initial = (name) => Array.from(name || "？")[0];
const avatar = (m, preview) =>
  m.photo || preview ? h("span", { class: "avatar" }, thumb(m.photo, preview)) : h("span", { class: "avatar avatar--initial", "aria-hidden": "true" }, initial(m.name));

// ===== 一覧（並び替え） =====
async function renderList(main, ctx) {
  const all = await loadAll();
  return openEditor(main, ctx, {
    file: ORDER,
    title: "メンバー",
    message: "メンバーの並び順を変える",
    lead: "名前を押すと，その人の編集ページが開きます．左の点々（⠿）をつかんで動かすと，同じグループの中での並び順が変わります（並び順を変えたら「保存する」を押してください）．",
    load: () => all.members,
    serialize: (members) => orderText(members),
    validate: () => [],
    preview: (members) => previewPage(members),
    draw(members, ed) {
      const groups = Object.entries(GROUPS).map(([g, label]) => {
        const list = members.filter((m) => m.group === g);
        const ul = h(
          "ol",
          { class: "rows" },
          list.map((m, i) =>
            h("li", { class: "row row--member" }, [
              h("span", { class: "drag-handle", title: "つかんで動かす", "aria-hidden": "true" }, "⠿"),
              avatar(m),
              h("a", { class: "row__link", href: `#/members/${encodeURIComponent(m.file)}` }, [
                h("strong", {}, m.name),
                h("span", { class: "badge" }, m.role_ja),
                h("span", { class: "row__sub" }, summary(m)),
              ]),
              h("div", { class: "row__tools" }, [
                h("a", { class: "btn btn--small", href: `#/members/${encodeURIComponent(m.file)}` }, "編集"),
                h(
                  "button",
                  { type: "button", class: "btn btn--small btn--icon btn--danger", title: "削除", "aria-label": `${m.name} さんを削除`, onclick: () => removeFromList(m, ed) },
                  icon("trash", { size: 18 })
                ),
              ]),
            ])
          )
        );
        sortable(ul, list, () => {
          replaceGroup(members, g, list);
          ed.changed();
        });
        return h("section", { class: "panel", "aria-labelledby": `g-${g}` }, [
          h("div", { class: "panel__head" }, [h("h2", { id: `g-${g}` }, [label.ja, h("span", { class: "badge" }, `${list.length}名`)])]),
          list.length ? ul : h("p", { class: "hint" }, "いません（サイトではこの見出しは出ません）"),
        ]);
      });
      return [
        h("p", {}, h("a", { class: "btn btn--primary", href: "#/members/new" }, "＋ メンバーを追加")),
        h("p", { class: "hint" }, "学年が上がったら，その人の編集ページで「役職・学年」を選び直してください．卒業した人は，右のゴミ箱のボタンで消します．"),
        ...groups,
      ];
    },
  });

  // 一覧のゴミ箱のボタン：確かめてから，その人のファイルを消し，並び順からも外す
  async function removeFromList(m, ed) {
    if (ed.isDirty()) {
      await openDialog({ title: "先に並び順を保存してください", body: h("p", {}, "並び順の変更がまだ保存されていません．下の「保存する」を押してから削除してください．") });
      return;
    }
    if (!(await confirmDialog(`「${m.name}」さんを削除しますか？ サイトのメンバーのページから消えます（1〜2分後）．写真のファイルは残ります．`, "削除する", { danger: true }))) return;
    try {
      const ord = await readFile(ORDER).catch(() => ({ text: "", sha: null }));
      const next = updatedOrder(ord.text, m.name, "", false);
      await commit(`update:メンバー（${m.name}）を削除する（編集画面から．${ctx.user.login}）`, {
        files: next !== ord.text ? [{ path: ORDER, text: next }] : [],
        remove: [m.path],
        expect: { [m.path]: m.sha, ...(ord.sha ? { [ORDER]: ord.sha } : {}) },
      });
      ctx.toast(`${m.name} さんを削除しました．1〜2分でサイトに反映されます．`);
      window.adminIsDirty = null;
      await renderList(main, ctx);
    } catch (e) {
      if (e instanceof ConflictError) ctx.toast("ほかの人が先に保存しています．再読み込みしてやり直してください．", { error: true });
      else ctx.toast(`削除できませんでした：${e.message}`, { error: true });
    }
  }
}

// グループの中の並びを，全体の並びに戻す
function replaceGroup(members, g, list) {
  const others = members.filter((m) => m.group !== g);
  members.length = 0;
  members.push(...others, ...list);
  members.sort((a, b) => Object.keys(GROUPS).indexOf(a.group) - Object.keys(GROUPS).indexOf(b.group));
}

const summary = (m) => {
  const theme = m.items.find((it) => it.label_ja === "研究テーマ");
  if (theme) return theme.value_ja;
  if (m.items.length || m.links.length) return `プロフィール ${m.items.length + m.links.length}項目`;
  return "プロフィールなし（名前は押せない）";
};

function previewPage(members) {
  const { facultyHtml, studentsHtml } = renderMembers(members);
  // 窓（プロフィール）は押さないと開かないので，見え方の確認では開いた状態で下に並べる
  const open = (html) => html.replace(/<dialog class="profile-dialog"/g, '<dialog open class="profile-dialog" style="position:static;display:block;margin:24px auto;max-width:640px"');
  return `<div class="container"><h2 class="section-title">教員・スタッフ</h2>${open(facultyHtml)}<h2 class="section-title">学生</h2>${open(studentsHtml)}</div>`;
}

// ===== 1人の編集 =====
async function renderMember(main, ctx, param) {
  const isNew = param === "new";
  const file = isNew ? newFileName() : param;
  const path = `${DIR}/${file}`;
  let order = { text: "", sha: null };
  try {
    order = await readFile(ORDER);
  } catch {
    /* 並び順のファイルがなくても編集はできる */
  }
  await loadResearchPages();
  let originalName = "";
  const pending = new Map(); // 新しい写真 path → { base64, dataUrl }
  let ed;

  ed = await openEditor(main, ctx, {
    file: path,
    title: isNew ? "メンバーを追加" : "メンバーの編集",
    heading: () => (isNew ? "メンバーを追加" : `${originalName || "（名前なし）"} さんの編集`),
    crumbs: [["メンバー", "#/members"]],
    message: (m) => `メンバー「${(m.name || "").trim()}」を${isNew ? "追加" : "更新"}する`,
    newText: isNew ? "---\nname: \"\"\nrole: \"\"\n---\n" : undefined,
    lead: "書き終わったら，下の「保存する」を押してください．保存すると1〜2分でサイトに反映されます．",

    load(text) {
      const d = frontMatter(text);
      originalName = isNew ? "" : String(d.name || "");
      return {
        name: String(d.name || ""),
        name_en: String(d.name_en || ""),
        role: String(d.role || ""),
        photo: String(d.photo || "").replace(/^\/+/, "").replace(/^docs\//, ""),
        profile: (Array.isArray(d.profile) ? d.profile : []).map((b) => ({ ...b })),
      };
    },

    serialize: (m) => memberText(m),

    validate(m) {
      const errors = [];
      normalizeMember(toData(m), file, "", errors);
      return errors.map((e) => e.replace(/^: /, ""));
    },

    preview(m) {
      const errors = [];
      const mb = normalizeMember(toData(m), file, "", errors);
      const shown = { ...mb, photo: pending.get(mb.photo)?.dataUrl || mb.photo };
      const { facultyHtml, studentsHtml } = renderMembers([shown]);
      const html = (facultyHtml || studentsHtml).replace(/<dialog class="profile-dialog"/g, '<dialog open class="profile-dialog" style="position:static;display:block;margin:24px auto;max-width:640px"');
      return `<div class="container"><p style="color:#5c5c5c">名刺（カード）と，名前を押したときに開くプロフィールです．</p>${html || "<p>名前と役職・学年を入れると表示されます．</p>"}</div>`;
    },

    // 名前を変えた・新しく追加したときは，並び順のファイルも直す．新しい写真も一緒に保存する
    extraFiles(m) {
      const files = [];
      const name = m.name.trim();
      if (order.sha !== null || order.text) {
        const next = updatedOrder(order.text, originalName, name, isNew);
        if (next !== order.text) files.push({ path: ORDER, text: next });
      }
      const photo = pending.get(m.photo);
      if (photo) files.push({ path: `docs/${m.photo}`, base64: photo.base64 });
      return files;
    },
    extraExpect: () => (order.sha ? { [ORDER]: order.sha } : {}),

    async afterSave(m) {
      originalName = m.name.trim();
      pending.clear();
      try {
        order = await readFile(ORDER);
      } catch {
        /* 何もしない */
      }
      if (isNew) {
        window.adminIsDirty = null;
        location.hash = `#/members/${encodeURIComponent(file)}`;
      }
    },

    draw(m, editor) {
      return [
        h("section", { class: "panel" }, [
          h("h2", {}, "写真"),
          drawPhoto(m, editor, pending, ctx),
          h("h2", {}, "名前と役職・学年"),
          h("div", { class: "cols" }, [
            textField(m, "name", "名前", { required: true, hint: "サイトに出る名前（例：重井 徳貴，LI SHIJIA）．写真がないときは1文字目が丸の中に出ます", onInput: editor.refresh }),
            textField(m, "name_en", "名前のローマ字（任意）", { hint: "プロフィールの名前の横に小さく出ます（例：SHIGEI Noritaka）", onInput: editor.refresh }),
          ]),
          drawRole(m, editor),
        ]),
        h("section", { class: "panel" }, [
          h("h2", {}, "プロフィール（任意）"),
          h("p", { class: "hint" }, "下のボタンで項目を追加すると，その種類の入力欄が出ます．1つでも書くと，サイトで名前を押したときにプロフィールが開きます．上から順に並びます（リンクボタンは一番下）．"),
          drawProfile(m, editor),
        ]),
        isNew
          ? null
          : h("section", { class: "panel panel--danger" }, [
              h("h2", {}, "このメンバーを削除"),
              h("p", { class: "hint" }, "卒業したときなどに使います．サイトのメンバーのページから消えます（写真のファイルは残ります）．"),
              h("button", { type: "button", class: "btn btn--danger", onclick: () => removeMember(m, ctx) }, "このメンバーを削除"),
            ]),
      ];
    },
  });

  async function removeMember(m) {
    if (!(await confirmDialog(`「${originalName}」さんを削除しますか？ すぐにサイトから消えます（1〜2分後）．`, "削除する", { danger: true }))) return;
    try {
      const next = updatedOrder(order.text, originalName, "", false);
      await commit(`update:メンバー（${originalName}）を削除する（編集画面から．${ctx.user.login}）`, {
        files: next !== order.text ? [{ path: ORDER, text: next }] : [],
        remove: [path],
        expect: { [path]: ed.sha, ...(order.sha ? { [ORDER]: order.sha } : {}) },
      });
      ctx.toast("削除しました．1〜2分でサイトに反映されます．");
      window.adminIsDirty = null;
      location.hash = "#/members";
    } catch (e) {
      if (e instanceof ConflictError) ctx.toast("ほかの人が先に保存しています．再読み込みしてやり直してください．", { error: true });
      else ctx.toast(`削除できませんでした：${e.message}`, { error: true });
    }
  }
}

function newFileName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `member-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.md`;
}

// 編集中のデータ → ファイルに書く形（空の欄は書かない）
function toData(m) {
  const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => !isBlank(v)).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]));
  const d = clean({ name: m.name, name_en: m.name_en, role: m.role, photo: m.photo });
  const profile = m.profile
    .map((b) => ({ _block: b._block, ...clean(Object.fromEntries(Object.entries(b).filter(([k]) => k !== "_block" && !k.startsWith("__")))) }))
    .filter((b) => Object.keys(b).length > 1); // 何も書いていない項目は保存しない
  if (profile.length) d.profile = profile;
  return d;
}
const memberText = (m) => `---\n${stringify(toData(m), { lineWidth: 0 })}---\n`;

// 並び順のファイルの名前を直す（名前を変えた：入れ替え，追加：最後に足す，削除：消す）
function updatedOrder(text, oldName, newName, isNew) {
  const data = parse(text || "") ?? {};
  let list = Array.isArray(data.order) ? data.order : [];
  const key = (row) => String(row && typeof row === "object" ? row.member : row ?? "").trim();
  if (isNew) {
    if (newName && !list.some((r) => key(r) === newName)) list = [...list, { member: newName }];
  } else if (!newName) {
    list = list.filter((r) => key(r) !== oldName);
  } else if (oldName && oldName !== newName) {
    list = list.map((r) => (key(r) === oldName ? { member: newName } : r));
  } else {
    return text;
  }
  const header = (text || "").match(/^(#[^\n]*\n)*/)[0] || ORDER_HEADER;
  return header + stringify({ ...data, order: list }, { lineWidth: 0 });
}

// ----- 写真 -----
function drawPhoto(m, editor, pending, ctx) {
  const input = h("input", {
    type: "file",
    accept: "image/jpeg,image/png,image/webp,image/gif",
    class: "visually-hidden",
    onchange: async (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        const jpg = await fileToJpeg(f);
        // 選んだらすぐ，正方形で切り抜く（カードでは正方形に出るため）
        const cropped = (await cropImage("", jpg.dataUrl, { ratio: 1 })) || jpg;
        const path = newImagePath(IMAGE_DIR, m.name_en || f.name);
        pending.set(path, cropped);
        m.photo = path;
        editor.changed();
      } catch (err) {
        ctx.toast(err.message, { error: true });
      }
    },
  });
  return h("div", { class: "photo-edit" }, [
    m.photo ? h("span", { class: "avatar avatar--large" }, thumb(m.photo, pending.get(m.photo)?.dataUrl)) : h("span", { class: "avatar avatar--large avatar--initial", "aria-hidden": "true" }, initial(m.name)),
    h("div", {}, [
      h("p", { class: "hint" }, m.photo ? "カードでは正方形に切り抜いて出ます．" : "写真がないときは，名前の1文字目が出ます．"),
      h("div", { class: "chips" }, [
        h("label", { class: "btn btn--small" }, [input, m.photo ? "写真を変える" : "写真を選ぶ"]),
        m.photo
          ? h("button", {
              type: "button",
              class: "btn btn--small",
              onclick: async () => {
                try {
                  const jpg = await cropImage(m.photo, pending.get(m.photo)?.dataUrl, { ratio: 1 });
                  if (!jpg) return;
                  const path = newImagePath(IMAGE_DIR, m.photo.split("/").pop(), "-crop");
                  pending.set(path, jpg);
                  m.photo = path;
                  editor.changed();
                } catch (err) {
                  ctx.toast(err.message, { error: true });
                }
              },
            }, "切り抜く")
          : null,
        m.photo
          ? h("button", {
              type: "button",
              class: "btn btn--small btn--danger",
              onclick: () => {
                m.photo = "";
                editor.changed();
              },
            }, "写真を外す")
          : null,
      ]),
    ]),
  ]);
}

// ----- 役職・学年 -----
function drawRole(m, editor) {
  const byGroup = Object.entries(GROUPS).map(([g, label]) => [label.ja, Object.keys(ROLES).filter((r) => ROLES[r].group === g)]);
  return h("fieldset", { class: "field" }, [
    h("legend", {}, ["役職・学年", h("span", { class: "req" }, "必須")]),
    h("p", { class: "hint" }, "選んだものが名前の下に出て，その見出しの下に並びます．英語の表示は自動で出ます．"),
    h(
      "div",
      { class: "role-groups" },
      byGroup.map(([label, roles]) =>
        h("div", { class: "role-group" }, [
          h("span", { class: "role-group__label" }, label),
          h(
            "div",
            { class: "chips" },
            roles.map((r) =>
              h("label", { class: "chip" }, [
                h("input", {
                  type: "radio",
                  name: "role",
                  value: r,
                  checked: m.role === r,
                  onchange: () => {
                    m.role = r;
                    editor.refresh();
                  },
                }),
                r,
              ])
            )
          ),
        ])
      )
    ),
  ]);
}

// ----- プロフィール -----
function drawProfile(m, editor) {
  const list = h(
    "ol",
    { class: "blocks" },
    m.profile.map((b, i) =>
      h("li", { class: "block" }, [
        h("div", { class: "block__head" }, [
          h("span", { class: "drag-handle", title: "つかんで動かす", "aria-hidden": "true" }, "⠿"),
          h("strong", {}, BLOCKS[b._block]?.label || `（${b._block || "種類なし"}）`),
          h("div", { class: "row__tools" }, [
            h("button", {
              type: "button",
              class: "btn btn--small btn--danger",
              onclick: () => {
                m.profile.splice(i, 1);
                editor.changed();
              },
            }, "外す"),
          ]),
        ]),
        h("div", { class: "cols" }, blockFields(b, editor)),
      ])
    )
  );
  sortable(list, m.profile, editor.changed);
  const add = (type) => () => {
    m.profile.push({ _block: type });
    editor.changed();
  };
  return h("div", {}, [
    list,
    h("div", { class: "chips" }, [
      h("span", { class: "hint" }, "追加："),
      ...Object.entries(BLOCKS).map(([type, b]) => h("button", { type: "button", class: "btn btn--small", onclick: add(type) }, `＋ ${b.label}`)),
    ]),
  ]);
}

function blockFields(b, editor) {
  const t = (key, label, opts = {}) => textField(b, key, label, { onInput: editor.refresh, ...opts });
  switch (b._block) {
    case "theme":
      return [
        t("theme_ja", "研究テーマ", { required: true }),
        t("theme_en", "研究テーマ（英語）", { hint: "空なら日本語が出ます" }),
        h("div", { class: "field" }, [
          h("label", { for: `page-${(b.__id ||= Math.random().toString(36).slice(2))}` }, "研究ページ（任意）"),
          h("p", { class: "hint" }, "選ぶと，研究テーマがそのページへのリンクになります"),
          h(
            "select",
            {
              id: `page-${b.__id}`,
              onchange: (e) => {
                b.page = e.target.value;
                editor.refresh();
              },
            },
            [
              h("option", { value: "" }, "リンクしない"),
              ...researchPages.map(([v, l]) => h("option", { value: v, selected: b.page === v }, `${v}（${l}）`)),
              // 一覧にないページが選ばれていたら，消えないようにそのまま出す
              b.page && !researchPages.some(([v]) => v === b.page) ? h("option", { value: b.page, selected: true }, b.page) : null,
            ]
          ),
        ]),
      ];
    case "hometown":
      return [
        t("hometown_ja", "出身地・出身校", { required: true, hint: "本人の了承を得てから書きます（例：鹿児島県 鹿屋中央高校）" }),
        t("hometown_en", "出身地・出身校（英語）", { hint: "空なら日本語が出ます" }),
      ];
    case "item":
      return [
        t("label_ja", "項目名", { required: true, hint: "例：所属，学位，研究分野" }),
        t("value_ja", "内容", { required: true }),
        t("label_en", "項目名（英語）", { hint: "空なら日本語が出ます" }),
        t("value_en", "内容（英語）", { hint: "空なら日本語が出ます" }),
        t("link", "リンク先（任意）", { hint: "内容をリンクにするとき（research1.html のようなファイル名，または https:// から始まる URL）" }),
      ];
    case "button":
      return [
        t("label_ja", "ボタンの文字", { required: true, hint: "例：researchmap" }),
        t("label_en", "ボタンの文字（英語）"),
        t("url", "リンク先", { required: true, hint: "https:// から始まる URL" }),
      ];
    default:
      return [h("p", { class: "hint" }, "この種類はこの画面では編集できません")];
  }
}

