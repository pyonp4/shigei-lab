// 本文（Markdown）の入力欄：上に書式のボタン，左に入力欄，右にサイトでの見え方（ラボニュースと研究で使う）
//
// markdownEditor({
//   id, label,                … 入力欄の id と，読み上げ用の名前
//   value, lang,              … 今の本文と，言葉（"ja" / "en"．見え方の iframe の lang に使う）
//   hintId,                   … （任意）説明の文の id（aria-describedby）
//   onInput(value),           … 書くたびに呼ぶ
//   render(text),             … 本文 → { html, errors, warnings }（見え方と，その下の注意に使う）
//   addImage(file),           … （任意）写真のボタン：選んだファイル → { src, alt }（入れた後に説明 alt を選んだ状態にする）．失敗したら throw
//   extraTools(api),          … （任意）書式のボタンの後に足すボタン（api.tool・api.wrap・api.block・api.fire・api.area が使える）
//   toast,                    … 失敗を知らせる（ctx.toast）
// }) → [書式のボタンと入力欄と見え方, 注意の一覧]
import { h } from "./ui.js";
import { icon } from "./icons.js";
import { openDialog } from "./dialog.js";
import { textField, isBlank } from "./editor.js";

export function markdownEditor({ id, label, value, lang, hintId, onInput, render, addImage, extraTools, toast }) {
  const area = h("textarea", {
    id,
    class: "md-input",
    rows: 18,
    value,
    spellcheck: "false",
    "aria-describedby": hintId,
    oninput: (e) => {
      onInput(e.target.value);
      schedule();
    },
  });
  // 見え方はサイトの CSS で出す（表や写真がサイトと同じになる）
  const base = new URL("../", location.href).href;
  const view = h("iframe", {
    class: "md-view",
    title: "サイトでの見え方",
    sandbox: "allow-same-origin",
    srcdoc: `<!DOCTYPE html><html lang="${lang}"><head><meta charset="UTF-8"><base href="${base}"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;700&display=swap"><link rel="stylesheet" href="css/style.css"><style>body{background:#fff}.article{padding:16px 0}</style></head><body><div class="container article" id="v"></div></body></html>`,
  });
  const notes = h("ul", { class: "md-notes" });
  let html = "";
  const paint = () => {
    const box = view.contentDocument?.getElementById("v");
    if (box) box.innerHTML = html;
  };
  view.addEventListener("load", paint);
  const update = () => {
    let errors = [];
    let warnings = [];
    if (isBlank(area.value)) html = `<p style="color:#5c5c5c">ここに見え方が出ます</p>`;
    else ({ html, errors = [], warnings = [] } = render(area.value));
    paint();
    notes.replaceChildren(...errors.map((t) => h("li", { class: "is-error-text" }, t)), ...warnings.map((t) => h("li", {}, t)));
  };
  let timer;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(update, 250);
  };
  update();

  const fire = () => {
    area.focus();
    area.dispatchEvent(new Event("input"));
  };
  // 選んだ文字を記号ではさむ（もう一度押すと外す）
  const wrap = (before, after, placeholder) => {
    const { selectionStart: s, selectionEnd: e, value } = area;
    if (e > s && value.slice(s - before.length, s) === before && value.slice(e, e + after.length) === after) {
      area.setRangeText(value.slice(s, e), s - before.length, e + after.length, "select");
      return fire();
    }
    const sel = value.slice(s, e);
    if (sel.length > before.length + after.length && sel.startsWith(before) && sel.endsWith(after)) {
      area.setRangeText(sel.slice(before.length, sel.length - after.length), s, e, "select");
      return fire();
    }
    const text = sel || placeholder;
    area.setRangeText(before + text + after, s, e, "end");
    area.setSelectionRange(s + before.length, s + before.length + text.length);
    fire();
  };
  // 選んだ行（またはカーソルのある行）の頭を変える
  const MARK = /^(\s*)(?:[-*+]\s|\d+[.)]\s|>\s?|#{1,6}\s)?/;
  const editLines = (fn) => {
    const { selectionStart: s, selectionEnd: e, value } = area;
    const start = value.lastIndexOf("\n", s - 1) + 1;
    let end = value.indexOf("\n", e > s && value[e - 1] === "\n" ? e - 1 : e);
    if (end < 0) end = value.length;
    const lines = value.slice(start, end).split("\n");
    area.setRangeText(fn(lines).join("\n"), start, end, "end");
    fire();
  };
  const toggleList = (kind) =>
    editLines((lines) => {
      const test = { bullet: /^\s*[-*+]\s/, number: /^\s*\d+[.)]\s/, quote: /^\s*>/ }[kind];
      const filled = lines.filter((l) => l.trim());
      const all = filled.length > 0 && filled.every((l) => test.test(l)); // すでに全部その形なら外す
      let i = 0;
      return lines.map((l) => {
        const body = l.replace(MARK, "$1");
        if (all) return body;
        if (!l.trim() && lines.length > 1) return l;
        return kind === "bullet" ? `- ${body}` : kind === "number" ? `${++i}. ${body}` : `> ${body}`;
      });
    });
  const setHeading = (level) => editLines((lines) => lines.map((l) => (level ? `${"#".repeat(level)} ` : "") + l.replace(MARK, "$1")));
  const block = (text) => {
    const { selectionStart: s, value } = area;
    const pre = s === 0 || value[s - 1] === "\n" ? (value[s - 2] === "\n" || s === 0 ? "" : "\n") : "\n\n";
    area.setRangeText(`${pre}${text}\n\n`, s, area.selectionEnd, "end");
    fire();
    return s + pre.length; // 入れたところの始まり
  };
  // 表：行と列の数を選んで，空の表を入れる（1列目が項目になる）
  const addTable = async () => {
    const form = { rows: 3, cols: 2 };
    const num = (key, label, max) =>
      h("div", { class: "field field--inline" }, [
        h("label", { for: `tbl-${key}` }, label),
        h("input", { id: `tbl-${key}`, type: "number", min: 1, max, value: form[key], oninput: (e) => (form[key] = Math.max(1, Math.min(max, Number(e.target.value) || 1))) }),
      ]);
    const ok = await openDialog({
      title: "表を入れる",
      body: [num("rows", "行の数", 20), num("cols", "列の数", 6), h("p", { class: "hint" }, "1列目は項目名（太字）になります．中身は入れた後に書いてください．")],
      actions: [
        { label: "やめる", value: false },
        { label: "入れる", primary: true, value: true },
      ],
    });
    if (!ok) return;
    const row = `|${"  |".repeat(form.cols)}`;
    const lines = [row, `|${" --- |".repeat(form.cols)}`, ...Array.from({ length: form.rows - 1 }, () => row)];
    const at = block(lines.join("\n"));
    area.setSelectionRange(at + 2, at + 2); // 最初のます目
    area.focus();
  };
  // Enter で箇条書き・番号・引用を続ける．Tab で表の次のます目へ．Ctrl+B などで書式
  area.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return; // 日本語の変換中
    const { selectionStart: s, selectionEnd: en, value } = area;
    const ls = value.lastIndexOf("\n", s - 1) + 1;
    let le = value.indexOf("\n", s);
    if (le < 0) le = value.length;
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && s === en) {
      const m = value.slice(ls, s).match(/^(\s*)(?:([-*+])|(\d+)([.)])|(>))(\s+)(.*)$/);
      if (!m) return;
      e.preventDefault();
      if (!m[7].trim() && !value.slice(s, le).trim()) {
        area.setRangeText("\n", ls, le, "end"); // 空の項目で Enter：箇条書きを終え，1行あけて ふつうの文に戻る
      } else {
        const marker = m[2] || (m[3] ? `${Number(m[3]) + 1}${m[4]}` : ">");
        area.setRangeText(`\n${m[1]}${marker} `, s, en, "end");
      }
      return fire();
    }
    if (e.key === "Tab" && !e.shiftKey && value.slice(ls, le).trimStart().startsWith("|")) {
      let next = value.indexOf("|", s);
      if (next >= 0 && next < le && value.slice(next + 1, le).includes("|")) {
        e.preventDefault();
        return area.setSelectionRange(next + 2, next + 2);
      }
      const nl = value.indexOf("\n", le + 1);
      const nextLine = value.slice(le + 1, nl < 0 ? value.length : nl);
      if (nextLine.trimStart().startsWith("|")) {
        e.preventDefault();
        const skip = /^\s*\|[\s|:-]+\|\s*$/.test(nextLine) && nextLine.includes("-") ? nextLine.length + 1 : 0; // 区切りの行は飛ばす
        const pos = value.indexOf("|", le + 1 + skip);
        if (pos >= 0) area.setSelectionRange(pos + 2, pos + 2);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      const fn = { b: () => wrap("**", "**", "太字"), i: () => wrap("*", "*", "斜体"), u: () => wrap("<u>", "</u>", "下線") }[k];
      if (fn) {
        e.preventDefault();
        fn();
      }
    }
  });
  const addLink = async () => {
    const selected = area.value.slice(area.selectionStart, area.selectionEnd);
    const form = { text: selected, url: "" };
    const ok = await openDialog({
      title: "リンクを入れる",
      body: [textField(form, "text", "リンクにする文字"), textField(form, "url", "リンク先", { hint: "https:// から始まる URL，または mailto:メールアドレス" })],
      actions: [
        { label: "やめる", value: false },
        { label: "入れる", primary: true, value: () => (/^(https?:\/\/|mailto:)\S+$/.test(form.url.trim()) ? true : (alert("リンク先は https:// か mailto: から始めてください．"), undefined)) },
      ],
    });
    if (!ok) return;
    const { selectionStart: st, selectionEnd: en } = area;
    area.setRangeText(`[${form.text || form.url}](${form.url.trim()})`, st, en, "end");
    fire();
  };
  const photoInput = addImage
    ? h("input", {
        type: "file",
        accept: "image/jpeg,image/png,image/webp,image/gif",
        class: "visually-hidden",
        onchange: async (e) => {
          const f = e.target.files[0];
          e.target.value = "";
          if (!f) return;
          try {
            const { markdown, select } = await addImage(f);
            block(markdown);
            // 説明のところを選んだ状態にして，すぐ書き換えられるようにする
            const at = area.value.lastIndexOf(markdown);
            if (select) {
              const i = markdown.indexOf(select);
              area.setSelectionRange(at + i, at + i + select.length);
            }
          } catch (err) {
            toast?.(err.message, { error: true });
          }
        },
      })
    : null;
  // Teams と同じ並びのボタン（絵だけなので，名前は読み上げと，ポインターを合わせたときに出す）
  const tool = (name, content, onclick, extra = {}) =>
    h("button", { type: "button", class: "md-tool", title: name, "aria-label": name, onmousedown: (e) => e.preventDefault(), onclick, ...extra }, content);
  const sep = () => h("span", { class: "md-sep", "aria-hidden": "true" });
  const sizeMenu = h("div", { class: "md-menu", role: "menu", hidden: true }, [
    [2, "大きい見出し", "md-menu__h2"],
    [3, "小さい見出し", "md-menu__h3"],
    [0, "ふつうの文字", ""],
  ].map(([lv, label, cls]) =>
    h("button", { type: "button", role: "menuitem", class: cls, onmousedown: (e) => e.preventDefault(), onclick: () => { sizeMenu.hidden = true; setHeading(lv); } }, label)
  ));
  const closeMenu = (e) => {
    if (!sizeMenu.isConnected) return document.removeEventListener("pointerdown", closeMenu); // 描き直された後
    if (!sizeMenu.hidden && !sizeMenu.parentElement.contains(e.target)) sizeMenu.hidden = true;
  };
  document.addEventListener("pointerdown", closeMenu);
  sizeMenu.addEventListener("keydown", (e) => e.key === "Escape" && ((sizeMenu.hidden = true), area.focus()));
  const glyph = (text, cls) => h("span", { class: `md-glyph ${cls}`, "aria-hidden": "true" }, text);
  const api = { area, tool, wrap, block, fire, editLines, sep, glyph };

  // 上：書式のボタン（横いっぱい），左：入力欄，右：サイトでの見え方
  const split = h("div", { class: "md-split" }, [
    h("div", { class: "md-tools", role: "toolbar", "aria-label": "書式" }, [
      tool("太字（Ctrl+B）", glyph("B", "is-b"), () => wrap("**", "**", "太字")),
      tool("斜体（Ctrl+I）", glyph("I", "is-i"), () => wrap("*", "*", "斜体")),
      tool("下線（Ctrl+U）", glyph("U", "is-u"), () => wrap("<u>", "</u>", "下線")),
      tool("取り消し線", glyph("S", "is-s"), () => wrap("~~", "~~", "取り消し線")),
      sep(),
      tool("箇条書き", icon("bullets"), () => toggleList("bullet")),
      tool("番号つきの箇条書き", icon("numbers"), () => toggleList("number")),
      sep(),
      tool("蛍光ペン（目立たせる）", icon("highlight"), () => wrap("<mark>", "</mark>", "目立たせる文字")),
      h("span", { class: "md-menu-wrap" }, [
        tool("文字の大きさ（見出し）", icon("textSize"), () => {
          sizeMenu.hidden = !sizeMenu.hidden;
          if (!sizeMenu.hidden) sizeMenu.querySelector("button").focus();
        }, { "aria-haspopup": "menu" }),
        sizeMenu,
      ]),
      sep(),
      tool("引用", icon("quote"), () => toggleList("quote")),
      tool("リンク", icon("link"), addLink),
      tool("コード", icon("code"), () => wrap("`", "`", "コード")),
      sep(),
      tool("表", icon("table"), addTable),
      photoInput ? h("label", { class: "md-tool", title: "写真", "aria-label": "写真" }, [photoInput, icon("image")]) : null,
      ...(extraTools ? [sep(), ...extraTools(api)] : []),
      h("span", { class: "md-tools__view", "aria-hidden": "true" }, "サイトでの見え方"),
    ]),
    h("div", { class: "md-input-wrap" }, [h("label", { for: id, class: "visually-hidden" }, label), area]),
    h("p", { class: "md-view__label" }, "サイトでの見え方"),
    view,
  ]);
  return [split, notes];
}
