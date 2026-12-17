// アクセス解析：何人がサイトを訪れ，どのページを見て，どこから来たか
// 期間（7日・30日・90日）を一番上で選ぶと，下の数字とグラフがすべてその期間になる
import { h } from "../ui.js";
import { icon } from "../icons.js";
import { fetchStats, StatsError, pageName, referrerName, isOwnSite, deviceName, countryName } from "../analytics.js";
import { lineChart, barList, withTable, table, fmt, dayLabel } from "../chart.js";

const PERIODS = [7, 30, 90];
let days = 30; // ページを移って戻っても，選んだ期間を覚えておく

export async function render(main) {
  const body = h("div", { class: "stats" });
  const periodBtns = PERIODS.map((d) =>
    h("button", { type: "button", class: "seg__btn", "aria-pressed": String(d === days), onclick: () => choose(d) }, `過去${d}日`)
  );
  const updated = h("p", { class: "hint stats__updated" });
  const reload = h("button", { type: "button", class: "btn btn--small", onclick: () => load(true) }, "最新にする");

  main.replaceChildren(
    h("div", { class: "page-head" }, [
      h("div", {}, [
        h("h1", {}, "アクセス解析"),
        h("p", { class: "lead" }, "研究室のサイトを訪れた人の数と，よく見られているページです．数字は日本時間で，ロボット（検索エンジンの巡回など）を除いています．"),
      ]),
    ]),
    h("div", { class: "filters" }, [h("div", { class: "seg", role: "group", "aria-label": "期間" }, periodBtns), reload, updated]),
    body
  );

  function choose(d) {
    days = d;
    periodBtns.forEach((b, i) => b.setAttribute("aria-pressed", String(PERIODS[i] === d)));
    load();
  }

  async function load(fresh = false) {
    // 読み直しの間は今のグラフを薄くして残す（画面が跳ねないように）
    if (body.childElementCount) body.classList.add("is-refreshing");
    else body.replaceChildren(h("p", { class: "loading" }, "アクセス数を読み込んでいます…"));
    try {
      const s = await fetchStats(days, { fresh });
      if (s.days !== days) return; // 途中で別の期間が選ばれた
      draw(body, s);
      const t = new Date(s.updated);
      updated.textContent = `${s.from.replaceAll("-", ".")}〜${s.to.replaceAll("-", ".")}（${t.getHours()}:${String(t.getMinutes()).padStart(2, "0")} 時点）`;
    } catch (e) {
      updated.textContent = "";
      body.replaceChildren(...problem(e));
    } finally {
      body.classList.remove("is-refreshing");
    }
  }
  await load();
}

function draw(body, s) {
  const visitsUp = s.prev?.visits ? Math.round(((s.totals.visits - s.prev.visits) / Math.max(1, s.prev.visits)) * 100) : null;
  const perVisit = s.totals.visits ? s.totals.views / s.totals.visits : 0;
  const best = s.daily.reduce((a, d) => (d.visits > a.visits ? d : a), s.daily[0]);

  // 一番大事な数字（訪問数）を大きく，ほかは小さく
  const kpis = h("div", { class: "kpis kpis--stats" }, [
    h("div", { class: "kpi kpi--hero" }, [
      h("p", { class: "kpi__label" }, [`訪問数（過去${s.days}日）`, s.demo ? h("span", { class: "badge badge--demo" }, "見本の数字") : null]),
      h("p", { class: "kpi__value" }, [fmt(s.totals.visits), h("span", { class: "kpi__unit" }, "回")]),
      h("p", { class: "kpi__sub" }, deltaText(visitsUp, s.days)),
    ]),
    h("div", { class: "kpi" }, [
      h("p", { class: "kpi__label" }, "ページの表示回数"),
      h("p", { class: "kpi__value" }, [fmt(s.totals.views), h("span", { class: "kpi__unit" }, "回")]),
      h("p", { class: "kpi__sub" }, s.prev?.views ? deltaText(Math.round(((s.totals.views - s.prev.views) / Math.max(1, s.prev.views)) * 100), s.days) : ""),
    ]),
    h("div", { class: "kpi" }, [
      h("p", { class: "kpi__label" }, "1回の訪問で見たページ"),
      h("p", { class: "kpi__value" }, [perVisit.toFixed(1), h("span", { class: "kpi__unit" }, "ページ")]),
      h("p", { class: "kpi__sub" }, "多いほど，いろいろなページを見ています"),
    ]),
    h("div", { class: "kpi" }, [
      h("p", { class: "kpi__label" }, "訪問が一番多かった日"),
      h("p", { class: "kpi__value kpi__value--text" }, best && best.visits ? dayLabel(best.date, { week: true }) : "—"),
      h("p", { class: "kpi__sub" }, best && best.visits ? `${fmt(best.visits)}回．ニュースや行事の後に増えることがあります` : ""),
    ]),
  ]);

  // 日ごとの訪問数
  const line = lineChart(
    s.daily.map((d) => ({ ...d, value: d.visits })),
    {
      label: "日ごとの訪問数",
      tip: (r) => [
        h("p", { class: "chart__tip-date" }, dayLabel(r.date, { week: true })),
        h("p", {}, [h("strong", {}, `${fmt(r.visits)}回`), " 訪問"]),
        h("p", { class: "chart__tip-sub" }, `ページの表示 ${fmt(r.views)}回`),
      ],
    }
  );
  const lineTable = table(["日付", "訪問数", "ページの表示回数"], s.daily.slice().reverse().map((d) => [dayLabel(d.date, { week: true }), fmt(d.visits), fmt(d.views)]));
  const daily = withTable(line, lineTable);

  // ページ・来た場所・端末
  const pages = s.pages.map((p) => ({ label: pageName(p.name), title: p.name, value: p.views }));
  const merged = mergeBy(pages);
  const referrers = mergeBy(s.referrers.filter((r) => !isOwnSite(r.name)).map((r) => ({ label: referrerName(r.name), title: r.name || "", value: r.visits })));
  const devices = mergeBy(s.devices.map((d) => ({ label: deviceName(d.name), value: d.visits })));
  const countries = mergeBy(s.countries.map((c) => ({ label: countryName(c.name), value: c.visits })));

  body.replaceChildren(
    h("h2", { class: "visually-hidden" }, "まとめの数字"),
    kpis,
    panel("日ごとの訪問数", "日ごとの訪問数", "ポインターを合わせる（またはグラフを選んで ← → キー）と，その日の数字が出ます．", daily.body, daily.toggle),
    h("div", { class: "dash-grid" }, [
      panel("よく見られているページ", "ページの表示回数が多い順．", null, list(merged.slice(0, 10), "回")),
      panel("どこから来たか", "訪問のきっかけになったサイト．サイトの中での移動は除いています．", null, list(referrers.slice(0, 8), "回")),
      panel("使われている端末", "訪問数の割合．", null, list(devices, "回")),
      panel("国・地域", "訪問数の多い順．", null, list(countries.slice(0, 6), "回")),
    ]),
    h("details", { class: "about-data" }, [
      h("summary", {}, "この数字について"),
      h("ul", {}, [
        h("li", {}, "Cloudflare Web Analytics で数えています．クッキーを使わず，個人を特定する情報は集めません．"),
        h("li", {}, "「訪問数」は，ほかのサイトやブックマークからサイトに来た回数です．同じ人が別の日に来ると，別の訪問として数えます．"),
        h("li", {}, "「ページの表示回数」は，ページが開かれた回数です．1回の訪問で3ページ見ると3回になります．"),
        h("li", {}, "広告ブロックを使っている人などは数えられないため，実際より少し少なめの数字です．"),
        h("li", {}, "最近の7日間より前は，一部の記録から全体を見積もった数字です．"),
      ]),
    ])
  );
}

