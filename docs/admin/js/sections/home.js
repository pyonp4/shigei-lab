// ダッシュボード：サイトの今の状況と，次にやることを1画面にまとめる
// 上から「数字（全体の様子）」→「やること」→「最近の更新」→「各ページの状況」の順に並べる
import { parse } from "../../vendor/yaml.js";
import { h } from "../ui.js";
import { icon } from "../icons.js";
import { readFile, listDir, latestRuns, recentCommits, DEMO } from "../github.js";
import { fetchStats, StatsError } from "../analytics.js";
import { listMessages, MessagesError, canReadInbox } from "../messages.js";
import { listLog } from "../auth.js";
import { sparkline, fmt, dayLabel } from "../chart.js";

const NEWS_STALE_DAYS = 60; // この日数ニュースがなければ知らせる
// Worker が GitHub への保存に使っている鍵（管理者にだけ出す）
const KEY_NAMES = { app: "GitHub App（期限の管理は要りません）", pat: "個人用アクセストークン（PAT．期限があります）", none: "まだ入っていません（保存できません）" };

export async function render(main, ctx) {
  const today = new Date();
  const todayIso = isoDate(today);

  // 読み込みは同時に始め，届いたところから表示する
  const news = readFile("docs/data/news.json").then((f) => (JSON.parse(f.text).items || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1)));
  const members = listDir("content/members").then((files) => files.filter((f) => f.name.endsWith(".md")).length);
  const research = listDir("content/research").then((files) => files.filter((f) => f.name.endsWith(".md")).length);
  const careers = readFile("content/careers.yml").then((f) => parse(f.text)?.periods || []);
  const events = readFile("content/events.yml").then((f) => parse(f.text) || {});
  const runs = latestRuns();
  const commits = recentCommits(6);
  const stats = fetchStats(30);
  // お問い合わせは，読める人（管理者と「お問い合わせ担当」）のときだけ読みにいく
  const inbox = canReadInbox(ctx.user) ? listMessages() : Promise.resolve({ items: [], unread: 0 });

  const kpis = h("div", { class: "kpis" });
  const todo = h("section", { class: "panel dash-todo", "aria-labelledby": "todo-h" });
  const recent = h("section", { class: "panel dash-recent", "aria-labelledby": "recent-h" });
  const pages = h("section", { class: "dash-pages", "aria-labelledby": "pages-h" });
  const deploy = h("p", { class: "deploy" }, [icon("clock", { size: 18 }), "サイトへの反映の状況を確かめています…"]);

  main.replaceChildren(
    h("div", { class: "page-head" }, [
      h("div", {}, [
        h("h1", {}, "ダッシュボード"),
        h("p", { class: "lead" }, `${ctx.user.name} さん，こんにちは．今日は ${today.getFullYear()}年${dayLabel(todayIso, { week: true })}です．`),
      ]),
      h("div", { class: "page-head__actions" }, [
        h("a", { class: "btn btn--primary", href: "#/news/new" }, [icon("plus", { size: 18 }), "ニュースを追加"]),
        h("a", { class: "btn", href: "#/members/new" }, [icon("plus", { size: 18 }), "メンバーを追加"]),
      ]),
    ]),
    deploy,
    h("h2", { class: "visually-hidden" }, "サイトの数字"),
    kpis,
    h("div", { class: "dash-grid" }, [todo, recent]),
    pages
  );

  // ===== 数字のタイル =====
  const tile = (label, { hero = false } = {}) => {
    const el = h("div", { class: `kpi${hero ? " kpi--hero" : ""}` }, [h("p", { class: "kpi__label" }, label), h("p", { class: "kpi__value is-loading" }, "…")]);
    kpis.append(el);
    return el;
  };
  const visitsTile = tile("サイトの訪問数（過去30日）", { hero: true });
  const viewsTile = tile("ページの表示回数（過去30日）");
  const newsTile = tile("最後のニュースから");
  const membersTile = tile("掲載中のメンバー");

  stats.then(
    (s) => {
      fillKpi(visitsTile, fmt(s.totals.visits), "回", delta(s.totals.visits, s.prev?.visits, s.days), s.demo);
      visitsTile.append(h("div", { class: "kpi__spark" }, sparkline(s.daily.map((d) => d.visits), { label: "過去30日の訪問数の移り変わり" })));
      visitsTile.append(h("a", { class: "kpi__link", href: "#/analytics" }, "アクセス解析を見る"));
      fillKpi(viewsTile, fmt(s.totals.views), "回", delta(s.totals.views, s.prev?.views, s.days), s.demo);
    },
    (e) => {
      for (const t of [visitsTile, viewsTile]) {
        fillKpi(t, "—", "", null);
        t.append(
          h("p", { class: "kpi__note" }, [
            e instanceof StatsError && e.code === "not_configured" ? "アクセス数を見る準備がまだです．" : `${e.message}．`,
            h("a", { href: "#/analytics" }, "くわしく"),
          ])
        );
      }
    }
  );
  news.then(
    (items) => {
      const last = items[0];
      if (!last) return fillKpi(newsTile, "—", "", h("span", {}, "ニュースがありません"));
      const days = daysBetween(last.date, todayIso);
      fillKpi(newsTile, fmt(days), "日", h("span", {}, `${dayLabel(last.date)}「${clip(last.title_ja, 18)}」`));
    },
    (e) => fillKpi(newsTile, "—", "", h("span", {}, e.message))
  );
  members.then(
    (n) => fillKpi(membersTile, fmt(n), "人", h("a", { href: "#/members" }, "メンバーを見る")),
    (e) => fillKpi(membersTile, "—", "", h("span", {}, e.message))
  );

  // ===== サイトへの反映 =====
  runs.then(
    (list) => {
      const r = list[0];
      if (!r) return deploy.replaceChildren(icon("info", { size: 18 }), "まだ保存の記録がありません．");
      const st = runState(r);
      deploy.className = `deploy deploy--${st.kind}`;
      const parts = [
        icon(st.icon, { size: 18 }),
        h("strong", {}, `サイトへの反映：${st.label}`),
        h("span", { class: "deploy__time" }, `（${ago(r.created_at)}の保存）`),
        r.html_url ? h("a", { href: r.html_url, target: "_blank", rel: "noopener" }, "くわしく見る") : null,
      ];
      deploy.replaceChildren(...parts.filter(Boolean));
    },
    () => deploy.replaceChildren(icon("info", { size: 18 }), "反映の状況を読み込めませんでした．")
  );

  // ===== やること =====
  todo.append(h("div", { class: "panel__head" }, h("h2", { id: "todo-h" }, "やること")), h("p", { class: "loading" }, "確かめています…"));
  const isAdmin = ctx.user.role === "admin";
  const log = isAdmin ? listLog(300) : Promise.resolve({ items: [] });
  Promise.allSettled([news, runs, stats, inbox, log]).then(([n, r, s, m, l]) => {
    const items = [];
    // ===== ログインまわり（管理者だけ） =====
    // PAT の期限は，Worker が PAT を使っているときだけ知らせる（GitHub App に切り替えたら期限の管理は要らない）
    const usesPat = ctx.user.githubKey === "pat" || !ctx.user.githubKey;
    const expires = isAdmin && usesPat && ctx.user.githubTokenExpires ? daysBetween(todayIso, ctx.user.githubTokenExpires) : null;
    if (expires !== null && !Number.isNaN(expires) && expires <= 30) {
      items.push({
        kind: expires <= 7 ? "critical" : "warning",
        title: expires < 0 ? "研究室用の GitHub の鍵の期限が切れています" : `研究室用の GitHub の鍵が${expires}日後（${ctx.user.githubTokenExpires}）に切れます`,
        text: "切れると，だれも保存できなくなります．GitHub App に切り替える（期限の管理が要らなくなる）か，GitHub で新しい鍵（Fine-grained personal access token）を作り，Cloudflare の Worker の GITHUB_TOKEN と GITHUB_TOKEN_EXPIRES を入れ直してください．",
        action: ["手順を見る", "#/help"], // 使い方とヘルプの「研究室用の GitHub の鍵を作り直す」
      });
    }
    const fails = l.status === "fulfilled" ? l.value.items.filter((i) => i.action === "login_fail" && Date.now() - Date.parse(i.at) < 7 * 864e5).length : 0;
    if (fails >= 10) {
      items.push({
        kind: "warning",
        title: `この7日間に，ログインの失敗が${fails}回あります`,
        text: "パスワードを当てようとしている人がいるかもしれません．だれのIDで失敗しているかを確かめてください．",
        action: ["操作の記録を見る", "#/log"],
      });
    }
    if (m.status === "fulfilled" && m.value.unread) {
      items.push({
        kind: "warning",
        title: `まだ読んでいないお問い合わせが${m.value.unread}件あります`,
        text: "サイトのお問い合わせフォームから届いています．内容を確かめて，メールで返信してください．",
        action: ["お問い合わせを見る", "#/inbox"],
      });
    } else if (m.status === "rejected" && m.reason instanceof MessagesError && m.reason.code === "not_configured") {
      items.push({ kind: "info", title: "お問い合わせフォームの準備がまだです", text: "Cloudflare に保管庫（KV）を作ると，サイトのフォームから届いた内容がここで読めます．", action: ["くわしく", "#/inbox"] });
    }
    const run = r.status === "fulfilled" ? r.value[0] : null;
    if (run && run.conclusion === "failure") {
      items.push({
        kind: "critical",
        title: "最後の保存がサイトに反映されていません",
        text: "保存した内容に問題があり，サイトのファイルを作り直せませんでした．「くわしく見る」で，どのファイルの何が問題かを確かめて直してください．",
        action: run.html_url ? ["くわしく見る", run.html_url, true] : null,
      });
    } else if (run && run.status !== "completed") {
      items.push({ kind: "info", title: "サイトに反映しています", text: "1〜2分で反映されます．反映されたら，サイトで見え方を確かめてください．", action: null });
    }
    if (n.status === "fulfilled" && n.value[0]) {
      const days = daysBetween(n.value[0].date, todayIso);
      if (days >= NEWS_STALE_DAYS) {
        items.push({
          kind: "warning",
          title: `ニュースが${days}日間追加されていません`,
          text: "発表や受賞，行事などがあれば，ニュースで知らせましょう．研究室を見に来た人に，活動していることが伝わります．",
          action: ["ニュースを追加", "#/news/new"],
        });
      }
    }
    const month = today.getMonth() + 1;
    if (month === 3) {
      items.push({ kind: "info", title: "卒業・修了の時期です", text: "就職先が決まった人を「就職先」に追加しましょう．", action: ["就職先を開く", "#/careers"] });
    }
    if (month === 4 || month === 3) {
      items.push({ kind: "info", title: "新年度のメンバーの更新", text: "学年が上がった人の役職・学年を変え，卒業した人を外し，新しく入った人を追加しましょう．", action: ["メンバーを開く", "#/members"] });
    }
    if (s.status === "rejected" && s.reason instanceof StatsError && s.reason.code === "not_configured") {
      items.push({ kind: "info", title: "アクセス数を見る準備がまだです", text: "Cloudflare Web Analytics を設定すると，サイトの訪問数がここに出ます．", action: ["準備の手順", "#/analytics"] });
    }
    const order = { critical: 0, warning: 1, info: 2 };
    items.sort((a, b) => order[a.kind] - order[b.kind]);
    todo.replaceChildren(
      ...[
        h("div", { class: "panel__head" }, [h("h2", { id: "todo-h" }, "やること"), items.length ? h("span", { class: "count" }, `${items.length}件`) : null]),
        items.length
          ? h("ul", { class: "todo" }, items.map(todoItem))
          : h("p", { class: "status status--good" }, [icon("ok", { size: 20 }), "今，対応が必要なことはありません．"]),
        isAdmin && ctx.user.githubKey ? h("p", { class: "hint" }, `GitHub への保存に使っている鍵：${KEY_NAMES[ctx.user.githubKey] || ctx.user.githubKey}`) : null,
      ].filter(Boolean)
    );
  });

  // ===== 最近の更新 =====
  recent.append(h("div", { class: "panel__head" }, h("h2", { id: "recent-h" }, "最近の更新")), h("p", { class: "loading" }, "読み込み中です…"));
  commits.then(
    (list) => {
      recent.replaceChildren(
        h("div", { class: "panel__head" }, h("h2", { id: "recent-h" }, "最近の更新")),
        list.length
          ? h(
              "ul",
              { class: "activity" },
              list.map((c) =>
                h("li", {}, [
                  c.avatar ? h("img", { src: c.avatar, alt: "", width: 28, height: 28 }) : h("span", { class: "activity__noimg", "aria-hidden": "true" }, initial(c.name)),
                  h("div", {}, [
                    h("p", { class: "activity__what" }, c.url ? h("a", { href: c.url, target: "_blank", rel: "noopener" }, commitText(c.message)) : commitText(c.message)),
                    h("p", { class: "activity__meta" }, `${c.name}・${ago(c.date)}`),
                  ]),
                ])
              )
            )
          : h("p", { class: "hint" }, "まだ更新がありません．"),
        DEMO ? h("p", { class: "hint" }, "お試しモードでは，見本の記録を出しています．") : ""
      );
    },
    (e) => recent.replaceChildren(h("h2", { id: "recent-h" }, "最近の更新"), h("p", { class: "notice notice--error" }, `読み込めませんでした（${e.message}）`))
  );

  // ===== 各ページの状況 =====
  pages.append(h("h2", { id: "pages-h" }, "ページごとの状況"));
  const cards = h("ul", { class: "page-cards" });
  pages.append(cards);
  const card = (href, ic, label, promise, describe) => {
    const stat = h("p", { class: "page-card__stat" }, "…");
    const sub = h("p", { class: "page-card__sub" });
    cards.append(h("li", {}, h("a", { class: "page-card", href }, [h("span", { class: "page-card__icon" }, icon(ic, { size: 22 })), h("span", { class: "page-card__label" }, label), stat, sub])));
    promise.then(
      (v) => {
        const [a, b] = describe(v);
        stat.textContent = a;
        sub.textContent = b;
      },
      (e) => {
        // まだファイルがない（その変更が main に取り込まれていない）とき
        stat.textContent = e.status === 404 ? "まだありません" : "読み込めませんでした";
        if (e.status === 404) sub.textContent = "サイトの担当者が準備中です";
      }
    );
  };
  card("#/news", "news", "ラボニュース", news, (items) => [`${fmt(items.length)}件`, items[0] ? `新しいもの：${items[0].date.replaceAll("-", ".")}` : ""]);
  card("#/members", "people", "メンバー", members, (n) => [`${fmt(n)}人`, "役職・学年ごとに並び替え"]);
  card("#/research", "flask", "研究", research, (n) => [`${fmt(n)}件`, "研究ページ・研究紹介ページのカード"]);
  card("#/careers", "briefcase", "就職先", careers, (periods) => [
    `${fmt(periods.reduce((a, p) => a + (p.companies?.length || 0), 0))}社`,
    `${periods.length}つの期間`,
  ]);
  card("#/events", "calendar", "行事紹介", events, (d) => [`${fmt(d.events?.length || 0)}件の行事`, `ギャラリーの写真 ${fmt(d.gallery?.length || 0)}枚`]);
}

