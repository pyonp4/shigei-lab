document.addEventListener("DOMContentLoaded", () => {
  setupLanguage();
  setupNewsList(); // ニュース一覧：JSON を読み込んで作ってから、ページ送りを付ける
  setupLatestNews();
  setupNewsDetail();
  setupFontSize();
  setupMenu();
  setupDialogs();
  setupContactForm();
});

const isEnglish = () => document.documentElement.lang === "en";
const currentLang = () => (isEnglish() ? "en" : "ja");

// ===== ニュースのデータ（docs/data/news.json） =====
// ニュースは Pages CMS（https://app.pagescms.org/）の「ラボニュース」から追加・編集する（設定はリポジトリ直下の .pages.yml）
// 1件が1ファイル（content/news/*.md）で保存され，GitHub Actions が news.json にまとめ直す（news.json は直接書き換えない）
// 1件の形：{ "date": "2026-11-04"（日が不明なら "2026-09"）, "category": "news", "title_ja": "…", "title_en": "…", "link": "詳細ページ（任意）" }
// タイトルの中のリンクは [リンクの文字](https://…) と書く
const NEWS_CATEGORIES = {
  news: { ja: "お知らせ", en: "News" },
  presentation: { ja: "発表", en: "Presentation" },
  paper: { ja: "論文", en: "Paper" },
  award: { ja: "受賞", en: "Award" },
  event: { ja: "イベント", en: "Event" },
};

const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// リンク先に使えるのは http(s):// と、サイト内のファイル名（news-detail.html?id=… など）だけ
// 制御文字・空白を含むものは使わない（ブラウザは先頭の制御文字を読み飛ばすので，"\x01javascript:…" が javascript: として動いてしまう）
const isSafeUrl = (url) =>
  !/[\u0000-\u0020\u007f-\u009f]/.test(url) && (/^https?:\/\//i.test(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url));

// [文字](URL) をリンクにする。http から始まる URL は新しいタブで開く外部リンクにする
const formatNewsTitle = (text) =>
  escapeHtml(text).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, label, url) => {
    if (!isSafeUrl(url)) return label;
    return /^https?:\/\//i.test(url)
      ? `<a class="ext-link" href="${url}" target="_blank" rel="noopener">${label}</a>`
      : `<a href="${url}">${label}</a>`;
  });

// タイトル全体をリンクにするときや見出しに使うときは，文中のリンク [文字](URL) を文字だけにする
const plainTitle = (text) => String(text).replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1");

// サイトの文章のルールに合わせ、日本語の「、」「。」を「，」「．」にそろえる
const toSitePunctuation = (text) => String(text).replace(/、/g, "，").replace(/。/g, "．");

// 日付の新しい順。日が不明（2026-09）は、その月の最後として並べる
const newsSortKey = (item) => (item.date.length === 7 ? `${item.date}-99` : item.date);

function loadNews(src) {
  return fetch(src)
    .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
    .then((data) =>
      (data.items || [])
        .filter((item) => item && item.date && item.title_ja)
        .map((item, index) => ({ item, index }))
        .sort((a, b) => newsSortKey(b.item).localeCompare(newsSortKey(a.item)) || a.index - b.index)
        .map(({ item }) => item)
    );
}

function newsItemElement(item) {
  const cat = NEWS_CATEGORIES[item.category] || NEWS_CATEGORIES.news;
  const ja = formatNewsTitle(toSitePunctuation(item.title_ja));
  const en = formatNewsTitle(item.title_en || item.title_ja);
  // 詳細ページがあるニュースは，タイトル全体を詳細ページ（news-detail.html?id=…）へのリンクにする
  const link = item.detail ? `news-detail.html?id=${encodeURIComponent(item.id)}` : item.link;
  const title = link && isSafeUrl(link)
    ? `<p class="news-title"><a href="${escapeHtml(link)}" data-en="${escapeHtml(escapeHtml(plainTitle(item.title_en || item.title_ja)))}">${escapeHtml(plainTitle(toSitePunctuation(item.title_ja)))}</a></p>`
    : `<p class="news-title" data-en="${escapeHtml(en)}">${ja}</p>`;

  const li = document.createElement("li");
  li.className = "news-item";
  li.dataset.category = item.category in NEWS_CATEGORIES ? item.category : "news";
  li.innerHTML =
    `<time class="news-date" datetime="${escapeHtml(item.date)}">${escapeHtml(item.date.replace(/-/g, "."))}</time>` +
    `<span class="news-cat" data-en="${cat.en}">${cat.ja}</span>` +
    title;
  return li;
}

