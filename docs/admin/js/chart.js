// アクセス解析のグラフ（線グラフ・横棒・小さな線）．どれも数字を表でも見られるようにする
import { h } from "./ui.js";

const SVG = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

export const fmt = (n) => Number(n || 0).toLocaleString("ja-JP");
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];
export const dayLabel = (iso, { week = false } = {}) => {
  const [y, m, d] = String(iso).split("-").map(Number);
  if (!d) return `${m}月`;
  const w = WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}月${d}日${week ? `（${w}）` : ""}`;
};

// 0 から始まる，きりのよい目盛り
function niceTicks(max, count = 4) {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw);
  const ticks = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(v);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

// 日ごとの線グラフ（1本）．rows: [{ date, value, ...}]，tip(row) でポインターの位置の説明を返す
export function lineChart(rows, { label, unit = "", tip }) {
  const wrap = h("div", { class: "chart" });
  const plot = h("div", { class: "chart__plot" });
  const tipEl = h("div", { class: "chart__tip", role: "status", "aria-live": "polite", hidden: true });
  wrap.append(plot, tipEl);

  let idx = -1;
  const draw = () => {
    const W = Math.max(280, plot.clientWidth || 600);
    const H = 220;
    const m = { top: 12, right: 12, bottom: 28, left: 44 };
    const iw = W - m.left - m.right;
    const ih = H - m.top - m.bottom;
    const ticks = niceTicks(Math.max(...rows.map((r) => r.value), 0));
    const yMax = ticks[ticks.length - 1];
    const x = (i) => m.left + (rows.length === 1 ? iw / 2 : (i / (rows.length - 1)) * iw);
    const y = (v) => m.top + ih - (v / yMax) * ih;

    const svg = s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${label}のグラフ`, tabindex: "0" });
    for (const t of ticks) {
      svg.append(s("line", { x1: m.left, x2: W - m.right, y1: y(t), y2: y(t), class: t === 0 ? "chart__base" : "chart__grid" }));
      const tx = s("text", { x: m.left - 8, y: y(t) + 4, "text-anchor": "end", class: "chart__tick" });
      tx.textContent = fmt(t);
      svg.append(tx);
    }
    // 日付の目盛り（重ならないよう間引く）
    const every = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor(iw / 72))));
    rows.forEach((r, i) => {
      if ((rows.length - 1 - i) % every) return;
      const tx = s("text", { x: x(i), y: H - 8, "text-anchor": i === 0 ? "start" : i === rows.length - 1 ? "end" : "middle", class: "chart__tick" });
      tx.textContent = dayLabel(r.date).replace("月", "/").replace("日", "");
      svg.append(tx);
    });
    svg.append(s("path", { d: rows.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(r.value).toFixed(1)}`).join(""), class: "chart__line" }));
    const cross = s("line", { y1: m.top, y2: m.top + ih, class: "chart__cross", visibility: "hidden" });
    const dot = s("circle", { r: 4, class: "chart__dot", visibility: "hidden" });
    svg.append(cross, dot);

    const show = (i) => {
      idx = Math.max(0, Math.min(rows.length - 1, i));
      const r = rows[idx];
      cross.setAttribute("x1", x(idx));
      cross.setAttribute("x2", x(idx));
      cross.setAttribute("visibility", "visible");
      dot.setAttribute("cx", x(idx));
      dot.setAttribute("cy", y(r.value));
      dot.setAttribute("visibility", "visible");
      tipEl.replaceChildren(...tip(r));
      tipEl.hidden = false;
      // ポインターの右に出す．はみ出すときは左に
      const tw = tipEl.offsetWidth;
      let left = x(idx) + 12;
      if (left + tw > W) left = x(idx) - tw - 12;
      tipEl.style.left = `${Math.max(0, left)}px`;
      tipEl.style.top = "8px";
    };
    const hide = () => {
      cross.setAttribute("visibility", "hidden");
      dot.setAttribute("visibility", "hidden");
      tipEl.hidden = true;
    };
    svg.addEventListener("pointermove", (e) => {
      const rect = svg.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * W;
      show(Math.round(((px - m.left) / iw) * (rows.length - 1)));
    });
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("focus", () => show(idx < 0 ? rows.length - 1 : idx));
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, Home: -rows.length, End: rows.length }[e.key];
      if (step === undefined) return;
      e.preventDefault();
      show((idx < 0 ? rows.length - 1 : idx) + step);
    });
    plot.replaceChildren(svg);
  };
  // 幅が変わったら描き直す
  new ResizeObserver(() => draw()).observe(plot);
  requestAnimationFrame(draw);
  return wrap;
}

// 小さな線（ダッシュボードの数字の下に，傾向だけを見せる）
export function sparkline(values, { label }) {
  const W = 160;
  const H = 36;
  const max = Math.max(...values, 1);
  const x = (i) => (values.length === 1 ? W / 2 : (i / (values.length - 1)) * (W - 4) + 2);
  const y = (v) => H - 3 - (v / max) * (H - 6);
  const svg = s("svg", { class: "spark", viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", role: "img", "aria-label": label });
  svg.append(s("path", { d: values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(""), class: "spark__line", "vector-effect": "non-scaling-stroke" }));
  return svg;
}

// 横棒の一覧．rows: [{ label, value }]．数字は棒の横に書く（表としても読める）
export function barList(rows, { unit = "", total } = {}) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  const sum = total ?? rows.reduce((a, r) => a + r.value, 0);
  return h(
    "ol",
    { class: "bars" },
    rows.map((r) =>
      h("li", { class: "bars__row" }, [
        h("span", { class: "bars__label", title: r.title || r.label }, r.label),
        h("span", { class: "bars__track", "aria-hidden": "true" }, h("span", { class: "bars__bar", style: `width:${Math.max(0.5, (r.value / max) * 100)}%` })),
        h("span", { class: "bars__value" }, [
          `${fmt(r.value)}${unit}`,
          sum ? h("span", { class: "bars__share" }, `${Math.round((r.value / sum) * 100)}%`) : null,
        ]),
      ])
    )
  );
}

// グラフと表を切り替える小さなボタンの組
export function withTable(chartEl, tableEl) {
  let showTable = false;
  const body = h("div", {}, chartEl);
  const btn = h(
    "button",
    {
      type: "button",
      class: "linkbtn",
      "aria-pressed": "false",
      onclick: () => {
        showTable = !showTable;
        body.replaceChildren(showTable ? tableEl : chartEl);
        btn.textContent = showTable ? "グラフで見る" : "表で見る";
        btn.setAttribute("aria-pressed", String(showTable));
      },
    },
    "表で見る"
  );
  return { body, toggle: btn };
}

export function table(head, rows) {
  return h("div", { class: "table-wrap" }, h("table", { class: "table" }, [
    h("thead", {}, h("tr", {}, head.map((t, i) => h("th", { scope: "col", class: i ? "num" : "" }, t)))),
    h("tbody", {}, rows.map((r) => h("tr", {}, r.map((c, i) => (i ? h("td", { class: "num" }, c) : h("th", { scope: "row" }, c)))))),
  ]));
}
