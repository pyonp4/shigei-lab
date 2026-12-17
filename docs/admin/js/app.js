// 編集画面の入口：ログイン → トップ（編集するページを選ぶ）→ 各ページの編集
import { CONFIG } from "./config.js";
import { DEMO, takeTokenFromUrl, getToken, logout, loginUrl, whoAmI, GitHubError } from "./github.js";
import { h, toast } from "./ui.js";

// 編集できるページ（ready: false のものは準備中）
const SECTIONS = [
  { id: "news", label: "ラボニュース", text: "ニュースの追加・編集．詳細ページの本文も書ける", ready: true },
  { id: "members", label: "メンバー", text: "メンバーの追加・編集・並び替え，学年の変更", ready: true },
  { id: "careers", label: "就職先", text: "期間ごとの就職先の追加・並び替え", ready: true },
  { id: "events", label: "行事紹介", text: "行事と写真の追加・並び替え，写真の大きさや切り抜き", ready: true },
];

const main = document.getElementById("main");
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
  window.addEventListener("hashchange", route);
  route();
}

function showLogin(message) {
  document.getElementById("user").replaceChildren();
  main.replaceChildren(
    h("div", { class: "login" }, [
      h("h1", {}, "編集画面にログイン"),
      message ? h("p", { class: "notice notice--error" }, message) : null,
      h("p", {}, "研究室のサイトのニュースやメンバーなどを編集する画面です．GitHub のアカウントでログインしてください．"),
      h("p", {}, "編集できるのは，リポジトリに招待された研究室メンバーだけです．"),
      h("a", { class: "btn btn--primary", href: loginUrl() }, "GitHubでログイン"),
    ])
  );
  document.title = "ログイン｜重井研究室 編集画面";
}

function showUser() {
  const items = [
    user.avatar ? h("img", { src: user.avatar, alt: "" }) : null,
    h("span", {}, user.name),
    h("a", { href: CONFIG.siteUrl, target: "_blank", rel: "noopener" }, "サイトを見る"),
    DEMO
      ? h("span", { class: "badge" }, "お試しモード（保存されません）")
      : h("button", { type: "button", onclick: () => { logout(); showLogin(); } }, "ログアウト"),
  ];
  document.getElementById("user").replaceChildren(...items.filter(Boolean));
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
  const id = location.hash.replace(/^#\/?/, "").split("/")[0];
  const section = SECTIONS.find((s) => s.id === id && s.ready);
  if (!section) return showHome();
  document.title = `${section.label}｜重井研究室 編集画面`;
  main.replaceChildren(h("p", { class: "loading" }, "読み込み中です…"));
  try {
    const mod = await import(`./sections/${section.id}.js`);
    await mod.render(main, { user, toast, params: location.hash.split("/").slice(2).map(decodeURIComponent) });
  } catch (e) {
    showError(e);
  }
  main.focus();
}

function showHome() {
  document.title = "重井研究室 編集画面";
  main.replaceChildren(
    h("h1", {}, "どのページを編集しますか？"),
    h("p", { class: "lead" }, "保存すると，1〜2分でサイトに反映されます．"),
    h(
      "ul",
      { class: "sections" },
      SECTIONS.map((s) =>
        h(
          "li",
          {},
          s.ready
            ? h("a", { class: "section-card", href: `#/${s.id}` }, [h("h2", {}, s.label), h("p", {}, s.text)])
            : h("div", { class: "section-card section-card--soon" }, [
                h("h2", {}, [s.label, h("span", { class: "badge" }, "準備中")]),
                h("p", {}, s.text),
              ])
        )
      )
    )
  );
}

start();