// ニュース一覧：<ul class="news-list" data-per-page="10" data-src="data/news.json"> に全件を作る
function setupNewsList() {
  const list = document.querySelector(".news-list[data-per-page][data-src]");
  if (!list) return;
  loadNews(list.dataset.src)
    .then((items) => {
      list.replaceChildren(...items.map(newsItemElement));
      setupPagination(); // ページ番号にも data-en を付けるので、言語を当て直す前に作る
      applyLanguage(currentLang());
    })
    .catch(() => {
      const li = document.createElement("li");
      li.className = "news-item";
      li.textContent = "ニュースを読み込めませんでした．時間をおいて開き直してください．";
      li.dataset.en = "Could not load the news. Please try again later.";
      list.replaceChildren(li);
      applyLanguage(currentLang());
    });
}

// JA / EN 切り替え
// 英語にしたい要素には data-en="英語の文" を付ける（日本語はHTMLにそのまま書く）
// 後から足した要素（トップの最新ニュースなど）にも効くよう、切り替えるたびに data-en の要素を探し直す
let applyLanguage = () => {};

function setupLanguage() {
  const buttons = document.querySelectorAll(".lang-switch button");
  document.querySelectorAll("[data-en]").forEach((el) => {
    el.dataset.ja = el.innerHTML;
  });

  const apply = (lang) => {
    document.querySelectorAll("[data-en]").forEach((el) => {
      if (el.dataset.ja === undefined) el.dataset.ja = el.innerHTML;
      el.innerHTML = lang === "en" ? el.dataset.en : el.dataset.ja;
    });
    // 画像の説明（alt）は data-alt-en に英語を書く
    document.querySelectorAll("img[data-alt-en]").forEach((img) => {
      if (img.dataset.altJa === undefined) img.dataset.altJa = img.alt;
      img.alt = lang === "en" ? img.dataset.altEn : img.dataset.altJa;
    });
    document.documentElement.lang = lang;
    buttons.forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.lang === lang));
    });
    // 言語に合わせて作り直すもの（お問い合わせの Turnstile など）に知らせる
    document.dispatchEvent(new CustomEvent("langchange", { detail: { lang } }));
  };

  // 選んだ言語はページを移動しても引き継ぐ（保存できない環境では毎回日本語）
  let saved = "ja";
  try {
    saved = localStorage.getItem("lang") === "en" ? "en" : "ja";
  } catch (e) {
    // 何もしない
  }
  applyLanguage = apply;
  if (saved === "en") apply("en");

  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      const lang = button.dataset.lang;
      apply(lang);
      try {
        localStorage.setItem("lang", lang);
      } catch (e) {
        // 何もしない
      }
    });
  });
}

