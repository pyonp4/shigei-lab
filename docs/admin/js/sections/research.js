// 研究紹介の編集画面
//   #/research         … 一覧．左の⠿で並び順（研究紹介ページのカードと「他の研究」の順）を変え，「サイトに出す」で表示・非表示を切り替える
//   #/research/<file>  … 1件の編集（content/research/<file>）．タイトル・カード・冒頭の要約・本文（Markdown，その場で見え方を表示）
//   #/research/new     … 研究を追加（content/research/research<番号>.md を作る．ページは research<番号>.html）
// 保存すると GitHub Actions（scripts/build-research.mjs）が，研究ページ・研究紹介ページ・「他の研究」を1〜2分で作り直す
// 確かめ方は scripts/build-research.mjs と同じもの（render/research.js・render/research-body.js）を使う
import { parse, parseDocument, stringify } from "../../vendor/yaml.js";
import { readFile, listDir, commit, ConflictError } from "../github.js";
import { openDialog } from "../dialog.js";
import { h } from "../ui.js";
import { openEditor, textField, isBlank } from "../editor.js";
import { sortable } from "../sortable.js";
import { thumb, fileToJpeg, cropImage, newImagePath } from "../images.js";
import { markdownEditor } from "../md-editor.js";
import { parseCategories, toSitePunctuation, normalizeResearch, renderArticle, esc } from "../render/research.js";
import { loadMarkdownLibs, renderResearchBody } from "../render/research-body.js";
import { CONFIG } from "../config.js";

const DIR = "content/research";
const CATEGORY_FILE = `${DIR}/categories.json`;

// エラーの文に出る項目名 → 画面での名前
const LABELS = {
  page: "ページのファイル名",
  order: "並び順",
  hidden: "サイトに出す",
  category: "分野",
  tag_ja: "タグ（日本語）",
  tag_en: "タグ（英語）",
  title_ja: "研究のタイトル（日本語）",
  title_en: "研究のタイトル（英語）",
  subtitle_en: "英語の正式なタイトル",
  researcher_ja: "担当（日本語）",
  researcher_en: "担当（英語）",
  short_ja: "短い名前（日本語）",
  short_en: "短い名前（英語）",
  description: "検索結果に出る説明",
  lead_ja: "冒頭の要約（日本語）",
  lead_en: "冒頭の要約（英語）",
  keywords_ja: "キーワード（日本語）",
  keywords_en: "キーワード（英語）",
  body_ja: "本文（日本語）",
  body_en: "本文（英語）",
  "card.image": "カードの画像",
  "card.title_ja": "カードのタイトル（日本語）",
  "card.title_en": "カードのタイトル（英語）",
  "card.summary_ja": "カードの紹介文（日本語）",
  "card.summary_en": "カードの紹介文（英語）",
};
const friendly = (message) =>
  message
    .replace(/^: /, "")
    .replace(/^([\w.]+) (は|が|に)/, (all, key, p) => (LABELS[key] ? `「${LABELS[key]}」${p}` : all))
    .replace("「カードの画像」は空でない文字列にしてください", "「カードの画像」を選んでください")
    .replace("は空でない文字列にしてください", "を書いてください");

export async function render(main, ctx) {
  const file = ctx.params[0];
  const { text, sha } = await readFile(CATEGORY_FILE);
  const categories = parseCategories(text);
  return file ? renderItem(main, ctx, file, categories, sha) : renderList(main, ctx, categories);
}

// ===== 読み込み =====
const splitFile = (text) => {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?([\s\S]*)$/);
  return m ? { fm: m[1], rest: m[2] } : { fm: "", rest: text };
};
const fileNumber = (name) => Number((String(name).match(/^research(\d+)\.(md|html)$/) || [])[1] || 0);

async function loadAll(categories) {
  const files = (await listDir(DIR)).filter((f) => f.name.endsWith(".md"));
  const texts = await Promise.all(files.map((f) => readFile(f.path)));
  return files
    .map((f, i) => {
      const { fm } = splitFile(texts[i].text);
      let data = {};
      try {
        data = parse(fm) ?? {};
      } catch {
        /* 読めないファイルは中身なしとして出す（サイトを作るときにエラーになる） */
      }
      const errors = [];
      const r = normalizeResearch(data, f.name, "", errors, categories);
      return { ...r, data, text: texts[i].text, sha: texts[i].sha, filePath: f.path, errors };
    })
    .sort((a, b) => (a.order || 0) - (b.order || 0) || a.file.localeCompare(b.file));
}

