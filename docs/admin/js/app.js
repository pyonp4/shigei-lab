// 編集画面の入口：ログイン → ダッシュボード（サイトの状況とやること）→ 各ページの編集・アクセス解析
import { CONFIG } from "./config.js";
import { DEMO, takeTokenFromUrl, getToken, logout, loginUrl, whoAmI, GitHubError } from "./github.js";
import { h, toast } from "./ui.js";
import { icon } from "./icons.js";
import { listMessages } from "./messages.js";

// 左のメニュー．id はページの場所（#/news など）．module は sections/ の中のファイル
const NAV = [
  {
    group: "",
    items: [
      { id: "", module: "home", label: "ダッシュボード", icon: "home" },
      { id: "inbox", module: "inbox", label: "お問い合わせ", icon: "mail" },
      { id: "analytics", module: "analytics", label: "アクセス解析", icon: "chart" },
    ],
  },
  {
    group: "サイトの編集",
    items: [
      { id: "news", module: "news", label: "ラボニュース", icon: "news" },
      { id: "members", module: "members", label: "メンバー", icon: "people" },
      { id: "careers", module: "careers", label: "就職先", icon: "briefcase" },
      { id: "events", module: "events", label: "行事紹介", icon: "calendar" },
    ],
  },
  {
    group: "その他",
    items: [{ id: "help", module: "help", label: "使い方とヘルプ", icon: "help" }],
  },
];
const PAGES = NAV.flatMap((g) => g.items);

const main = document.getElementById("main");
const nav = document.getElementById("nav");
const menuBtn = document.getElementById("menu-btn");
let user = null;

async function start() {
  takeTokenFromUrl();
  if (!DEMO && !getToken()) return showLogin();
  try {
    user = await whoAmI();
  } catch (e) {
    if (e instanceof GitHubError && e.status === 401) {
      logout();
      return showLogin("ログインの期限が切れました．もう一度ログインしてください．");
    }
    return showError(e);
  }
  showUser();
  if (!user.canPush) return showNoPermission();
  showNav();
  window.addEventListener("hashchange", route);
  route();
}

function showLogin(message) {
  document.getElementById("user").replaceChildren();
  nav.hidden = true;
  menuBtn.hidden = true;
  document.body.classList.add("is-bare");
  main.replaceChildren(
    h("div", { class: "login" }, [
      h("h1", {}, "編集画面にログイン"),
      message ? h("p", { class: "notice notice--error" }, message) : null,
      h("p", {}, "研究室のサイトのニュースやメンバーなどを編集し，アクセス数を確かめる画面です．GitHub のアカウントでログインしてください．"),
      h("p", {}, "使えるのは，リポジトリに招待された研究室メンバーだけです．"),
      h("a", { class: "btn btn--primary", href: loginUrl() }, "GitHubでログイン"),
    ])
  );
  document.title = "ログイン｜重井研究室 編集画面";
}

function showUser() {
  const items = [
    user.avatar ? h("img", { src: user.avatar, alt: "" }) : null,
    h("span", { class: "bar__name" }, user.name),
    DEMO
      ? h("span", { class: "badge badge--demo" }, "お試しモード（保存されません）")
      : h("button", { type: "button", onclick: () => { logout(); showLogin(); } }, "ログアウト"),
  ];
  document.getElementById("user").replaceChildren(...items.filter(Boolean));
}

function showNav() {
  document.body.classList.remove("is-bare");
  nav.hidden = false;
  menuBtn.hidden = false;
  nav.replaceChildren(
    ...NAV.map((g) =>
      h("div", { class: "side__group" }, [
        g.group ? h("p", { class: "side__heading" }, g.group) : null,
        h(
          "ul",
          {},
          g.items.map((p) =>
            h("li", {}, h("a", { href: `#/${p.id}`, "data-page": p.id }, [icon(p.icon), h("span", {}, p.label), h("span", { class: "side__badge", hidden: true })]))
          )
        ),
      ])
    ),
    h("div", { class: "side__group side__foot" }, [
      h("a", { href: CONFIG.siteUrl, target: "_blank", rel: "noopener" }, [icon("external"), h("span", {}, "サイトを見る"), h("span", { class: "visually-hidden" }, "（新しいタブ）")]),
    ])
  );
  menuBtn.addEventListener("click", () => setMenu(!document.body.classList.contains("nav-open")));
}
function setMenu(open) {
  document.body.classList.toggle("nav-open", open);
  menuBtn.setAttribute("aria-expanded", String(open));
  menuBtn.textContent = open ? "閉じる" : "メニュー";
}
function markNav(id) {
  nav.querySelectorAll("a[data-page]").forEach((a) => {
    if (a.dataset.page === id) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
}

function showNoPermission() {
  main.replaceChildren(
    h("h1", {}, "編集する権限がありません"),
    h("p", { class: "notice notice--error" }, [
      `${user.login} さんは，リポジトリ ${CONFIG.owner}/${CONFIG.repo} に保存する権限がありません．`,
      "研究室のサイトの担当者に，GitHub でリポジトリに招待（Collaborators に追加）してもらってください．",
    ])
  );
}

function showError(e) {
  main.replaceChildren(
    h("h1", {}, "読み込めませんでした"),
    h("p", { class: "notice notice--error" }, `${e.message}．ページを再読み込みしてください．`)
  );
}

// 保存していない変更があるのにほかのページへ移ろうとしたら確かめる
let currentHash = location.hash;
async function route() {
  if (location.hash === currentHash && main.dataset.loaded) return;
  if (window.adminIsDirty?.() && !confirm("保存していない変更があります．保存せずに移動しますか？")) {
    history.replaceState(null, "", currentHash || "#/");
    return;
  }
  window.adminIsDirty = null;
  window.onbeforeunload = null;
  currentHash = location.hash;
  main.dataset.loaded = "1";
  setMenu(false);
  const id = location.hash.replace(/^#\/?/, "").split("/")[0];
  const page = PAGES.find((p) => p.id === id) || PAGES[0];
  markNav(page.id);
  refreshBadges();
  document.title = page.id ? `${page.label}｜重井研究室 編集画面` : "重井研究室 編集画面";
  main.replaceChildren(h("p", { class: "loading" }, "読み込み中です…"));
  try {
    const mod = await import(`./sections/${page.module}.js`);
    await mod.render(main, { user, toast, params: location.hash.split("/").slice(2).map(decodeURIComponent) });
  } catch (e) {
    showError(e);
  }
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

// メニューの「お問い合わせ」に，まだ読んでいない件数を出す（count を渡さないときは読み直す）
export async function refreshBadges(count) {
  const badge = nav.querySelector('a[data-page="inbox"] .side__badge');
  if (!badge) return;
  try {
    const n = count ?? (await listMessages()).unread;
    badge.hidden = !n;
    badge.textContent = n ? String(n) : "";
    badge.setAttribute("aria-label", `未読 ${n}件`);
  } catch {
    badge.hidden = true; // 準備がまだのときなどは出さない
  }
}

start();