// ニュースの詳細ページ：news-detail.html?id=2026-11-04-news の id のニュースを data/news.json から探して表示する
// 本文の HTML は，scripts/build-news.mjs が Markdown から作り，使ってよいタグだけに整えてから news.json に入れている
function setupNewsDetail() {
  const article = document.querySelector("[data-news-detail]");
  if (!article) return;
  const id = new URLSearchParams(location.search).get("id") || "";
  const $ = (name) => document.querySelector(`[data-news="${name}"]`);

  const showNotFound = () => {
    $("title").textContent = "ニュースが見つかりません";
    $("title").dataset.en = "News not found";
    $("crumb").textContent = "ニュースが見つかりません";
    $("crumb").dataset.en = "News not found";
    $("meta").hidden = true;
    [$("title"), $("crumb")].forEach((el) => delete el.dataset.ja);
    article.innerHTML = `<p data-en="This news item may have been deleted, or the link may be wrong.">このニュースは削除されたか，リンクが間違っている可能性があります．</p>`;
    applyLanguage(currentLang());
  };

  loadNews(article.dataset.newsDetail)
    .then((items) => {
      const item = items.find((x) => x.id === id && x.detail);
      if (!item) return showNotFound();
      const d = item.detail;
      const cat = NEWS_CATEGORIES[item.category] || NEWS_CATEGORIES.news;
      const ja = plainTitle(toSitePunctuation(item.title_ja));
      const en = plainTitle(item.title_en || item.title_ja);

      $("title").textContent = ja;
      $("title").dataset.en = escapeHtml(en);
      $("crumb").textContent = ja;
      $("crumb").dataset.en = escapeHtml(en);
      $("date").setAttribute("datetime", item.date);
      $("date").textContent = item.date.replace(/-/g, ".");
      $("cat").textContent = cat.ja;
      $("cat").dataset.en = cat.en;

      const docTitle = document.querySelector("title");
      docTitle.textContent = `${ja} | ニュース | 重井研究室`;
      docTitle.dataset.en = escapeHtml(`${en} | News | Shigei Lab`);
      // 言語切り替えが覚えている日本語（「読み込み中…」など）を捨て，入れ直した日本語を覚え直させる
      [$("title"), $("crumb"), $("cat"), docTitle].forEach((el) => delete el.dataset.ja);

      // 本文（文章・情報の表・写真）は build-news.mjs で HTML にしてある．英語は data-en に入れて言語切り替えで入れ替える
      const html = `<div class="news-body" data-en="${escapeHtml(d.body_en || d.body_ja)}">${d.body_ja}</div>`;
      article.innerHTML = html;
      applyLanguage(currentLang());
    })
    .catch(showNotFound);
}

// トップのニュース：<ul class="news-list" data-latest="7" data-src="data/news.json"> に、
// 新しい順に data-latest の件数を入れ替える（読み込めないときは HTML に書いた予備のまま）
function setupLatestNews() {
  const list = document.querySelector(".news-list[data-latest]");
  if (!list) return;
  const count = Number(list.dataset.latest) || 5;
  loadNews(list.dataset.src || "data/news.json")
    .then((items) => {
      if (!items.length) return;
      list.replaceChildren(...items.slice(0, count).map(newsItemElement));
      applyLanguage(currentLang());
    })
    .catch(() => {
      // 予備をそのまま表示する
    });
}

// スマホ用ハンバーガーメニューの開閉
function setupMenu() {
  const button = document.querySelector(".menu-toggle");
  const nav = document.querySelector(".global-nav");
  if (!button || !nav) return;

  const setOpen = (isOpen) => {
    nav.classList.toggle("is-open", isOpen);
    button.setAttribute("aria-expanded", String(isOpen));
    const label = isEnglish()
      ? (isOpen ? "Close menu" : "Open menu")
      : (isOpen ? "メニューを閉じる" : "メニューを開く");
    button.setAttribute("aria-label", label);
  };

  button.addEventListener("click", () => {
    setOpen(!nav.classList.contains("is-open"));
  });

  // メニュー内のリンクを押したら閉じる
  nav.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => setOpen(false));
  });
}

