// 就職先（content/careers.yml）の編集画面
// 期間ごとに会社が1行ずつ並ぶ．会社名をその場で書き換え，ドラッグ（または↑↓）で並び替える
import { parse, stringify } from "../../vendor/yaml.js";
import { h } from "../ui.js";
import { confirmDialog } from "../dialog.js";
import { sortable } from "../sortable.js";
import { openEditor, moveButtons, textField, isBlank } from "../editor.js";
import { toSitePunctuation, renderCareers } from "../render/careers.js";

export function render(main, ctx) {
  let header = "";
  return openEditor(main, ctx, {
    file: "content/careers.yml",
    title: "就職先",
    message: "就職先を更新する",
    lead: "会社名はその場で書き換えられます．左の点々（⠿）をつかんで動かすと並び順が変わります．変えたら，下の「保存する」を押してください．",

    load(text) {
      header = text.match(/^(#[^\n]*\n)*/)[0];
      const data = parse(text) ?? {};
      return (data.periods || []).map((p) => ({
        title_ja: p.title_ja || "",
        title_en: p.title_en || "",
        companies: (p.companies || []).map((c) => (typeof c === "object" && c ? { name: c.name || "", former: c.former || "" } : { name: String(c ?? ""), former: "" })),
      }));
    },

    serialize(periods) {
      const data = {
        periods: periods.map((p) => {
          const o = { title_ja: p.title_ja.trim() };
          if (p.title_en.trim()) o.title_en = p.title_en.trim();
          o.companies = p.companies
            .filter((c) => !isBlank(c.name) || !isBlank(c.former))
            .map((c) => (isBlank(c.former) ? { name: c.name.trim() } : { name: c.name.trim(), former: c.former.trim() }));
          return o;
        }),
      };
      return header + stringify(data, { lineWidth: 0 });
    },

    validate(periods) {
      const errors = [];
      periods.forEach((p, i) => {
        const name = p.title_ja.trim() || `${i + 1}つ目の期間`;
        if (isBlank(p.title_ja)) errors.push(`${i + 1}つ目の期間の見出しが空です`);
        const companies = p.companies.filter((c) => !isBlank(c.name) || !isBlank(c.former));
        if (!companies.length) errors.push(`「${name}」に会社が1つもありません（いらない期間は「期間を削除」で消してください）`);
        companies.forEach((c, j) => isBlank(c.name) && errors.push(`「${name}」の${j + 1}社目の会社名が空です`));
        const seen = new Set();
        companies.forEach((c) => {
          const key = c.name.trim();
          if (key && seen.has(key)) errors.push(`「${name}」に「${key}」が2回あります（同じ期間の中では1回だけ書きます）`);
          seen.add(key);
        });
      });
      return errors;
    },

    preview(periods) {
      const clean = periods.map((p) => ({
        title_ja: toSitePunctuation(p.title_ja.trim()),
        title_en: p.title_en.trim(),
        companies: p.companies
          .filter((c) => !isBlank(c.name))
          .map((c) => ({ name: toSitePunctuation(c.name.trim()), former: toSitePunctuation(c.former.trim()) })),
      }));
      return `<div class="container article article--wide"><h2 class="section-title">学生の主な就職先</h2>${renderCareers(clean)}</div>`;
    },

    draw(periods, ed) {
      const list = h(
        "ol",
        { class: "period-list" },
        periods.map((p, i) => h("li", {}, drawPeriod(periods, p, i, ed)))
      );
      sortable(list, periods, ed.changed);
      return [
        list,
        h("p", {}, h("button", { type: "button", class: "btn", onclick: () => addPeriod(periods, ed) }, "＋ 期間を追加")),
      ];
    },
  });
}

function drawPeriod(periods, p, i, ed) {
  const titleName = p.title_ja || `${i + 1}つ目の期間`;
  const rows = h(
    "ol",
    { class: "rows" },
    p.companies.map((c, j) =>
      h("li", { class: "row" }, [
        h("span", { class: "drag-handle", title: "つかんで動かす", "aria-hidden": "true" }, "⠿"),
        h("span", { class: "row__num", "aria-hidden": "true" }, String(j + 1)),
        rowInput(c, "name", "会社名", `${titleName}の${j + 1}社目の会社名`, ed, true),
        rowInput(c, "former", "旧社名（変わった会社だけ）", `${titleName}の${j + 1}社目の旧社名`, ed, false),
        h("div", { class: "row__tools" }, [
          moveButtons(p.companies, j, c.name, ed.changed),
          h("button", {
            type: "button",
            class: "btn btn--small btn--danger",
            "aria-label": `${c.name || "この会社"}を削除`,
            onclick: () => {
              p.companies.splice(j, 1);
              ed.changed();
            },
          }, "削除"),
        ]),
      ])
    )
  );
  sortable(rows, p.companies, ed.changed);

  // 会社を続けて追加する欄（Enter でも追加できる）
  const add = () => {
    const name = newName.value.trim();
    if (!name) return newName.focus();
    p.companies.push({ name, former: "" });
    ed.changed();
    // 描き直した後も，同じ期間の追加の欄で続けて入力できるようにする
    document.getElementById(`add-${i}`)?.focus();
  };
  const newName = h("input", {
    id: `add-${i}`,
    placeholder: "会社名を入れて Enter（または「追加」）",
    "aria-label": `${titleName}に追加する会社名`,
    onkeydown: (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        add();
      }
    },
  });

  return h("section", { class: "panel period", "aria-label": titleName }, [
    h("div", { class: "period__head" }, [
      h("span", { class: "drag-handle", title: "期間ごとつかんで動かす", "aria-hidden": "true" }, "⠿"),
      h("div", { class: "cols period__titles" }, [
        textField(p, "title_ja", "見出し（期間）", { required: true, placeholder: "例：2020年以降〜現在", onInput: ed.refresh }),
        textField(p, "title_en", "見出し（英語）", { placeholder: "例：2020 – present", onInput: ed.refresh }),
      ]),
      h("div", { class: "row__tools" }, [
        moveButtons(periods, i, titleName, ed.changed),
        h("button", { type: "button", class: "btn btn--small btn--danger", onclick: () => removePeriod(periods, i, ed) }, "期間を削除"),
      ]),
    ]),
    h("p", { class: "hint" }, `${p.companies.length}社．社名の読みの五十音順に並べます（英字の社名もカタカナ読みで．例：NTT＝エヌティーティー）．社名が変わった会社は，旧社名の欄に入ったときの社名を書くと「（旧：○○）」と出ます．`),
    rows,
    h("div", { class: "row row--add" }, [newName, h("button", { type: "button", class: "btn btn--small", onclick: add }, "追加")]),
  ]);
}

function rowInput(c, key, placeholder, label, ed, required) {
  return h("input", {
    class: `row__${key}${required && isBlank(c[key]) ? " is-error" : ""}`,
    value: c[key],
    placeholder,
    "aria-label": label,
    oninput: (e) => {
      c[key] = e.target.value;
      if (required) e.target.classList.toggle("is-error", isBlank(c[key]));
      ed.refresh();
    },
  });
}

function addPeriod(periods, ed) {
  periods.push({ title_ja: "", title_en: "", companies: [] });
  ed.changed();
  const inputs = document.querySelectorAll(".period__titles input");
  inputs[inputs.length - 2]?.focus();
}

async function removePeriod(periods, i, ed) {
  const p = periods[i];
  if (await confirmDialog(`「${p.title_ja || "この期間"}」と，その中の${p.companies.length}社をまとめて削除しますか？（保存するまでサイトには反映されません）`, "削除する", { danger: true })) {
    periods.splice(i, 1);
    ed.changed();
  }
}