// ===== 一覧（並び替え・表示の切り替え） =====
async function renderList(main, ctx, categories) {
  const items = await loadAll(categories);
  // 保存したときの状態（並び順と表示）
  const state = () => items.map((r) => `${r.file}:${r.hidden === true}`).join("|");
  let saved = state();
  const isDirty = () => state() !== saved;
  window.onbeforeunload = () => (isDirty() ? true : undefined);
  window.adminIsDirty = isDirty;

  const savebar = h("div", { class: "savebar" });
  const drawBar = () => {
    const dirty = isDirty();
    savebar.classList.toggle("is-dirty", dirty);
    savebar.replaceChildren(
      h("span", { class: "savebar__state", role: "status" }, dirty ? "保存していない変更があります" : "変更はありません"),
      h("button", { type: "button", class: "btn btn--primary", disabled: !dirty, onclick: save }, "保存する")
    );
  };

  const list = h("ol", { class: "rows" });
  const drawRows = () => {
    list.replaceChildren(
      ...items.map((r) =>
        h("li", { class: "row row--member row--research" }, [
          h("span", { class: "drag-handle", title: "つかんで動かす", "aria-hidden": "true" }, "⠿"),
          h("span", { class: "research-thumb" }, r.card.image ? thumb(r.card.image) : ""),
          h("a", { class: "row__link", href: `#/research/${encodeURIComponent(r.file)}` }, [
            h("strong", {}, r.title_ja || "（タイトルなし）"),
            h("span", { class: "badge" }, categories[r.category]?.ja || "分野なし"),
            r.hidden === true ? h("span", { class: "badge badge--muted" }, "非表示") : null,
            r.errors.length ? h("span", { class: "badge badge--warn" }, "要確認") : null,
            h("span", { class: "row__sub" }, `${r.tag_ja}　${r.page}`),
          ]),
          h("div", { class: "row__tools" }, [
            h("label", { class: "check" }, [
              h("input", {
                type: "checkbox",
                checked: r.hidden !== true,
                "aria-label": `「${r.title_ja}」をサイトに出す`,
                onchange: (e) => {
                  r.hidden = !e.target.checked;
                  drawRows();
                  drawBar();
                },
              }),
              "サイトに出す",
            ]),
            h("a", { class: "btn btn--small", href: `#/research/${encodeURIComponent(r.file)}` }, "編集"),
          ]),
        ])
      )
    );
  };
  drawRows();
  sortable(list, items, () => {
    drawRows();
    drawBar();
  });
  drawBar();

  // 並び順（1から順に）と表示を，変わったファイルだけ書き直して，まとめて保存する
  async function save() {
    const btn = savebar.querySelector(".btn--primary");
    btn.disabled = true;
    btn.textContent = "保存しています…";
    const files = [];
    const expect = {};
    items.forEach((r, i) => {
      const order = i + 1;
      const hidden = r.hidden === true;
      if (r.data.order === order && r.data.hidden === hidden) return;
      const { fm, rest } = splitFile(r.text.replace(/\r\n/g, "\n"));
      const doc = parseDocument(fm);
      doc.set("order", order);
      doc.set("hidden", hidden);
      files.push({ path: r.filePath, text: `---\n${doc.toString({ lineWidth: 0 })}---\n${rest}` });
      expect[r.filePath] = r.sha;
    });
    try {
      if (files.length) await commit(`update:研究の並び順と表示を変える（編集画面から．${ctx.user.login}）`, { files, expect });
      ctx.toast("保存しました．1〜2分でサイトに反映されます．");
      window.adminIsDirty = null;
      await renderList(main, ctx);
    } catch (e) {
      if (e instanceof ConflictError) ctx.toast("ほかの人が先に保存しています．再読み込みしてやり直してください．", { error: true });
      else ctx.toast(`保存できませんでした：${e.message}`, { error: true });
      btn.disabled = false;
      btn.textContent = "保存する";
    }
  }

  main.replaceChildren(
    h("p", { class: "crumbs" }, [h("a", { href: "#/" }, "ダッシュボード"), " ＞ 研究"]),
    h("h1", {}, "研究"),
    h(
      "p",
      { class: "lead" },
      "研究のタイトルを押すと，その研究の編集ページが開きます．左の点々（⠿）をつかんで動かすと，研究紹介ページのカードと，各研究ページの「他の研究」の並び順が変わります．「サイトに出す」を外すと，カードと「他の研究」から消えます（研究ページそのものは残ります）．変えたら「保存する」を押してください．"
    ),
    h("p", {}, h("a", { class: "btn btn--primary", href: "#/research/new" }, "＋ 研究を追加")),
    h("section", { class: "panel" }, [list]),
    savebar
  );
}

