// 行事紹介（content/events.yml）の編集画面
// 1年の流れ：行事のカードをドラッグで並び替え，押すと編集の窓が開く
// 研究室ギャラリー：写真をドラッグで並び替え，説明・大きさ・切り抜きをその場で変える
import { parse, stringify } from "../../vendor/yaml.js";
import { readFile, commit, ConflictError } from "../github.js";
import { h } from "../ui.js";
import { openDialog, confirmDialog } from "../dialog.js";
import { thumb, fileToJpeg, cropImage, newImagePath, loadSiteImage, siteImageUrl } from "../images.js";
import { sortable } from "../sortable.js";
import { JOIN, TIMELINE_SIZES, GALLERY_SIZES, toSitePunctuation, renderTimeline, renderGallery } from "../render/events.js";

const FILE = "content/events.yml";
const IMAGE_DIR = "images/gyouji";
const JOIN_LABELS = { all: "全員参加", free: "参加自由", none: "書かない" };

let state; // { header, savedText, sha, events, gallery, pending: Map(path → base64), dims: Map(src → {width,height}) }
let root, ctx;

export async function render(main, context) {
  root = main;
  ctx = context;
  const { text, sha } = await readFile(FILE);
  const data = parse(text) ?? {};
  state = {
    header: text.match(/^(#[^\n]*\n)*/)[0],
    sha,
    events: (data.events || []).map((e) => ({ ...e, photos: (e.photos || []).map(normPhoto) })),
    gallery: (data.gallery || []).map(normPhoto),
    pending: new Map(),
    previews: new Map(),
    dims: new Map(),
  };
  state.savedText = serialize();
  window.onbeforeunload = () => (isDirty() ? true : undefined);
  draw();
}

const normPhoto = (p) => ({ image: String(p?.image || "").replace(/^\/+/, "").replace(/^docs\//, ""), alt: p?.alt || "", size: p?.size || "" });

// ===== データ → content/events.yml の文字 =====
function serialize() {
  const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v !== undefined && v !== null));
  const photo = (p, plain) => clean({ image: p.image, alt: p.alt, size: p.size === plain ? "" : p.size });
  const data = {
    events: state.events.map((e) => {
      const o = clean({
        month_ja: e.month_ja,
        month_en: e.month_en,
        title_ja: e.title_ja,
        title_en: e.title_en,
        join: e.join || "none",
        text_ja: e.text_ja,
        text_en: e.text_en,
      });
      if (e.photos.length) o.photos = e.photos.map((p) => photo(p, "auto"));
      return o;
    }),
    gallery: state.gallery.map((p) => photo(p, "normal")),
  };
  return state.header + stringify(data, { lineWidth: 0 });
}

const usedImages = () => new Set([...state.events.flatMap((e) => e.photos), ...state.gallery].map((p) => p.image));
const isDirty = () => serialize() !== state.savedText;

// ===== 画面 =====
function draw() {
  const dirty = isDirty();
  root.replaceChildren(
    h("p", { class: "crumbs" }, [h("a", { href: "#/" }, "編集画面のトップ"), " ＞ 行事紹介"]),
    h("h1", {}, "行事紹介"),
    h("p", { class: "lead" }, "左の点々（⠿）をつかんで動かすと並び順が変わります．変えたら，下の「保存する」を押してください．"),
    drawTimeline(),
    drawGallery(),
    h("div", { class: `savebar${dirty ? " is-dirty" : ""}` }, [
      h("span", { class: "savebar__state", role: "status" }, dirty ? "保存していない変更があります" : "変更はありません"),
      h("button", { type: "button", class: "btn", onclick: showPreview }, "サイトでの見え方"),
      h("button", { type: "button", class: "btn btn--primary", disabled: !dirty, onclick: save }, "保存する"),
    ])
  );
}

function changed() {
  const y = window.scrollY;
  draw();
  window.scrollTo(0, y);
}

// ----- 1年の流れ -----
function drawTimeline() {
  const list = h(
    "ol",
    { class: "cards" },
    state.events.map((ev, i) =>
      h("li", { class: "card" }, [
        h("span", { class: "drag-handle", title: "つかんで動かす", "aria-hidden": "true" }, "⠿"),
        h(
          "div",
          { class: "card__thumbs" },
          ev.photos.length ? ev.photos.slice(0, 3).map((p) => thumb(p.image, state.previews.get(p.image))) : h("span", { class: "card__nophoto" }, "写真なし")
        ),
        h("button", { type: "button", class: "card__main", onclick: () => editEvent(i) }, [
          h("span", { class: "card__month" }, ev.month_ja || "（時期なし）"),
          h("span", { class: "card__title" }, [ev.title_ja || "（行事名なし）", JOIN[ev.join] ? h("span", { class: "badge" }, JOIN_LABELS[ev.join]) : null]),
          h("span", { class: "card__text" }, ev.text_ja),
        ]),
        h("div", { class: "card__tools" }, [
          moveButtons(state.events, i, ev.title_ja),
          h("button", { type: "button", class: "btn btn--small", onclick: () => editEvent(i) }, "編集"),
          h("button", { type: "button", class: "btn btn--small btn--danger", onclick: () => removeEvent(i) }, "削除"),
        ]),
      ])
    )
  );
  sortable(list, state.events, changed);
  return h("section", { class: "panel", "aria-labelledby": "h-timeline" }, [
    h("div", { class: "panel__head" }, [
      h("h2", { id: "h-timeline" }, "1年の流れ"),
      h("button", { type: "button", class: "btn", onclick: () => editEvent(-1) }, "＋ 行事を追加"),
    ]),
    h("p", { class: "hint" }, "年度の順（4月始まり）に並べます．行事を押すと，内容と写真を編集できます．"),
    list,
  ]);
}

// ↑↓ボタン（キーボードやドラッグしにくいときの並び替え）
function moveButtons(arr, i, name, after = changed) {
  const move = (d) => {
    const j = i + d;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    after();
  };
  return h("span", { class: "move" }, [
    h("button", { type: "button", class: "btn btn--small", disabled: i === 0, "aria-label": `${name || ""} を前へ`, onclick: () => move(-1) }, "↑"),
    h("button", { type: "button", class: "btn btn--small", disabled: i === arr.length - 1, "aria-label": `${name || ""} を後ろへ`, onclick: () => move(1) }, "↓"),
  ]);
}

async function removeEvent(i) {
  if (await confirmDialog(`「${state.events[i].title_ja}」を削除しますか？（保存するまでサイトには反映されません）`, "削除する", { danger: true })) {
    state.events.splice(i, 1);
    changed();
  }
}

// 行事の編集の窓（i が -1 なら新しい行事）
async function editEvent(i) {
  const isNew = i < 0;
  const draft = isNew
    ? { month_ja: "", month_en: "", title_ja: "", title_en: "", join: "none", text_ja: "", text_en: "", photos: [] }
    : { ...state.events[i], photos: state.events[i].photos.map((p) => ({ ...p })) };

  const field = (key, label, { textarea = false, hint, required = false } = {}) => {
    const id = `f-${key}`;
    const input = h(textarea ? "textarea" : "input", {
      id,
      rows: textarea ? 4 : undefined,
      value: draft[key] || "",
      required,
      oninput: (e) => (draft[key] = e.target.value),
    });
    return h("div", { class: "field" }, [
      h("label", { for: id }, [label, required ? h("span", { class: "req" }, "必須") : null]),
      hint ? h("p", { class: "hint", id: `${id}-hint` }, hint) : null,
      input,
    ]);
  };
  const join = h("fieldset", { class: "field" }, [
    h("legend", {}, "参加（行事名の横に出る）"),
    h(
      "div",
      { class: "chips" },
      Object.entries(JOIN_LABELS).map(([v, label]) =>
        h("label", { class: "chip" }, [
          h("input", { type: "radio", name: "join", value: v, checked: draft.join === v, onchange: () => (draft.join = v) }),
          label,
        ])
      )
    ),
  ]);
  const photos = h("div");
  const drawPhotos = () => photos.replaceChildren(photoGrid(draft.photos, TIMELINE_SIZES, "auto", drawPhotos));
  drawPhotos();

  const ok = await openDialog({
    title: isNew ? "行事を追加" : `「${draft.title_ja}」を編集`,
    wide: true,
    body: [
      h("div", { class: "cols" }, [
        field("month_ja", "時期", { hint: "例：7月7日，7月下旬〜8月上旬", required: true }),
        field("month_en", "時期（英語）", { hint: "例：July 7，Late July – Early August" }),
        field("title_ja", "行事名", { required: true }),
        field("title_en", "行事名（英語）"),
      ]),
      join,
      field("text_ja", "説明", { textarea: true, required: true }),
      field("text_en", "説明（英語）", { textarea: true }),
      h("h3", {}, "写真"),
      h("p", { class: "hint" }, "ドラッグで並び替えられます．大きさを選ぶと，サイトでの並び方が変わります．"),
      photos,
    ],
    actions: [
      { label: "やめる", value: false },
      {
        label: isNew ? "追加する" : "決定",
        primary: true,
        value: () => {
          const missing = [
            [draft.month_ja, "時期"],
            [draft.title_ja, "行事名"],
            [draft.text_ja, "説明"],
          ].filter(([v]) => !String(v || "").trim()).map(([, n]) => n);
          const noAlt = draft.photos.some((p) => !p.alt.trim());
          if (missing.length || noAlt) {
            alert([missing.length ? `${missing.join("・")}を書いてください．` : "", noAlt ? "写真の説明（何が写っているか）を書いてください．" : ""].join("\n").trim());
            return undefined;
          }
          return true;
        },
      },
    ],
  });
  if (!ok) return;
  for (const k of ["month_ja", "month_en", "title_ja", "title_en", "text_ja", "text_en"]) draft[k] = String(draft[k] || "").trim();
  if (isNew) state.events.push(draft);
  else state.events[i] = draft;
  changed();
}

// ----- 研究室ギャラリー -----
function drawGallery() {
  return h("section", { class: "panel", "aria-labelledby": "h-gallery" }, [
    h("div", { class: "panel__head" }, [h("h2", { id: "h-gallery" }, "研究室ギャラリー")]),
    h("p", { class: "hint" }, "写真の下で，説明と大きさを変えられます．「横いっぱい」にすると，サイトでは列を区切って大きく出ます．"),
    photoGrid(state.gallery, GALLERY_SIZES, "normal", changed),
  ]);
}

// 写真の一覧（行事の窓とギャラリーで共通）．arr を直接書き換え，変わったら after() を呼ぶ
function photoGrid(arr, sizes, plain, after) {
  const grid = h(
    "ul",
    { class: "photos" },
    arr.map((p, i) => {
      const size = p.size || plain;
      const altId = `alt-${Math.random().toString(36).slice(2)}`;
      return h("li", { class: `photo${size !== plain ? " is-big" : ""}` }, [
        h("div", { class: "photo__img" }, [
          h("span", { class: "drag-handle", title: "つかんで動かす", "aria-hidden": "true" }, "⠿"),
          thumb(p.image, state.previews.get(p.image)),
        ]),
        h("label", { for: altId, class: "photo__label" }, ["何が写っているか", h("span", { class: "req" }, "必須")]),
        h("textarea", {
          id: altId,
          rows: 2,
          value: p.alt,
          class: p.alt.trim() ? "" : "is-error",
          oninput: (e) => {
            p.alt = e.target.value;
            e.target.classList.toggle("is-error", !p.alt.trim());
            if (after === changed) updateSavebar();
          },
        }),
        h("fieldset", { class: "photo__size" }, [
          h("legend", {}, "大きさ"),
          h(
            "div",
            { class: "chips" },
            Object.entries(sizes).map(([v, s]) =>
              h("label", { class: "chip", title: s.hint }, [
                h("input", {
                  type: "radio",
                  name: `size-${altId}`,
                  value: v,
                  checked: size === v,
                  onchange: () => {
                    p.size = v === plain ? "" : v;
                    after();
                  },
                }),
                s.label,
              ])
            )
          ),
        ]),
        h("div", { class: "photo__tools" }, [
          moveButtons(arr, i, p.alt, after),
          h("button", { type: "button", class: "btn btn--small", onclick: () => crop(p, after) }, "切り抜く"),
          h("button", {
            type: "button",
            class: "btn btn--small btn--danger",
            onclick: async () => {
              if (await confirmDialog("この写真を外しますか？", "外す", { danger: true })) {
                arr.splice(i, 1);
                after();
              }
            },
          }, "外す"),
        ]),
      ]);
    })
  );
  sortable(grid, arr, after);
  const input = h("input", {
    type: "file",
    accept: "image/jpeg,image/png,image/webp,image/gif",
    multiple: true,
    class: "visually-hidden",
    onchange: async (e) => {
      const files = [...e.target.files];
      e.target.value = "";
      for (const file of files) {
        try {
          const jpg = await fileToJpeg(file);
          const path = newImagePath(IMAGE_DIR, file.name);
          addPending(path, jpg);
          arr.push({ image: path, alt: "", size: "" });
        } catch (err) {
          ctx.toast(err.message, { error: true });
        }
      }
      after();
    },
  });
  const drop = h("label", { class: "dropzone" }, [
    input,
    h("span", { class: "btn" }, "＋ 写真を追加"),
    h("span", { class: "hint" }, "（何枚でも選べます．ここに写真をドラッグしても追加できます．大きな写真は自動で縮めます）"),
  ]);
  drop.addEventListener("dragover", (e) => {
    if ([...e.dataTransfer.types].includes("Files")) {
      e.preventDefault();
      drop.classList.add("is-over");
    }
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("is-over");
    const dt = new DataTransfer();
    [...e.dataTransfer.files].forEach((f) => dt.items.add(f));
    input.files = dt.files;
    input.dispatchEvent(new Event("change"));
  });
  return h("div", {}, [grid, drop]);
}

function addPending(path, jpg) {
  state.pending.set(path, jpg.base64);
  state.previews.set(path, jpg.dataUrl);
  state.dims.set(path, { width: jpg.width, height: jpg.height });
}

async function crop(p, after) {
  try {
    const jpg = await cropImage(p.image, state.previews.get(p.image));
    if (!jpg) return;
    const path = newImagePath(IMAGE_DIR, p.image.split("/").pop(), "-crop");
    addPending(path, jpg);
    p.image = path;
    after();
  } catch (e) {
    ctx.toast(e.message, { error: true });
  }
}

function updateSavebar() {
  const dirty = isDirty();
  const bar = root.querySelector(".savebar");
  if (!bar) return;
  bar.classList.toggle("is-dirty", dirty);
  bar.querySelector(".savebar__state").textContent = dirty ? "保存していない変更があります" : "変更はありません";
  bar.querySelector(".btn--primary").disabled = !dirty;
}

// ===== サイトでの見え方 =====
async function dimsOf(p) {
  if (!state.dims.has(p.image)) {
    try {
      const img = await loadSiteImage(p.image, state.previews.get(p.image));
      state.dims.set(p.image, { width: img.naturalWidth, height: img.naturalHeight });
    } catch {
      state.dims.set(p.image, { width: 1600, height: 1200 });
    }
  }
  return state.dims.get(p.image);
}

async function sitePhotos(list) {
  return Promise.all(
    list.map(async (p) => ({
      src: state.previews.get(p.image) || siteImageUrl(p.image),
      ...(await dimsOf(p)),
      alt: toSitePunctuation(p.alt),
      size: p.size,
    }))
  );
}

async function showPreview() {
  const events = await Promise.all(
    state.events.map(async (e) => ({
      ...Object.fromEntries(["month_ja", "month_en", "title_ja", "title_en", "text_ja", "text_en"].map((k) => [k, toSitePunctuation(e[k] || "")])),
      join: e.join || "none",
      photos: await sitePhotos(e.photos),
    }))
  );
  const gallery = await sitePhotos(state.gallery);
  const base = new URL("../", location.href).href;
  const doc = `<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8"><base href="${base}">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;700&display=swap">
<link rel="stylesheet" href="css/style.css"></head><body><main><section class="section"><div class="container article">
<h2 class="section-title">1年の流れ</h2>${renderTimeline(events)}
<h2 class="section-title">研究室ギャラリー</h2>${renderGallery(gallery)}
</div></section></main></body></html>`;
  const frame = h("iframe", { class: "preview-frame", title: "サイトでの見え方", srcdoc: doc, sandbox: "allow-same-origin" });
  const widthButtons = [
    ["パソコン", "100%"],
    ["スマホ", "390px"],
  ].map(([label, w], i) =>
    h(
      "button",
      {
        type: "button",
        class: "chip",
        "aria-pressed": i === 0 ? "true" : "false",
        onclick: (e) => {
          widthButtons.forEach((b) => b.setAttribute("aria-pressed", "false"));
          e.currentTarget.setAttribute("aria-pressed", "true");
          frame.style.width = w;
        },
      },
      label
    )
  );
  await openDialog({
    title: "サイトでの見え方（保存前の確認）",
    wide: true,
    body: [h("div", { class: "chips", role: "group", "aria-label": "画面の幅" }, widthButtons), h("div", { class: "preview-wrap" }, frame)],
  });
}

// ===== 保存 =====
function validate() {
  const errors = [];
  state.events.forEach((e, i) => {
    const name = e.title_ja || `${i + 1}つ目の行事`;
    if (!String(e.month_ja || "").trim()) errors.push(`「${name}」の時期が空です`);
    if (!String(e.title_ja || "").trim()) errors.push(`${i + 1}つ目の行事の行事名が空です`);
    if (!String(e.text_ja || "").trim()) errors.push(`「${name}」の説明が空です`);
    e.photos.forEach((p, j) => !p.alt.trim() && errors.push(`「${name}」の${j + 1}枚目の写真の説明が空です`));
  });
  state.gallery.forEach((p, j) => !p.alt.trim() && errors.push(`ギャラリーの${j + 1}枚目の写真の説明が空です`));
  return errors;
}

async function save() {
  const errors = validate();
  if (errors.length) {
    await openDialog({ title: "保存できません", body: [h("p", {}, "次のところを直してください．"), h("ul", {}, errors.map((e) => h("li", {}, e)))] });
    return;
  }
  const btn = root.querySelector(".savebar .btn--primary");
  btn.disabled = true;
  btn.textContent = "保存しています…";
  const used = usedImages();
  const images = [...state.pending].filter(([path]) => used.has(path)).map(([path, base64]) => ({ path: `docs/${path}`, base64 }));
  const text = serialize();
  try {
    await commit(`update:行事紹介を更新する（編集画面から．${ctx.user.login}）`, {
      files: [{ path: FILE, text }, ...images],
      expect: { [FILE]: state.sha },
    });
    state.savedText = text;
    state.pending.clear();
    state.sha = (await readFile(FILE)).sha;
    ctx.toast("保存しました．1〜2分でサイトに反映されます．");
    changed();
  } catch (e) {
    if (e instanceof ConflictError) {
      await openDialog({
        title: "保存できませんでした",
        body: h("p", {}, "この画面を開いた後に，ほかの人が行事紹介を保存しています．ページを再読み込みして，最新の内容からやり直してください（今の変更は消えます）．"),
      });
    } else {
      ctx.toast(`保存できませんでした：${e.message}`, { error: true });
    }
    btn.disabled = false;
    btn.textContent = "保存する";
  }
}