// ニュース一覧のページ送りとカテゴリーの絞り込み
// <ul class="news-list" data-per-page="10"> のように件数を書くと、その件数ごとにページを分ける
// 各ニュースの data-category と、カテゴリー選択欄（#news-filter-select）の値で絞り込む
// 表示中の状態は URL の ?category=paper&page=2 で表す
// ページ番号を押したときは読み込み直さずに中身だけ入れ替え、一覧の先頭までスクロールする
function setupPagination() {
  const list = document.querySelector(".news-list[data-per-page]");
  if (!list) return;

  const perPage = Number(list.dataset.perPage) || 10;
  const items = Array.from(list.children);
  const filter = document.querySelector(".news-filter");
  const select = document.querySelector("#news-filter-select");
  const categories = select ? Array.from(select.options, (option) => option.value) : [""];

  const stateFromUrl = () => {
    const params = new URLSearchParams(location.search);
    const category = params.get("category") || "";
    return {
      category: categories.includes(category) ? category : "",
      page: Number(params.get("page")) || 1,
    };
  };

  const stateUrl = (category, page) => {
    const params = new URLSearchParams();
    if (category) params.set("category", category);
    if (page > 1) params.set("page", page);
    const query = params.toString();
    return query ? `?${query}` : location.pathname;
  };

  const makeLink = (text, className) => {
    const a = document.createElement("a");
    a.className = className;
    a.textContent = text;
    return a;
  };

  // 「前へ」「次へ」は一度だけ作って使い回す（言語切り替えの対象に含めるため）
  const prevItem = document.createElement("li");
  const prev = makeLink("前へ", "pagination__prev");
  prev.dataset.en = "Previous";
  prevItem.appendChild(prev);

  const nextItem = document.createElement("li");
  const next = makeLink("次へ", "pagination__next");
  next.dataset.en = "Next";
  nextItem.appendChild(next);

  const nav = document.createElement("nav");
  nav.className = "pagination";
  nav.setAttribute("aria-label", "ニュースのページ / News pages");
  const ul = document.createElement("ul");
  nav.appendChild(ul);
  list.after(nav);

  let category = "";

  const render = (state) => {
    category = state.category;
    if (select) select.value = category;

    const matched = items.filter((item) => !category || item.dataset.category === category);
    const total = Math.max(Math.ceil(matched.length / perPage), 1);
    const current = Math.min(Math.max(state.page, 1), total);

    items.forEach((item) => {
      item.hidden = true;
    });
    matched.slice((current - 1) * perPage, current * perPage).forEach((item) => {
      item.hidden = false;
    });

    ul.replaceChildren();
    nav.hidden = total <= 1;
    if (total <= 1) return;

    // 表示するページ番号：最初・最後・現在のページの前後2つ。間は「…」で省略する
    const pages = [];
    for (let p = 1; p <= total; p++) {
      if (p === 1 || p === total || Math.abs(p - current) <= 2) {
        pages.push(p);
      } else if (pages[pages.length - 1] !== "…") {
        pages.push("…");
      }
    }

    if (current > 1) {
      prev.href = stateUrl(category, current - 1);
      prev.dataset.page = current - 1;
      ul.appendChild(prevItem);
    }

    pages.forEach((p) => {
      const li = document.createElement("li");
      if (p === "…") {
        li.className = "pagination__gap";
        li.textContent = "…";
      } else if (p === current) {
        const span = document.createElement("span");
        span.className = "pagination__num";
        span.setAttribute("aria-current", "page");
        span.textContent = p;
        li.appendChild(span);
      } else {
        const a = makeLink(p, "pagination__num");
        a.href = stateUrl(category, p);
        a.dataset.page = p;
        li.appendChild(a);
      }
      ul.appendChild(li);
    });

    if (current < total) {
      next.href = stateUrl(category, current + 1);
      next.dataset.page = current + 1;
      ul.appendChild(nextItem);
    }
  };

  // ページを切り替えたら一覧の先頭へ移動し、読み上げソフトにも一覧の先頭から伝わるようにする
  list.tabIndex = -1;
  nav.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-page]");
    // Ctrl＋クリックなどで新しいタブに開くときは、ふつうのリンクとして動かす
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    const page = Number(link.dataset.page);
    history.pushState(null, "", stateUrl(category, page));
    render({ category, page });
    list.scrollIntoView({ block: "start" });
    list.focus({ preventScroll: true });
  });

  // カテゴリーを選んだら、そのカテゴリーの1ページ目を表示する
  if (filter && select) {
    filter.hidden = false;
    select.addEventListener("change", () => {
      history.pushState(null, "", stateUrl(select.value, 1));
      render({ category: select.value, page: 1 });
    });
  }

  // ブラウザの「戻る」「進む」でも切り替える
  window.addEventListener("popstate", () => render(stateFromUrl()));

  render(stateFromUrl());
}

// プロフィールなどのダイアログ
// aria-controls="ダイアログのid" を付けたボタンで開き、data-dialog-close のボタン・外側のクリック・Esc で閉じる
function setupDialogs() {
  document.querySelectorAll('[aria-haspopup="dialog"][aria-controls]').forEach((button) => {
    const dialog = document.getElementById(button.getAttribute("aria-controls"));
    if (!dialog || typeof dialog.showModal !== "function") return;

    button.addEventListener("click", () => dialog.showModal());

    dialog.querySelectorAll("[data-dialog-close]").forEach((close) => {
      close.addEventListener("click", () => dialog.close());
    });

    // 暗くなった外側を押したら閉じる
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });

    // 閉じたら、開いたボタンにフォーカスを戻す
    dialog.addEventListener("close", () => button.focus());
  });
}

