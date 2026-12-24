// 編集画面の入口：ログイン（ID とパスワード，または GitHub）→ ダッシュボード（サイトの状況とやること）→ 各ページの編集・アクセス解析
import { CONFIG } from "./config.js";
import { DEMO, cleanOldTokens, takeGithubCode, getToken, logout, loginUrl, setReloginHandler } from "./github.js";
import { passwordLogin, githubExchange, me, serverLogout, setupNeeded, setup } from "./auth.js";
import { openDialog } from "./dialog.js";
import { h, toast } from "./ui.js";
import { icon } from "./icons.js";
import { listMessages, canReadInbox } from "./messages.js";

// 左のメニュー．id はページの場所（#/news など）．module は sections/ の中のファイル
// when があるものは，その人に当てはまるときだけ出す
const isAdmin = (u) => u?.role === "admin";
const NAV = [
  {
    group: "",
    items: [
      { id: "", module: "home", label: "ダッシュボード", icon: "home" },
      { id: "inbox", module: "inbox", label: "お問い合わせ", icon: "mail", when: canReadInbox },
      { id: "analytics", module: "analytics", label: "アクセス解析", icon: "chart" },
    ],
  },
  {
    group: "サイトの編集",
    items: [
      { id: "news", module: "news", label: "ラボニュース", icon: "news" },
      { id: "members", module: "members", label: "メンバー", icon: "people" },
      { id: "research", module: "research", label: "研究", icon: "flask" },
      { id: "careers", module: "careers", label: "就職先", icon: "briefcase" },
      { id: "events", module: "events", label: "行事紹介", icon: "calendar" },
    ],
  },
  {
    group: "その他",
    items: [
      { id: "help", module: "help", label: "使い方とヘルプ", icon: "help" },
      { id: "password", module: "password", label: "パスワードを変える", icon: "key", when: (u) => u?.via === "password" },
      { id: "accounts", module: "accounts", label: "アカウント", icon: "shield", when: isAdmin },
      { id: "log", module: "log", label: "操作の記録", icon: "clock", when: isAdmin },
    ],
  },
];
const PAGES = NAV.flatMap((g) => g.items);
const canSee = (p) => !p.when || p.when(user);

const main = document.getElementById("main");
const nav = document.getElementById("nav");
const menuBtn = document.getElementById("menu-btn");
let user = null;
let routing = false;

async function start() {
  cleanOldTokens();
  const githubCode = takeGithubCode();
  setReloginHandler(relogin);
  // GitHub でログインして戻ってきたときは，引換券を Worker のログインの合言葉に替える
  if (githubCode && !DEMO) {
    try {
      await githubExchange(githubCode);
    } catch (e) {
      logout();
      return showLogin(`${e.message}．`.replace(/．．$/, "．"));
    }
  }
  if (!DEMO && !getToken()) return location.hash === "#setup" ? showSetup() : showLogin();
  try {
    user = await loadUser();
  } catch (e) {
    if (e.status === 401) {
      logout();
      return showLogin("ログインの期限が切れました．もう一度ログインしてください．");
    }
    return showError(e);
  }
  enter();
}

// ログインしている人を Worker に聞く（ID とパスワードでも GitHub でも同じ）
async function loadUser() {
  const d = await me();
  return {
    login: d.user.id,
    name: d.user.name,
    avatar: "",
    canPush: true,
    role: d.user.role,
    inbox: !!d.user.inbox,
    mustChange: !!d.user.mustChange,
    via: d.via === "github" ? "github" : "password",
    githubKey: d.githubKey || "",
    githubTokenExpires: d.githubTokenExpires || null,
  };
}

// ログインできたら，最初のパスワード変更か，ダッシュボードへ
function enter() {
  showUser();
  if (!user.canPush) return showNoPermission();
  if (user.mustChange) return showFirstPassword();
  showNav();
  if (!routing) {
    window.addEventListener("hashchange", route);
    routing = true;
  }
  if (location.hash === "#setup") history.replaceState(null, "", "#/");
  delete main.dataset.loaded;
  route();
}

function bare(title) {
  document.getElementById("user").replaceChildren();
  nav.hidden = true;
  menuBtn.hidden = true;
  document.body.classList.add("is-bare");
  document.title = `${title}｜重井研究室 編集画面`;
}

// 入力欄（ラベル付き）
function field(label, attrs, hint) {
  const id = `f-${attrs.name}`;
  return h("div", { class: "field" }, [
    h("label", { for: id }, label),
    hint ? h("p", { class: "hint" }, hint) : null,
    h("input", { id, ...attrs }),
  ]);
}
// 「パスワードを表示する」
const showToggle = (form) =>
  h("label", { class: "check" }, [
    h("input", {
      type: "checkbox",
      onchange: (e) => form.querySelectorAll('input[data-secret]').forEach((i) => (i.type = e.target.checked ? "text" : "password")),
    }),
    "パスワードを表示する",
  ]);

