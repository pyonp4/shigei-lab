// 各ページの編集画面に共通の部分：読み込み，保存の帯，保存（ほかの人の保存との衝突の確認），サイトでの見え方
//
// openEditor(main, ctx, {
//   file,                     … 編集するファイル（例：content/careers.yml）
//   title, lead,              … 見出しと説明（heading(model) を渡すと，見出しをデータから作る）
//   load(text),               … ファイルの文字 → 編集するデータ（model）
//   serialize(model),         … model → ファイルの文字（保存する中身．変更があるかもこれで比べる）
//   validate(model),          … 保存できない理由の一覧（なければ []）
//   draw(model, ed),          … 画面の中身（要素の配列）．ed.changed() で描き直し，ed.refresh() で保存の帯だけ更新
//   preview(model),           … （任意）サイトでの見え方の HTML（<div class="container article"> の中身）
//   extraFiles(model),        … （任意）一緒に保存するファイル（写真など）[{ path, base64 }]
//   extraExpect(model),       … （任意）一緒に保存するファイルの「読んだときの版」{ path: sha }（ほかの人の保存と衝突しないか確かめる）
//   afterSave(model),         … （任意）保存できた後の片付け（await する）
//   newText,                  … （任意）新しく作るとき：まだないファイルの最初の中身（読み込まず，保存のときにファイルがまだないことを確かめる）
//   message,                  … コミットの説明（例：就職先を更新する）
// })
import { readFile, commit, ConflictError } from "./github.js";
import { h } from "./ui.js";
import { openDialog } from "./dialog.js";

export async function openEditor(root, ctx, spec) {
  const { text, sha } = spec.newText !== undefined ? { text: spec.newText, sha: null } : await readFile(spec.file);
  const ed = {
    model: spec.load(text),
    sha,
    savedText: "",
    isDirty: () => spec.serialize(ed.model) !== ed.savedText,
    changed() {
      const y = window.scrollY;
      draw();
      window.scrollTo(0, y);
    },
    refresh,
    ctx,
  };
  ed.savedText = spec.serialize(ed.model);
  window.onbeforeunload = () => (ed.isDirty() ? true : undefined);
  window.adminIsDirty = () => ed.isDirty(); // 編集画面の中でほかのページへ移るときの確認に使う（app.js）

  function draw() {
    const dirty = ed.isDirty();
    root.replaceChildren(
      h("p", { class: "crumbs" }, [h("a", { href: "#/" }, "ダッシュボード"), ...(spec.crumbs || []).flatMap(([label, href]) => [" ＞ ", h("a", { href }, label)]), ` ＞ ${spec.title}`]),
      h("h1", {}, spec.heading ? spec.heading(ed.model) : spec.title),
      spec.lead ? h("p", { class: "lead" }, spec.lead) : null,
      ...spec.draw(ed.model, ed).filter(Boolean),
      h("div", { class: `savebar${dirty ? " is-dirty" : ""}` }, [
        h("span", { class: "savebar__state", role: "status" }, dirty ? "保存していない変更があります" : "変更はありません"),
        spec.preview ? h("button", { type: "button", class: "btn", onclick: showPreview }, "サイトでの見え方") : null,
        h("button", { type: "button", class: "btn btn--primary", disabled: !dirty, onclick: save }, "保存する"),
      ])
    );
  }

  // 入力のたびに画面全体を描き直すと入力中の欄から外れてしまうので，保存の帯だけ更新する
  function refresh() {
    const bar = root.querySelector(".savebar");
    if (!bar) return;
    const dirty = ed.isDirty();
    bar.classList.toggle("is-dirty", dirty);
    bar.querySelector(".savebar__state").textContent = dirty ? "保存していない変更があります" : "変更はありません";
    bar.querySelector(".btn--primary").disabled = !dirty;
  }

  async function showPreview() {
    const inner = await spec.preview(ed.model);
    const base = new URL("../", location.href).href;
    const doc = `<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8"><base href="${base}">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;700&display=swap">
<link rel="stylesheet" href="css/style.css"></head><body><main><section class="section">${inner}</section></main></body></html>`;
    const frame = h("iframe", { class: "preview-frame", title: "サイトでの見え方", srcdoc: doc, sandbox: "allow-same-origin" });
    const widths = [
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
            widths.forEach((b) => b.setAttribute("aria-pressed", "false"));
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
      body: [h("div", { class: "chips", role: "group", "aria-label": "画面の幅" }, widths), h("div", { class: "preview-wrap" }, frame)],
    });
  }

  async function save() {
    const errors = spec.validate(ed.model);
    if (errors.length) {
      await openDialog({ title: "保存できません", body: [h("p", {}, "次のところを直してください．"), h("ul", {}, errors.map((e) => h("li", {}, e)))] });
      return;
    }
    const btn = root.querySelector(".savebar .btn--primary");
    btn.disabled = true;
    btn.textContent = "保存しています…";
    const text = spec.serialize(ed.model);
    try {
      const message = typeof spec.message === "function" ? spec.message(ed.model) : spec.message;
      await commit(`update:${message}（編集画面から．${ctx.user.login}）`, {
        files: [{ path: spec.file, text }, ...(spec.extraFiles ? spec.extraFiles(ed.model) : [])],
        expect: { [spec.file]: ed.sha, ...(spec.extraExpect ? spec.extraExpect(ed.model) : {}) },
      });
      ed.savedText = text;
      await spec.afterSave?.(ed.model);
      ed.sha = (await readFile(spec.file)).sha;
      ctx.toast("保存しました．1〜2分でサイトに反映されます．");
      ed.changed();
    } catch (e) {
      if (e instanceof ConflictError) {
        await openDialog({
          title: "保存できませんでした",
          body: h("p", {}, `この画面を開いた後に，ほかの人が同じところを保存しています（${e.message}）．ページを再読み込みして，最新の内容からやり直してください（今の変更は消えます）．`),
        });
      } else {
        ctx.toast(`保存できませんでした：${e.message}`, { error: true });
      }
      btn.disabled = false;
      btn.textContent = "保存する";
    }
  }

  draw();
  return ed;
}

// ===== 画面の部品（いくつかのページで使う） =====

// ↑↓ボタン（キーボードやドラッグしにくいときの並び替え）
export function moveButtons(arr, i, name, after) {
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

// 1行の入力欄（入力のたびに obj[key] を書き換えて onInput() を呼ぶ）
let fieldSeq = 0;
export function textField(obj, key, label, { hint, required = false, textarea = false, rows = 4, onInput, placeholder } = {}) {
  const id = `fld-${++fieldSeq}`;
  const input = h(textarea ? "textarea" : "input", {
    id,
    rows: textarea ? rows : undefined,
    value: obj[key] || "",
    placeholder,
    "aria-describedby": hint ? `${id}-hint` : undefined,
    oninput: (e) => {
      obj[key] = e.target.value;
      if (required) e.target.classList.toggle("is-error", !e.target.value.trim());
      onInput?.();
    },
  });
  return h("div", { class: "field" }, [
    h("label", { for: id }, [label, required ? h("span", { class: "req" }, "必須") : null]),
    hint ? h("p", { class: "hint", id: `${id}-hint` }, hint) : null,
    input,
  ]);
}

export const isBlank = (v) => !String(v ?? "").trim();