// ===== 1件の編集 =====
const FIELDS = ["tag_ja", "tag_en", "title_ja", "title_en", "subtitle_en", "researcher_ja", "researcher_en", "short_ja", "short_en", "description",
  "lead_ja", "lead_en", "keywords_ja", "keywords_en", "body_ja", "body_en"];
const CARD_FIELDS = ["image", "title_ja", "title_en", "summary_ja", "summary_en"];
// ファイルに書く順番（書いていない任意の項目は書かない）
const OPTIONAL = ["subtitle_en", "short_ja", "short_en", "description", "keywords_ja", "keywords_en", "body_en"];

async function renderItem(main, ctx, param, categories, categorySha) {
  const categoryText = () => JSON.stringify(categories, null, 2) + "\n";
  let savedCategories = categoryText();
  let submittedCategories;
  const categoriesChanged = () => categoryText() !== savedCategories;
  const isNew = param === "new";
  await loadMarkdownLibs();
  let all = [];
  if (isNew) all = await loadAll(categories);
  const num = isNew ? Math.max(0, ...all.map((r) => Math.max(fileNumber(r.file), fileNumber(r.page)))) + 1 : fileNumber(param);
  const file = isNew ? `research${num}.md` : param;
  const path = `${DIR}/${file}`;
  const imageDir = `images/research${num || file.replace(/\.md$/, "").replace(/[^\w-]/g, "")}`;
  const pending = new Map(); // 新しい画像 path → { base64, dataUrl }
  let lang = "ja";
  let extra = {}; // この画面で扱わない項目（そのまま残す）

  const toData = (m) => {
    const d = {
      page: m.page.trim(),
      order: m.order,
      hidden: m.hidden,
      category: m.category,
    };
    for (const k of ["tag_ja", "tag_en", "title_ja", "title_en", "researcher_ja", "researcher_en"]) d[k] = m[k].trim();
    d.card = Object.fromEntries(CARD_FIELDS.map((k) => [k, m.card[k].trim()]));
    for (const k of ["subtitle_en", "short_ja", "short_en", "description", "lead_ja", "lead_en", "keywords_ja", "keywords_en", "body_ja", "body_en"]) {
      if (OPTIONAL.includes(k) && isBlank(m[k])) continue;
      d[k] = m[k].trim();
    }
    return { ...d, ...extra };
  };
  const srcMap = () => new Map([...pending].map(([p, img]) => [p, img.dataUrl]));

  await openEditor(main, ctx, {
    file: path,
    title: isNew ? "研究を追加" : "研究の編集",
    crumbs: [["研究", "#/research"]],
    message: (m) => `研究「${m.title_ja.trim().slice(0, 40)}」を${isNew ? "追加" : "更新"}する`,
    newText: isNew
      ? `---\n${stringify({ page: `research${num}.html`, order: Math.max(0, ...all.map((r) => (Number.isSafeInteger(r.order) ? r.order : 0))) + 1, hidden: false, category: "vision" }, { lineWidth: 0 })}---\n`
      : undefined,
    lead: "書き終わったら，下の「保存する」を押してください．保存すると1〜2分で，研究ページ・研究紹介ページのカード・ほかの研究ページの「他の研究」に反映されます．",

    load(text) {
      let d = {};
      try {
        d = parse(splitFile(text).fm) ?? {};
      } catch {
        /* 読めないときは空から */
      }
      const known = new Set(["page", "order", "hidden", "category", "card", ...FIELDS]);
      extra = Object.fromEntries(Object.entries(d).filter(([k]) => !known.has(k)));
      const card = d.card && typeof d.card === "object" ? d.card : {};
      const m = {
        page: String(d.page ?? `research${num}.html`),
        order: d.order,
        hidden: d.hidden === true,
        category: String(d.category || "vision"),
        card: Object.fromEntries(CARD_FIELDS.map((k) => [k, String(card[k] ?? "")])),
      };
      for (const k of FIELDS) m[k] = String(d[k] ?? "");
      return m;
    },

    serialize: (m) => `---\n${stringify(toData(m), { lineWidth: 0 })}---\n`,

    validate(m) {
      const errors = [];
      normalizeResearch(toData(m), file, "", errors, categories);
      const out = errors.map(friendly);
      for (const l of ["ja", "en"]) if (!isBlank(m[`body_${l}`])) renderResearchBody(m[`body_${l}`], l, { errors: out, srcMap: srcMap() });
      return [...new Set(out)];
    },

    preview(m) {
      const errors = [];
      const r = normalizeResearch(toData(m), file, "", errors, categories);
      const ja = isBlank(m.body_ja) ? "" : renderResearchBody(m.body_ja, "ja", { srcMap: srcMap() });
      const hero = `<section class="hero page-hero" style="margin:-48px 0 48px"><div class="container"><span class="label">${esc(r.tag_ja)}</span><h1>${esc(r.title_ja)}</h1><p lang="en">${esc(r.subtitle_en || r.title_en)}</p><p>担当：${esc(r.researcher_ja)}</p></div></section>`;
      return `${hero}<div class="container"><div class="article">${renderArticle(r, ja, "")}</div></div>`;
    },

    extraDirty: categoriesChanged,
    extraExpect: () => categoriesChanged() ? { [CATEGORY_FILE]: categorySha } : {},
    extraFiles(m) {
      const used = `${m.card.image}\n${m.body_ja}\n${m.body_en}`;
      const files = [...pending].filter(([p]) => used.includes(p)).map(([p, img]) => ({ path: `docs/${p}`, base64: img.base64 }));
      submittedCategories = categoryText();
      if (categoriesChanged()) files.push({ path: CATEGORY_FILE, text: submittedCategories });
      return files;
    },

    async afterSave() {
      if (submittedCategories !== savedCategories) {
        const latest = await readFile(CATEGORY_FILE);
        // 保存直後に別の人が追加した分野を，次の保存で上書きしない．
        if (latest.text === submittedCategories) categorySha = latest.sha;
        savedCategories = submittedCategories;
      }
      pending.clear();
      if (isNew) {
        window.adminIsDirty = null;
        location.hash = `#/research/${encodeURIComponent(file)}`;
      }
    },

    draw(m, editor) {
      const t = (key, label, opts = {}) => textField(m, key, label, { onInput: editor.refresh, ...opts });
      const c = (key, label, opts = {}) => textField(m.card, key, label, { onInput: editor.refresh, ...opts });
      return [
        h("section", { class: "panel" }, [
          h("h2", {}, "研究の名前と分野"),
          h("p", { class: "hint" }, [
            `ページ：${m.page}（研究ページのファイル名．あとから変えられません）`,
            isNew ? "" : " ",
            isNew ? "" : h("a", { href: `${CONFIG.siteUrl}${m.page}`, target: "_blank", rel: "noopener" }, "今のサイトで見る（新しいタブ）"),
          ]),
          drawCategory(m, editor),
          h("label", { class: "check" }, [
            h("input", {
              type: "checkbox",
              checked: !m.hidden,
              onchange: (e) => {
                m.hidden = !e.target.checked;
                editor.refresh();
              },
            }),
            "サイトに出す（研究紹介ページのカードと，ほかの研究ページの「他の研究」に出す．外しても研究ページそのものは残る）",
          ]),
          h("div", { class: "cols" }, [
            t("title_ja", "研究のタイトル（日本語）", { required: true, hint: "研究ページの一番大きな見出しと，「他の研究」に出ます" }),
            t("title_en", "研究のタイトル（英語）", { required: true }),
            t("tag_ja", "タグ（日本語）", { required: true, hint: "タイトルの上の小さな文字（例：医療 × AI）" }),
            t("tag_en", "タグ（英語）", { required: true, hint: "例：Medicine × AI" }),
            t("researcher_ja", "担当（日本語）", { required: true, hint: "「担当：」の後に出ます（例：江藤 遥香）" }),
            t("researcher_en", "担当（英語）", { required: true, hint: "例：Eto Haruka" }),
          ]),
          t("subtitle_en", "英語の正式なタイトル（任意）", { hint: "見出しの下の英語の行と，英語表示のときのブラウザのタブに出ます．空なら「研究のタイトル（英語）」が出ます" }),
        ]),
        h("section", { class: "panel" }, [
          h("h2", {}, "研究紹介ページのカード"),
          drawCardImage(m, editor),
          h("div", { class: "cols" }, [
            c("title_ja", "カードのタイトル（日本語）", { required: true, hint: "例：AIによる手術手技スキルの推定" }),
            c("title_en", "カードのタイトル（英語）", { required: true }),
            c("summary_ja", "カードの紹介文（日本語）", { required: true, textarea: true, rows: 3, hint: "1〜2文で" }),
            c("summary_en", "カードの紹介文（英語）", { required: true, textarea: true, rows: 3 }),
          ]),
        ]),
        h("section", { class: "panel" }, [
          h("h2", {}, "研究ページの冒頭"),
          h("div", { class: "cols" }, [
            t("lead_ja", "冒頭の要約（日本語）", { required: true, textarea: true, rows: 3, hint: "本文の上の紺色の枠に出ます．1〜2文で" }),
            t("lead_en", "冒頭の要約（英語）", { required: true, textarea: true, rows: 3 }),
            t("keywords_ja", "キーワード（日本語・任意）", { hint: "「／」で区切って書きます（例：機械学習／YOLOv8／土砂災害警戒区域）" }),
            t("keywords_en", "キーワード（英語・任意）", { hint: "例：Machine Learning／YOLOv8" }),
            t("short_ja", "短い名前（日本語・任意）", { hint: "ページの上の「ホーム ／ 研究紹介 ／ …」に出ます．空ならカードのタイトル" }),
            t("short_en", "短い名前（英語・任意）"),
          ]),
          t("description", "検索結果に出る説明（任意）", { textarea: true, rows: 2, hint: "Google などの検索結果に出る説明です．空ならカードの紹介文（日本語）" }),
        ]),
        h("section", { class: "panel" }, [h("h2", {}, "本文"), drawBody(m, editor)]),
      ];
    },
  });

  // ----- 分野 -----
  async function addCategory(m, editor) {
    const draft = {};
    const error = h("p", { role: "alert" });
    const added = await openDialog({
      title: "分野を追加",
      body: [
        textField(draft, "ja", "分野名（日本語）", { required: true }),
        textField(draft, "en", "分野名（英語）", { hint: "空欄の場合は日本語の名前を使います．" }),
        h("p", { class: "hint" }, "研究を保存すると，ほかの研究でも選べるようになります．"),
        error,
      ],
      actions: [
        { label: "やめる", value: null },
        { label: "追加する", primary: true, value: () => {
          const ja = toSitePunctuation(draft.ja?.trim() || "");
          const en = draft.en?.trim() || ja;
          if (!ja) error.textContent = "分野名を書いてください．";
          else if (Object.values(categories).some((cat) => cat.ja === ja)) error.textContent = "同じ名前の分野があります．";
          else return { ja, en, tag: en };
        } },
      ],
    });
    if (!added) return;
    let n = 1;
    while (Object.hasOwn(categories, `area-${n}`)) n++;
    m.category = `area-${n}`;
    categories[m.category] = added;
    editor.changed();
  }

  function drawCategory(m, editor) {
    return h("fieldset", { class: "field" }, [
      h("legend", {}, ["分野", h("span", { class: "req" }, "必須")]),
      h("p", { class: "hint" }, "研究紹介ページのどの欄にカードが出るか"),
      h("div", { class: "chips" }, [
        ...Object.entries(categories).map(([v, cat]) =>
          h("label", { class: "chip" }, [
            h("input", {
              type: "radio",
              name: "category",
              value: v,
              checked: m.category === v,
              onchange: () => {
                m.category = v;
                editor.refresh();
              },
            }),
            cat.ja,
          ])
        ),
        h("button", { type: "button", class: "chip", onclick: () => addCategory(m, editor) }, "＋ 分野を追加"),
      ]),
    ]);
  }

  // ----- カードの画像（16:9 に切り抜いて出る） -----
  function drawCardImage(m, editor) {
    const choose = async (f) => {
      try {
        const jpg = await fileToJpeg(f);
        const cropped = (await cropImage("", jpg.dataUrl, { ratio: 16 / 9 })) || jpg;
        const p = newImagePath(imageDir, "card");
        pending.set(p, cropped);
        m.card.image = p;
        editor.changed();
      } catch (err) {
        ctx.toast(err.message, { error: true });
      }
    };
    const input = h("input", {
      type: "file",
      accept: "image/jpeg,image/png,image/webp,image/gif",
      class: "visually-hidden",
      onchange: (e) => {
        const f = e.target.files[0];
        e.target.value = "";
        if (f) choose(f);
      },
    });
    return h("fieldset", { class: "field" }, [
      h("legend", {}, ["カードの画像", h("span", { class: "req" }, "必須")]),
      h("p", { class: "hint" }, `カードでは横長（16:9）に切り抜いて出ます．画像は docs/${imageDir}/ に保存されます．`),
      m.card.image ? h("div", { class: "research-card-image" }, thumb(m.card.image, pending.get(m.card.image)?.dataUrl)) : null,
      h("div", { class: "chips" }, [h("label", { class: "btn btn--small" }, [input, m.card.image ? "画像を変える" : "画像を選ぶ"])]),
    ]);
  }

  // ----- 本文（Markdown の欄と，その場の見え方） -----
  function drawBody(m, editor) {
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
        `${label}${isBlank(m[`body_${l}`]) ? "（空）" : ""}`
      )
    );
    return h("div", { class: "md" }, [
      h("div", { class: "chips", role: "group", "aria-label": "本文の言葉" }, tabs),
      h("p", { class: "hint", id: "research-body-hint" }, [
        lang === "ja" ? "日本語の本文です（必須）．" : "英語の本文です．空なら英語表示でも日本語の本文が出ます．",
        "「大きい見出し」で「はじめに」「研究内容」などの見出しを作ります．写真のボタンで図を入れると，![図の説明](場所 \"図1：…\") の \"…\" が図の下の説明になります．",
        "「枠」のボタンは枠線の付いた箇条書き，「EN」のボタンは日本語の本文の中の英語の文（研究業績の英語の文献など）に使います．",
      ]),
      ...markdownEditor({
        id: "research-body",
        label: `本文（${lang === "ja" ? "日本語" : "英語"}）`,
        value: m[key],
        lang,
        hintId: "research-body-hint",
        toast: ctx.toast,
        onInput: (v) => {
          m[key] = v;
          editor.refresh();
        },
        render: (text) => {
          const warnings = [];
          const errors = [];
          const html = renderResearchBody(text, lang, { warnings, errors, srcMap: srcMap() });
          return { html, errors, warnings };
        },
        addImage: async (f) => {
          const jpg = await fileToJpeg(f);
          const p = newImagePath(imageDir, f.name);
          pending.set(p, jpg);
          const alt = lang === "ja" ? "図の説明（何が描かれているか）" : "Figure description";
          const cap = lang === "ja" ? "図1：図の下に出る説明" : "Figure 1: caption shown below the figure";
          return { markdown: `![${alt}](${p} "${cap}")`, select: alt };
        },
        extraTools: ({ tool, glyph, block, wrap }) => [
          tool("枠線の付いた箇条書き", glyph("枠", "is-b"), () =>
            block(lang === "ja" ? `<div class="point-list">\n\n- 項目1\n- 項目2\n\n</div>` : `<div class="point-list">\n\n- Item 1\n- Item 2\n\n</div>`)
          ),
          tool("英語の文（研究業績の英語の文献など）", glyph("EN", "is-b"), () => wrap(`<span lang="en">`, "</span>", "English text")),
        ],
      }),
    ]);
  }
}