function showLogin(message, { ok = false } = {}) {
  bare("ログイン");
  const status = h("p", { class: "form-status", role: "alert" });
  const button = h("button", { type: "submit", class: "btn btn--primary btn--block" }, "ログイン");
  const form = h("form", { class: "login__form", novalidate: true }, [
    field("ログインID", { name: "id", autocomplete: "username", autocapitalize: "none", spellcheck: "false", required: true, maxlength: "32" }),
    field("パスワード", { name: "password", type: "password", "data-secret": true, autocomplete: "current-password", required: true, maxlength: "64" }),
    status,
    button,
  ]);
  form.insertBefore(showToggle(form), status);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = form.elements.id.value.trim();
    const password = form.elements.password.value;
    if (!id || !password) {
      status.textContent = "ログインIDとパスワードを入れてください．";
      (id ? form.elements.password : form.elements.id).focus();
      return;
    }
    button.disabled = true;
    button.textContent = "確かめています…";
    status.textContent = "";
    try {
      await passwordLogin(id, password);
      user = await loadUser();
      enter();
    } catch (err) {
      status.textContent = `${err.message}．`.replace(/．．$/, "．");
      form.elements.password.value = "";
      form.elements.password.focus();
      button.disabled = false;
      button.textContent = "ログイン";
    }
  });
  const setupBox = h("div");
  main.replaceChildren(
    h("div", { class: "login" }, [
      h("h1", {}, "編集画面にログイン"),
      message ? h("p", { class: `notice${ok ? "" : " notice--error"}` }, message) : null,
      setupBox,
      h("p", {}, "研究室のサイトのニュースやメンバーなどを編集し，アクセス数を確かめる画面です．"),
      form,
      h("p", { class: "hint" }, "ログインIDやパスワードを忘れたときは，編集画面の管理者に仮のパスワードを出し直してもらってください．"),
      h("p", { class: "login__alt" }, ["研究室のリポジトリに書き込める GitHub のアカウントを持っている人は，", h("a", { href: loginUrl() }, "GitHubでログイン"), "もできます．"]),
    ])
  );
  form.elements.id.focus();
  // まだ管理者がいないときは，最初の設定へ案内する
  setupNeeded().then((needed) => {
    if (needed) setupBox.replaceChildren(h("p", { class: "notice" }, ["まだ管理者がいません．", h("a", { href: "#setup", onclick: (e) => { e.preventDefault(); history.replaceState(null, "", "#setup"); showSetup(); } }, "最初の設定"), "から管理者を作ってください．"]));
  });
}

// 最初の管理者を作る（Worker に SETUP_CODE を入れたときだけ使える）
function showSetup() {
  bare("最初の設定");
  const status = h("p", { class: "form-status", role: "alert" });
  const button = h("button", { type: "submit", class: "btn btn--primary btn--block" }, "管理者を作ってログイン");
  const form = h("form", { class: "login__form", novalidate: true }, [
    field("最初の設定の合言葉", { name: "code", type: "password", "data-secret": true, autocomplete: "off", required: true }, "Cloudflare の Worker に SETUP_CODE として入れたものです．"),
    field("ログインID", { name: "id", autocomplete: "username", autocapitalize: "none", spellcheck: "false", required: true, maxlength: "32" }, "半角の英小文字・数字・「-」「_」で3〜32文字．例：shigei"),
    field("表示名", { name: "name", autocomplete: "name", required: true, maxlength: "40" }, "保存の履歴に残る名前です．例：重井 先生"),
    field("パスワード", { name: "password", type: "password", "data-secret": true, autocomplete: "new-password", required: true, maxlength: "64" }, "12文字以上．ほかのサイトで使っているものは使わないでください．"),
    field("パスワード（確認）", { name: "password2", type: "password", "data-secret": true, autocomplete: "new-password", required: true, maxlength: "64" }),
    status,
    button,
  ]);
  form.insertBefore(showToggle(form), status);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = (k) => form.elements[k].value;
    if (v("password") !== v("password2")) {
      status.textContent = "パスワードと確認のパスワードが違います．";
      return form.elements.password2.focus();
    }
    button.disabled = true;
    status.textContent = "";
    try {
      await setup({ code: v("code"), id: v("id").trim(), name: v("name").trim(), password: v("password") });
      user = await loadUser();
      toast("管理者を作りました．SETUP_CODE は Cloudflare から消しておいてください");
      enter();
    } catch (err) {
      status.textContent = `${err.message}．`;
      button.disabled = false;
    }
  });
  main.replaceChildren(
    h("div", { class: "login" }, [
      h("h1", {}, "最初の設定"),
      h("p", {}, "編集画面の最初の管理者を作ります．管理者は，ほかの人のアカウントを追加・削除できます．"),
      form,
      h("p", {}, h("a", { href: "#/", onclick: (e) => { e.preventDefault(); history.replaceState(null, "", location.pathname + location.search); showLogin(); } }, "ログインに戻る")),
    ])
  );
}