function panel(title, desc, hint, content, tool) {
  return h("section", { class: "panel" }, [
    h("div", { class: "panel__head" }, [h("h2", {}, title), tool || null]),
    desc && desc !== title ? h("p", { class: "hint" }, desc) : null,
    hint ? h("p", { class: "hint" }, hint) : null,
    content,
  ]);
}
const list = (rows, unit) => (rows.length ? barList(rows, { unit }) : h("p", { class: "hint" }, "この期間の記録はありません．"));

// 同じ名前になったもの（例：/ と /index.html）をまとめる
function mergeBy(rows) {
  const map = new Map();
  for (const r of rows) {
    const v = map.get(r.label);
    if (v) v.value += r.value;
    else map.set(r.label, { ...r });
  }
  return [...map.values()].filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
}

function deltaText(pct, days) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return `前の${days}日間は記録がありません`;
  if (pct === 0) return `前の${days}日間と変わらず`;
  return h("span", { class: `delta ${pct > 0 ? "delta--up" : "delta--down"}` }, [
    icon(pct > 0 ? "arrowUp" : "arrowDown", { size: 14 }),
    `前の${days}日間より ${Math.abs(pct)}% ${pct > 0 ? "増" : "減"}`,
  ]);
}

// 読めなかったときの画面（理由ごとに，次にすることを示す）
function problem(e) {
  if (e instanceof StatsError && e.code === "not_configured") {
    return [
      h("section", { class: "panel empty" }, [
        h("span", { class: "empty__icon" }, icon("chart", { size: 32 })),
        h("h2", {}, "アクセス数を見る準備がまだです"),
        h("p", {}, "サイトの担当者が Cloudflare Web Analytics を設定すると，ここに訪問数やよく見られているページが出ます．設定は1回だけです．"),
        h("ol", { class: "steps" }, [
          h("li", {}, "Cloudflare の「Web Analytics」で，サイト（pyonp4.github.io）を追加する．"),
          h("li", {}, "表示された JS Snippet の token を，サイトの各ページに入れる．"),
          h("li", {}, "「Account Analytics：Read」の API トークンを作り，ログインの仲立ち（Worker）の設定に入れる．"),
        ]),
        h("p", { class: "hint" }, "くわしい手順は auth-worker/README.md にあります．設定した日から数え始めるので，それより前の数字は出ません．"),
      ]),
    ];
  }
  return [
    h("p", { class: "notice notice--error" }, [h("strong", {}, "アクセス数を読み込めませんでした．"), " ", e.message]),
    h("p", { class: "hint" }, "しばらくしてから「最新にする」を押してください．続くときは，サイトの担当者に知らせてください．"),
  ];
}