// 文字サイズの切り替え（小・中・大）
// <html data-font-size="small|large"> を付けると CSS で文字の大きさが変わる（中は何も付けない）
// 「文字サイズ」にカーソルを合わせると CSS で一覧が開く。押したとき・キーボードでも開閉できるようにする
// 選んだ大きさはページを移動しても引き継ぐ（<head> の小さなスクリプトで表示前にも反映している）
function setupFontSize() {
  const menu = document.querySelector(".font-menu");
  if (!menu) return;
  const toggle = menu.querySelector(".font-menu__toggle");
  const options = menu.querySelectorAll("[data-font-size]");

  const setOpen = (isOpen) => {
    menu.classList.toggle("is-open", isOpen);
    toggle.setAttribute("aria-expanded", String(isOpen));
  };

  const apply = (size) => {
    if (size === "medium") {
      delete document.documentElement.dataset.fontSize;
    } else {
      document.documentElement.dataset.fontSize = size;
    }
    options.forEach((option) => {
      option.setAttribute("aria-pressed", String(option.dataset.fontSize === size));
    });
  };

  apply(document.documentElement.dataset.fontSize || "medium");

  toggle.addEventListener("click", () => setOpen(!menu.classList.contains("is-open")));

  options.forEach((option) => {
    option.addEventListener("click", () => {
      const size = option.dataset.fontSize;
      apply(size);
      setOpen(false);
      toggle.focus();
      try {
        localStorage.setItem("fontSize", size);
      } catch (e) {
        // 保存できない環境では、このページだけ切り替える
      }
    });
  });

  // 外側を押す・Esc・フォーカスが外れたら閉じる
  document.addEventListener("click", (event) => {
    if (!menu.contains(event.target)) setOpen(false);
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.classList.contains("is-open")) {
      setOpen(false);
      toggle.focus();
    }
  });
  menu.addEventListener("focusout", (event) => {
    if (!menu.contains(event.relatedTarget)) setOpen(false);
  });
}

