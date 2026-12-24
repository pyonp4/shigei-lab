// ラボニュースの編集画面
//   #/news        … 一覧（新しい順．検索・カテゴリーで絞り込み）
//   #/news/<id>   … 1件の編集（content/news/<id>.md）．日付，カテゴリー，タイトル，詳細ページの本文（Markdown，その場で見え方を表示）
//   #/news/new    … ニュースを追加
import { parse, stringify } from "../../vendor/yaml.js";
import { readFile, listDir, commit, ConflictError } from "../github.js";
import { h } from "../ui.js";
import { confirmDialog } from "../dialog.js";
import { openEditor, textField, isBlank } from "../editor.js";
import { fileToJpeg, newImagePath } from "../images.js";
import { loadMarkdownLibs, renderNewsBody } from "../render/news-body.js";
import { markdownEditor } from "../md-editor.js";
import { CONFIG } from "../config.js";

const DIR = "content/news";
const IMAGE_DIR = "images/news";
const CATEGORIES = {
  news: "お知らせ",
  presentation: "発表",
  paper: "論文",
  award: "受賞",
  event: "イベント",
};
const toSitePunctuation = (t) => String(t).replace(/、/g, "，").replace(/。/g, "．");
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const showDate = (date, monthOnly) => (monthOnly ? date.slice(0, 7) : date).replace(/-/g, ".");

export function render(main, ctx) {
  const id = ctx.params[0];
  return id ? renderItem(main, ctx, id) : renderList(main, ctx);
}

// ===== 一覧 =====
async function renderList(main, ctx) {
  // 一覧はサイトが使っている docs/data/news.json から作る（1件ずつ読むより速い）
  // 保存した直後でまだ news.json に入っていないものは「サイトに反映中」として出す
  const [json, files] = await Promise.all([readFile("docs/data/news.json"), listDir(DIR)]);
  const items = JSON.parse(json.text).items || [];
  const known = new Set(items.map((it) => it.id));
  const waiting = files.filter((f) => f.name.endsWith(".md") && !known.has(f.name.replace(/\.md$/, ""))).map((f) => f.name.replace(/\.md$/, ""));
  const ids = new Set(files.map((f) => f.name.replace(/\.md$/, "")));

  let query = "";
  let category = "";
  const listEl = h("ol", { class: "news-rows" });
  const countEl = h("p", { class: "hint", role: "status" });
  const draw = () => {
    const q = query.trim().toLowerCase();
    const shown = items.filter(
      (it) => ids.has(it.id) && (!category || it.category === category) && (!q || `${it.title_ja} ${it.title_en} ${it.date}`.toLowerCase().includes(q))
    );
    countEl.textContent = `${shown.length}件`;
    listEl.replaceChildren(
      ...shown.map((it) =>
        h("li", { class: "news-row" }, [
          h("span", { class: "news-row__date" }, it.date.replace(/-/g, ".")),
          h("span", { class: `badge badge--${it.category}` }, CATEGORIES[it.category] || it.category),
          h("a", { class: "news-row__title", href: `#/news/${encodeURIComponent(it.id)}` }, it.title_ja),
          it.detail ? h("span", { class: "badge" }, "詳細ページあり") : null,
        ])
      )
    );
  };
  const catButtons = [["", "すべて"], ...Object.entries(CATEGORIES)].map(([v, label]) =>
    h(
      "button",
      {
        type: "button",
        class: "chip",
        "aria-pressed": v === category ? "true" : "false",
        onclick: (e) => {
          category = v;
          catButtons.forEach((b) => b.setAttribute("aria-pressed", "false"));
          e.currentTarget.setAttribute("aria-pressed", "true");
          draw();
        },
      },
      label
    )
  );
  draw();
  main.replaceChildren(
    h("p", { class: "crumbs" }, [h("a", { href: "#/" }, "ダッシュボード"), " ＞ ラボニュース"]),
    h("h1", {}, "ラボニュース"),
    h("p", { class: "lead" }, "タイトルを押すと，そのニュースの編集ページが開きます．"),
    h("p", {}, h("a", { class: "btn btn--primary", href: "#/news/new" }, "＋ ニュースを追加")),
    waiting.length
      ? h("div", { class: "notice" }, [
          h("p", {}, "保存したばかりで，サイトにまだ反映されていないニュースがあります（1〜2分で反映されます）："),
          h("ul", {}, waiting.map((id) => h("li", {}, h("a", { href: `#/news/${encodeURIComponent(id)}` }, id)))),
        ])
      : "",
    h("section", { class: "panel" }, [
      h("div", { class: "field" }, [
        h("label", { for: "news-q" }, "さがす"),
        h("input", { id: "news-q", type: "search", placeholder: "タイトルや日付（例：2026.11）", oninput: (e) => ((query = e.target.value.replace(/\./g, "-")), draw()) }),
      ]),
      h("div", { class: "chips", role: "group", "aria-label": "カテゴリー" }, catButtons),
      countEl,
      listEl,
    ])
  );
  window.adminIsDirty = null;
}