function fillKpi(tile, value, unit, sub, demo) {
  const v = tile.querySelector(".kpi__value");
  v.classList.remove("is-loading");
  v.replaceChildren(value, unit ? h("span", { class: "kpi__unit" }, unit) : "");
  if (sub) tile.append(h("p", { class: "kpi__sub" }, sub));
  if (demo) tile.querySelector(".kpi__label").append(h("span", { class: "badge badge--demo" }, "見本の数字"));
}

// 前の期間との比べ（矢印と文字で示す．色だけに頼らない）
function delta(now, prev, days) {
  if (prev === undefined || prev === null) return h("span", {}, `前の${days}日間の数字はありません`);
  if (!prev) return h("span", {}, `前の${days}日間は記録がありません`);
  const pct = Math.round(((now - prev) / prev) * 100);
  const up = pct > 0;
  const flat = pct === 0;
  return h("span", { class: `delta ${up ? "delta--up" : flat ? "" : "delta--down"}` }, [
    flat ? "" : icon(up ? "arrowUp" : "arrowDown", { size: 14 }),
    `前の${days}日間より ${flat ? "変わらず" : `${Math.abs(pct)}% ${up ? "増" : "減"}`}`,
  ]);
}

function todoItem(t) {
  const ic = { critical: ["error", "対応が必要"], warning: ["warn", "おすすめ"], info: ["info", "お知らせ"] }[t.kind];
  return h("li", { class: `todo__item todo__item--${t.kind}` }, [
    h("span", { class: "todo__icon" }, icon(ic[0], { size: 20 })),
    h("div", { class: "todo__body" }, [
      h("p", { class: "todo__title" }, [h("span", { class: "todo__tag" }, ic[1]), t.title]),
      h("p", { class: "todo__text" }, t.text),
    ]),
    t.action
      ? h("a", { class: "btn btn--small", href: t.action[1], ...(t.action[2] ? { target: "_blank", rel: "noopener" } : {}) }, t.action[0])
      : null,
  ]);
}

function runState(r) {
  if (r.status !== "completed") return { kind: "info", icon: "clock", label: "反映中です（1〜2分）" };
  if (r.conclusion === "success") return { kind: "good", icon: "ok", label: "反映済み" };
  if (r.conclusion === "failure") return { kind: "critical", icon: "error", label: "失敗しました" };
  return { kind: "info", icon: "info", label: "止まりました" };
}

// コミットの説明を，読みやすい文にする（「update:」や「（編集画面から．…）」を外す）
const commitText = (m) => m.replace(/^\w+:/, "").replace(/（編集画面から．[^）]*）$/, "");

const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400e3);
const initial = (name) => ([...String(name || "")].find((ch) => /[\p{L}\p{N}]/u.test(ch)) || "?").toUpperCase();
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n)}…` : String(s));
function ago(iso) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return "たった今";
  if (min < 60) return `${min}分前`;
  if (min < 24 * 60) return `${Math.round(min / 60)}時間前`;
  if (min < 30 * 24 * 60) return `${Math.round(min / 1440)}日前`;
  const d = new Date(iso);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