// ===== お問い合わせフォーム（contact.html） =====
// 送った内容は，編集画面のログインの仲立ち（Cloudflare Worker）が受け取り，研究室の編集画面で読む
// ロボット対策に Cloudflare Turnstile を使う（下の setupTurnstile）
function setupContactForm() {
  const form = document.getElementById("contact-form");
  if (!form) return;
  const fieldset = form.querySelector("fieldset");
  const button = form.querySelector("button[type=submit]");
  const status = document.getElementById("cf-status");
  const captchaStatus = document.getElementById("cf-captcha-status");
  const shownAt = Date.now();
  const t = (ja, en) => (isEnglish() ? en : ja);
  const FIELDS = [
    ["name", "お名前を書いてください．", "Please enter your name."],
    ["email", "返信先のメールアドレスを書いてください．", "Please enter your email address."],
    ["subject", "件名を書いてください．", "Please enter a subject."],
    ["message", "お問い合わせ内容を書いてください．", "Please enter your message."],
  ];
  const MAIL_HINT = ["上のメールアドレスへお送りください．", "send it to the email address above."];

  // 手元（localhost）では手元の Worker に送る．?endpoint= で送り先を，?turnstile= でテスト用キーを選べる
  // 公開サイトでは無視する（よそのページのリンクから送り先を変えられないようにするため）
  const params = new URLSearchParams(location.search);
  const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);
  const endpoint = isLocal ? params.get("endpoint") || `http://${location.hostname}:8787/contact` : form.dataset.endpoint;
  const sitekey = isLocal ? TURNSTILE_TEST_KEYS[params.get("turnstile")] || TURNSTILE_TEST_KEYS.pass : form.dataset.sitekey;

  const setStatus = (text, kind) => {
    status.textContent = text;
    status.className = `form-status${kind ? ` is-${kind}` : ""}`;
  };
  const clearError = (input) => {
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
    document.getElementById(`${input.id}-error`)?.remove();
  };
  const showError = (input, text) => {
    clearError(input);
    const p = document.createElement("p");
    p.className = "form-error";
    p.id = `${input.id}-error`;
    p.textContent = text;
    input.after(p);
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", p.id);
  };
  form.querySelectorAll("input, textarea").forEach((el) => el.addEventListener("input", () => clearError(el)));

  // 確認欄の困りごとを知らせる．直ったら，その知らせだけを消す（送信の結果の知らせは消さない）
  const CAPTCHA_TROUBLE = {
    load: ["ロボットではないことの確認を読み込めませんでした．ページを再読み込みするか，", "The verification could not be loaded. Please reload the page or "],
    error: ["ロボットではないことの確認でエラーが起きました．少し待つか，ページを再読み込みしてください．うまくいかないときは，", "Verification failed. Please wait a moment or reload the page. If it still does not work, "],
  };
  const captcha = setupTurnstile(document.getElementById("cf-captcha"), sitekey, (trouble) => {
    if (trouble) {
      const [ja, en] = CAPTCHA_TROUBLE[trouble];
      captchaStatus.textContent = t(ja + MAIL_HINT[0], en + MAIL_HINT[1]);
    } else {
      captchaStatus.textContent = "";
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    // 書いていない欄を，その欄のすぐ下に知らせる
    let first = null;
    for (const [name, ja, en] of FIELDS) {
      const input = form.elements[name];
      const value = input.value.trim();
      const bad = !value || (name === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
      if (bad) {
        showError(input, name === "email" && value ? t("メールアドレスの形が正しくありません（例：name@example.com）．", "Please check the email address (e.g. name@example.com).") : t(ja, en));
        first ||= input;
      } else clearError(input);
    }
    if (first) return first.focus();

    // ロボットではないことの確認（Turnstile）が済むまでは送らない
    const token = captcha.token();
    if (!token) {
      const [ja, en] = captcha.broken()
        ? CAPTCHA_TROUBLE.load
        : ["ロボットではないことの確認が終わっていません．送信ボタンの上の確認が済んでから，もう一度押してください．うまくいかないときは，", "Verification is not complete yet. Please wait for the check above the Send button, then press Send again. If it does not work, "];
      captchaStatus.textContent = t(ja + MAIL_HINT[0], en + MAIL_HINT[1]);
      return;
    }

    const body = Object.fromEntries(["name", "email", "subject", "message", "website"].map((k) => [k, form.elements[k].value.trim()]));
    body.elapsed = Date.now() - shownAt;
    body.lang = currentLang();
    body.page = location.pathname;
    body.token = token;
    setStatus("");
    fieldset.disabled = true;
    const label = button.innerHTML;
    button.textContent = t("送信しています…", "Sending…");
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        form.reset();
        setStatus(t("送信しました．お問い合わせありがとうございます．内容を確かめて，入力されたメールアドレスに返信します．\n※数日かかることがあります", "Your message has been sent. Thank you. We will reply to the email address you entered.\n* It may take a few days."), "ok");
      } else if (data.error === "daily_limit") {
        // サイト全体の1日の受付件数の上限に達した（日本時間の9時に再開する）
        setStatus(t("申し訳ありません．今日のお問い合わせの受け付けは終わりました．日本時間の9時に再開します．お急ぎの場合は，" + MAIL_HINT[0], "Sorry, we have reached today's limit for online enquiries. The form will reopen at 9:00 JST. If your enquiry is urgent, please " + MAIL_HINT[1]), "error");
      } else if (res.status === 429) {
        setStatus(t("続けて送られました．1分ほどたってから，もう一度送ってください．うまくいかないときは，" + MAIL_HINT[0], "Please wait about a minute before sending again. If it still does not work, please " + MAIL_HINT[1]), "error");
      } else if (data.error === "captcha") {
        setStatus(t("ロボットではないことの確認ができませんでした．送信ボタンの上の確認がもう一度済んでから，送り直してください．うまくいかないときは，" + MAIL_HINT[0], "Verification failed. Please wait for the check above the Send button to finish again, then resend. If it does not work, " + MAIL_HINT[1]), "error");
      } else if (data.error === "invalid" && Array.isArray(data.fields)) {
        // 送った後に見つかった入力の問題（長すぎる・使えない文字が入っているなど）を，その欄の下に知らせる
        let first = null;
        for (const name of data.fields) {
          const input = form.elements[name];
          if (!input) continue;
          showError(input, name === "email" ? t("メールアドレスを確かめてください（例：name@example.com）．", "Please check the email address (e.g. name@example.com).") : t("この欄を確かめてください（長すぎるか，使えない文字が入っています）．", "Please check this field (it may be too long or contain characters that cannot be used)."));
          first ||= input;
        }
        setStatus(t("入力を確かめてください．", "Please check your entries."), "error");
        first?.focus();
      } else {
        throw new Error(String(res.status));
      }
    } catch {
      setStatus(t("送信できませんでした．お手数ですが，" + MAIL_HINT[0], "Your message could not be sent. Please " + MAIL_HINT[1]), "error");
    } finally {
      fieldset.disabled = false;
      button.innerHTML = label;
      // 通信が切れた場合もトークンが使われている可能性があるので，毎回確認をやり直す
      captcha.reset();
    }
  });

  // 入力欄は HTML では使えない（disabled）ようにしてある．送る処理の準備ができたここで，はじめて使えるようにする
  // （JavaScript が動かないときは，入力も送信もできない．内容が URL に付いて送られることもない）
  fieldset.disabled = false;
}