// ===== 1件の編集 =====
function newId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

async function renderItem(main, ctx, param) {
  const isNew = param === "new";
  const id = isNew ? newId() : param;
  const path = `${DIR}/${id}.md`;
  await loadMarkdownLibs();
  const pending = new Map(); // 本文に入れた新しい写真 path → { base64, dataUrl }
  let originalTitle = "";
  let lang = "ja";
  let ed;

  ed = await openEditor(main, ctx, {
    file: path,
    title: isNew ? "ニュースを追加" : "ニュースの編集",
    heading: () => (isNew ? "ニュースを追加" : "ニュースの編集"),
    crumbs: [["ラボニュース", "#/news"]],
    message: (m) => `ラボニュース「${(m.title_ja || "").trim().slice(0, 40)}」を${isNew ? "追加" : "更新"}する`,
    newText: isNew ? `---\ndate: "${today()}"\ncategory: news\ntitle_ja: ""\ntitle_en: ""\n---\n` : undefined,
    lead: "書き終わったら，下の「保存する」を押してください．保存すると1〜2分でサイトに反映されます．",

    load(text) {
      const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      const d = (m ? parse(m[1]) : {}) ?? {};
      let date = d.date instanceof Date ? d.date.toISOString().slice(0, 10) : String(d.date ?? "");
      const parts = date.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
      if (parts) date = `${parts[1]}-${parts[2].padStart(2, "0")}-${parts[3].padStart(2, "0")}`;
      originalTitle = String(d.title_ja || "");
      const detail = d.detail && typeof d.detail === "object" ? d.detail : {};
      return {
        date,
        month_only: d.month_only === true,
        category: String(d.category || "news"),
        title_ja: String(d.title_ja || ""),
        title_en: String(d.title_en || ""),
        link: String(d.link || ""),
        body_ja: String(detail.body_ja || ""),
        body_en: String(detail.body_en || ""),
        hasDetail: !isBlank(detail.body_ja) || !isBlank(detail.body_en),
      };
    },

    serialize(n) {
      const d = { date: n.date };
      if (n.month_only) d.month_only = true;
      d.category = n.category;
      d.title_ja = n.title_ja.trim();
      d.title_en = n.title_en.trim();
      if (!isBlank(n.link)) d.link = n.link.trim();
      if (n.hasDetail && (!isBlank(n.body_ja) || !isBlank(n.body_en))) {
        d.detail = { body_ja: n.body_ja.trim() };
        if (!isBlank(n.body_en)) d.detail.body_en = n.body_en.trim();
      }
      return `---\n${stringify(d, { lineWidth: 0 })}---\n`;
    },

    validate(n) {
      const errors = [];
      if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(n.date)) errors.push("日付を選んでください");
      if (!CATEGORIES[n.category]) errors.push("カテゴリーを選んでください");
      if (isBlank(n.title_ja)) errors.push("タイトル（日本語）を書いてください");
      if (isBlank(n.title_en)) errors.push("タイトル（英語）を書いてください（サイトの英語表示で使います）");
      if (n.hasDetail) {
        if (isBlank(n.body_ja) && !isBlank(n.body_en)) errors.push("詳細ページの本文（日本語）を書いてください");
        for (const l of ["ja", "en"]) if (!isBlank(n[`body_${l}`])) renderNewsBody(n[`body_${l}`], l, { errors, srcMap: srcMap() });
      }
      return errors;
    },

    preview: (n) => previewHtml(n),

    extraFiles(n) {
      const used = `${n.body_ja}\n${n.body_en}`;
      return [...pending].filter(([p]) => n.hasDetail && used.includes(p)).map(([p, img]) => ({ path: `docs/${p}`, base64: img.base64 }));
    },

    async afterSave(n) {
      originalTitle = n.title_ja;
      pending.clear();
      if (isNew) {
        window.adminIsDirty = null;
        location.hash = `#/news/${encodeURIComponent(id)}`;
      }
    },

    draw(n, editor) {
      return [
        h("section", { class: "panel" }, [
          h("h2", {}, "一覧に出るところ"),
          isNew ? null : h("p", { class: "hint" }, h("a", { href: n.hasDetail ? siteNewsUrl(id) : `${CONFIG.siteUrl}news.html`, target: "_blank", rel: "noopener" }, "今のサイトで見る（新しいタブ）")),
          h("div", { class: "cols" }, [drawDate(n, editor), drawCategory(n, editor)]),
          textField(n, "title_ja", "タイトル（日本語）", { required: true, textarea: true, rows: 2, onInput: editor.refresh }),
          textField(n, "title_en", "タイトル（英語）", { required: true, textarea: true, rows: 2, onInput: editor.refresh, hint: "サイトを英語に切り替えたときに出ます" }),
        ]),
        h("section", { class: "panel" }, [
          h("h2", {}, "詳細ページ（任意）"),
          h("label", { class: "check" }, [
            h("input", {
              type: "checkbox",
              checked: n.hasDetail,
              onchange: (e) => {
                n.hasDetail = e.target.checked;
                editor.changed();
              },
            }),
            "詳細ページを作る（一覧のタイトルを押すと開くページ．表や写真も入れられます）",
          ]),
          n.hasDetail ? drawBody(n, editor) : null,
        ]),
        isNew
          ? null
          : h("section", { class: "panel panel--danger" }, [
              h("h2", {}, "このニュースを削除"),
              h("p", { class: "hint" }, "サイトの一覧から消えます（写真のファイルは残ります）．"),
              h("button", { type: "button", class: "btn btn--danger", onclick: () => remove() }, "このニュースを削除"),
            ]),
      ];
    },
  });

  function srcMap() {
    return new Map([...pending].map(([p, img]) => [p, img.dataUrl]));
  }

  async function previewHtml(n) {
    const date = showDate(n.date, n.month_only);
    const title = toSitePunctuation(n.title_ja.replace(/\s*\n\s*/g, ""));
    const body = n.hasDetail && !isBlank(n.body_ja) ? renderNewsBody(n.body_ja, "ja", { srcMap: srcMap() }) : "<p>（詳細ページはありません．一覧のタイトルだけが出ます）</p>";
    return `<div class="container article"><div class="news-meta"><time class="news-date">${esc(date)}</time><span class="news-cat">${esc(CATEGORIES[n.category] || "")}</span></div><h1>${esc(title)}</h1><div>${body}</div></div>`;
  }

  async function remove() {
    if (!(await confirmDialog(`「${originalTitle}」を削除しますか？ すぐにサイトから消えます（1〜2分後）．`, "削除する", { danger: true }))) return;
    try {
      await commit(`update:ラボニュース（${id}）を削除する（編集画面から．${ctx.user.login}）`, { remove: [path], expect: { [path]: ed.sha } });
      ctx.toast("削除しました．1〜2分でサイトに反映されます．");
      window.adminIsDirty = null;
      location.hash = "#/news";
    } catch (e) {
      if (e instanceof ConflictError) ctx.toast("ほかの人が先に保存しています．再読み込みしてやり直してください．", { error: true });
      else ctx.toast(`削除できませんでした：${e.message}`, { error: true });
    }
  }

  // ----- 本文（Markdown の欄と，その場の見え方．書式のボタンなどは md-editor.js） -----
  function drawBody(n, editor) {
    const key = `body_${lang}`;
    const tabs = [
      ["ja", "日本語"],
      ["en", "英語"],
    ].map(([l, label]) =>
      h(
        "button",
        {
          type: "button",
          class: "chip",
          "aria-pressed": l === lang ? "true" : "false",
          onclick: () => {
            lang = l;
            editor.changed();
          },
        },
        `${label}${isBlank(n[`body_${l}`]) ? "（空）" : ""}`
      )
    );

    return h("div", { class: "md" }, [
      h("div", { class: "chips", role: "group", "aria-label": "本文の言葉" }, tabs),
      h("p", { class: "hint", id: "news-body-hint" }, [
        lang === "ja" ? "日本語の本文です．" : "英語の本文です．空なら英語表示でも日本語の本文が出ます．",
        "左に書くと，右にサイトでの見え方が出ます．上のボタンで書式を付けられます（ポインターを合わせると名前が出ます）．箇条書きや番号は Enter で続き，何も書かずに Enter で終わります．表の中は Tab で次のます目に移ります．",
      ]),
      ...markdownEditor({
        id: "news-body",
        label: `詳細ページの本文（${lang === "ja" ? "日本語" : "英語"}）`,
        value: n[key],
        lang,
        hintId: "news-body-hint",
        toast: ctx.toast,
        onInput: (v) => {
          n[key] = v;
          editor.refresh();
        },
        render: (text) => {
          const warnings = [];
          const errors = [];
          const html = renderNewsBody(text, lang, { warnings, errors, srcMap: srcMap() });
          return { html, errors, warnings };
        },
        addImage: async (f) => {
          const jpg = await fileToJpeg(f);
          const p = newImagePath(IMAGE_DIR, f.name);
          pending.set(p, jpg);
          const alt = lang === "ja" ? "写真の説明（何が写っているか）" : "Photo description";
          return { markdown: `![${alt}](${p})`, select: alt };
        },
      }),
    ]);
  }

  // ----- 日付とカテゴリー -----
  function drawDate(n, editor) {
    return h("div", { class: "field" }, [
      h("label", { for: "news-date" }, ["日付", h("span", { class: "req" }, "必須")]),
      h("input", {
        id: "news-date",
        type: "date",
        value: n.date,
        onchange: (e) => {
          n.date = e.target.value;
          editor.refresh();
        },
      }),
      h("label", { class: "check" }, [
        h("input", {
          type: "checkbox",
          checked: n.month_only,
          onchange: (e) => {
            n.month_only = e.target.checked;
            editor.refresh();
          },
        }),
        "日はわからない（サイトには 2026.09 のように年月だけ出す）",
      ]),
    ]);
  }

  function drawCategory(n, editor) {
    return h("fieldset", { class: "field" }, [
      h("legend", {}, ["カテゴリー", h("span", { class: "req" }, "必須")]),
      h(
        "div",
        { class: "chips" },
        Object.entries(CATEGORIES).map(([v, label]) =>
          h("label", { class: "chip" }, [
            h("input", {
              type: "radio",
              name: "category",
              value: v,
              checked: n.category === v,
              onchange: () => {
                n.category = v;
                editor.refresh();
              },
            }),
            label,
          ])
        )
      ),
    ]);
  }
}

const siteNewsUrl = (id) => `${CONFIG.siteUrl}news-detail.html?id=${encodeURIComponent(id)}`;