// 仮のパスワードでログインした人は，先にパスワードを変える
async function showFirstPassword() {
  nav.hidden = true;
  menuBtn.hidden = true;
  document.body.classList.add("is-bare");
  document.title = "パスワードを変える｜重井研究室 編集画面";
  const mod = await import("./sections/password.js");
  await mod.render(main, {
    user,
    toast,
    first: true,
    done: () => {
      user.mustChange = false;
      enter();
    },
  });
}

// 使っている途中でログインが切れたら，入力した内容はそのままで，もう一度パスワードを聞く
let reloginPromise = null;
function relogin() {
  if (!user || user.via !== "password" || DEMO) return Promise.resolve(false);
  reloginPromise ||= (async () => {
    const status = h("p", { class: "form-status", role: "alert" });
    const pw = h("input", { id: "relogin-pw", type: "password", autocomplete: "current-password", maxlength: "64" });
    const ok = await openDialog({
      title: "もう一度ログインしてください",
      body: [
        h("p", {}, "ログインの期限が切れました．入力した内容はそのまま残っています．パスワードを入れると，続きから保存できます．"),
        h("input", { type: "text", name: "username", autocomplete: "username", value: user.login, hidden: true }),
        h("div", { class: "field" }, [h("label", { for: "relogin-pw" }, `${user.login} のパスワード`), pw]),
        status,
      ],
      actions: [
        { label: "やめる", value: false },
        {
          label: "ログイン",
          primary: true,
          value: async () => {
            try {
              await passwordLogin(user.login, pw.value);
              return true;
            } catch (e) {
              status.textContent = `${e.message}．`;
              pw.value = "";
              pw.focus();
              return undefined;
            }
          },
        },
      ],
      onOpen: () => pw.focus(),
    });
    reloginPromise = null;
    return ok;
  })();
  return reloginPromise;
}

async function logoutNow() {
  if (window.adminIsDirty?.() && !confirm("保存していない変更があります．保存せずにログアウトしますか？")) return;
  window.adminIsDirty = null;
  window.onbeforeunload = null;
  await serverLogout();
  logout();
  user = null;
  showLogin("ログアウトしました．", { ok: true });
}

function showUser() {
  const items = [
    user.avatar ? h("img", { src: user.avatar, alt: "" }) : h("span", { class: "bar__initial", "aria-hidden": "true" }, [...user.name][0] || "?"),
    h("span", { class: "bar__name" }, user.name),
    DEMO ? h("span", { class: "badge badge--demo" }, "お試しモード（保存されません）") : h("button", { type: "button", onclick: logoutNow }, "ログアウト"),
  ];
  document.getElementById("user").replaceChildren(...items.filter(Boolean));
}

function showNav() {
  document.body.classList.remove("is-bare");
  nav.hidden = false;
  menuBtn.hidden = false;
  nav.replaceChildren(
    ...NAV.filter((g) => g.items.some(canSee)).map((g) =>
      h("div", { class: "side__group" }, [
        g.group ? h("p", { class: "side__heading" }, g.group) : null,
        h(
          "ul",
          {},
          g.items.filter(canSee).map((p) =>
            h("li", {}, h("a", { href: `#/${p.id}`, "data-page": p.id }, [icon(p.icon), h("span", {}, p.label), h("span", { class: "side__badge", hidden: true })]))
          )
        ),
      ])
    ),
    h("div", { class: "side__group side__foot" }, [
      h("a", { href: CONFIG.siteUrl, target: "_blank", rel: "noopener" }, [icon("external"), h("span", {}, "サイトを見る"), h("span", { class: "visually-hidden" }, "（新しいタブ）")]),
    ])
  );
  menuBtn.onclick = () => setMenu(!document.body.classList.contains("nav-open"));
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
      "編集画面の管理者にログインIDを作ってもらい，ID とパスワードでログインしてください．",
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
  const page = PAGES.find((p) => p.id === id && canSee(p)) || PAGES[0];
  markNav(page.id);
  refreshBadges();
  document.title = page.id ? `${page.label}｜重井研究室 編集画面` : "重井研究室 編集画面";
  main.replaceChildren(h("p", { class: "loading" }, "読み込み中です…"));
  try {
    const mod = await import(`./sections/${page.module}.js`);
    await mod.render(main, { user, toast, params: location.hash.split("/").slice(2).map(decodeURIComponent) });
  } catch (e) {
    if (e.status === 401 && user) {
      logout();
      return showLogin("ログインの期限が切れました．もう一度ログインしてください．");
    }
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