// ===== ロボット対策（Cloudflare Turnstile） =====
// お問い合わせフォームの「ロボットではないこと」の確認欄を出す．モード（Managed）は Cloudflare のウィジェットの設定で選ぶ
// 合格すると token() が合格の印（トークン）を返す．トークンは約5分で切れ，1回しか使えない（Worker の /contact で確かめる）
// onTrouble("load" | "error") で困りごとを，onTrouble(null) で直ったことを知らせる
// テスト用のキー：https://developers.cloudflare.com/turnstile/troubleshooting/testing/
const TURNSTILE_TEST_KEYS = {
  pass: "1x00000000000000000000AA", // 必ず合格する
  fail: "2x00000000000000000000AB", // 必ず不合格になる
  interactive: "3x00000000000000000000FF", // 必ずチェックボックスを押させる
};
const TURNSTILE_LOAD_TIMEOUT = 15000;

function setupTurnstile(box, sitekey, onTrouble) {
  let widgetId = null;
  let token = "";
  let broken = false;
  const clear = () => {
    token = "";
  };

  const render = () => {
    if (!window.turnstile || !box) return;
    if (widgetId !== null) window.turnstile.remove(widgetId);
    clear();
    widgetId = window.turnstile.render(box, {
      sitekey,
      action: "contact",
      size: "flexible",
      language: currentLang(),
      callback: (t) => {
        token = t;
        onTrouble(null);
      },
      // 期限切れ・時間切れは Turnstile が自動でやり直すので，手元のトークンを捨てるだけ
      "expired-callback": clear,
      "timeout-callback": clear,
      "error-callback": () => {
        clear();
        onTrouble("error");
      },
    });
  };

  const fail = () => {
    if (window.turnstile || broken) return;
    broken = true;
    if (box) box.hidden = true;
    onTrouble("load");
  };

  if (box && sitekey) {
    window.onTurnstileLoad = () => {
      if (broken) {
        // 遅れて読み込めたときは，確認欄を出し直す
        broken = false;
        box.hidden = false;
        onTrouble(null);
      }
      render();
    };
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad";
    script.async = true;
    script.onerror = fail;
    document.head.append(script);
    setTimeout(fail, TURNSTILE_LOAD_TIMEOUT);
    // 言語を切り替えたら，確認欄もその言語で出し直す
    document.addEventListener("langchange", render);
  } else {
    broken = true;
  }

  return {
    token: () => token,
    broken: () => broken,
    reset: () => {
      clear();
      if (window.turnstile && widgetId !== null) {
        try {
          window.turnstile.reset(widgetId);
        } catch {
          onTrouble("error");
        }
      }
    },
  };
}
