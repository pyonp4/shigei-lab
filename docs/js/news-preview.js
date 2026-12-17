// ニュースのプレビュー（news-preview.html）
// Pages CMS に書くソース（タイトルと本文の Markdown）を，サイトでの見え方にして右側に表示する
// 本文の変換は scripts/build-news.mjs の renderBody と同じ規則にそろえている（どちらかを変えたら，もう一方も変える）
//  - 使ってよいタグだけを残す / h1→h2，h4→h3
//  - 表は情報の表（info-table）にし，各行の1列目を項目（th）にする．1行目（見出し行）も普通の行として扱い，空の行は消す
//  - 画像だけの段落は横幅いっぱいの写真（figure）にする
//  - 外部リンクは新しいタブで開く．日本語は「、」「。」を「，」「．」に直す
// 書いた内容はこのブラウザ（localStorage）にだけ残す
document.addEventListener("DOMContentLoaded", () => {
  const root = document.querySelector(".news-preview");
  if (!root) return;

  const fields = {
    title_ja: document.getElementById("pv-title-ja"),
    body_ja: document.getElementById("pv-body-ja"),
    title_en: document.getElementById("pv-title-en"),
    body_en: document.getElementById("pv-body-en"),
  };
  const listEl = document.querySelector('[data-preview="list"]');
  const titleEl = document.querySelector('[data-preview="title"]');
  const bodyEl = document.querySelector('[data-preview="body"]');
  const warningsEl = document.querySelector(".news-preview__warnings");
  const langButtons = root.querySelectorAll("[data-preview-lang]");
  const STORE = "newsPreview";

  const ALLOWED_TAGS = ["p", "br", "strong", "b", "em", "i", "a", "ul", "ol", "li", "h1", "h2", "h3", "h4", "blockquote", "u", "s", "del", "mark", "code",
    "table", "thead", "tbody", "tr", "th", "td", "img"];
  const NEW_TAB = { ja: "（新しいタブで開きます）", en: "(opens in a new tab)" };

  let lang = "ja";

  // 書いた内容を読み戻す（保存できない環境では空のまま）
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
    Object.keys(fields).forEach((k) => {
      if (typeof saved[k] === "string") fields[k].value = saved[k];
    });
    if (saved.lang === "en") lang = "en";
  } catch (e) {
    // 何もしない
  }

  // 別の名前のタグに置き換える（中身はそのまま）
  const rename = (el, tag) => {
    const next = document.createElement(tag);
    while (el.firstChild) next.appendChild(el.firstChild);
    el.replaceWith(next);
    return next;
  };

  const renderBody = (markdown, lang, warnings) => {
    if (!window.marked || !window.DOMPurify) {
      warnings.push("変換用のプログラムを読み込めませんでした．インターネットにつながっているか確かめて，開き直してください．");
      return "";
    }
    const raw = window.marked.parse(markdown, { gfm: true, breaks: false });
    const clean = window.DOMPurify.sanitize(raw, {
      ALLOWED_TAGS,
      ALLOWED_ATTR: ["href", "src", "alt"],
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
    });
    const box = document.createElement("div");
    box.innerHTML = clean;

    box.querySelectorAll("b").forEach((el) => rename(el, "strong"));
    box.querySelectorAll("i").forEach((el) => rename(el, "em"));
    box.querySelectorAll("h1").forEach((el) => rename(el, "h2"));
    box.querySelectorAll("h4").forEach((el) => rename(el, "h3"));

    if (lang === "ja") {
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      let found = false;
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (/[、。]/.test(node.data)) found = true;
        node.data = node.data.replace(/、/g, "，").replace(/。/g, "．");
      }
      if (found) warnings.push("「、」「。」は，サイトでは「，」「．」に自動で直ります（このままで大丈夫です）．");
    }

    box.querySelectorAll("a").forEach((a) => {
      const href = a.getAttribute("href") || "";
      if (/^https?:\/\//i.test(href)) {
        a.className = "ext-link";
        a.target = "_blank";
        a.rel = "noopener";
        const span = document.createElement("span");
        span.className = "visually-hidden";
        span.textContent = NEW_TAB[lang];
        a.appendChild(span);
      }
    });

    box.querySelectorAll("table").forEach((table) => {
      const next = document.createElement("table");
      next.className = "info-table";
      const tbody = document.createElement("tbody");
      next.appendChild(tbody);
      table.querySelectorAll("tr").forEach((tr) => {
        const cells = Array.from(tr.children).filter((c) => c.matches("th,td"));
        if (!cells.some((c) => c.innerHTML.trim() !== "")) return;
        const row = document.createElement("tr");
        cells.forEach((c, i) => {
          const cell = document.createElement(i === 0 ? "th" : "td");
          if (i === 0) cell.scope = "row";
          cell.innerHTML = c.innerHTML.trim();
          row.appendChild(cell);
        });
        tbody.appendChild(row);
      });
      table.replaceWith(next);
    });

    box.querySelectorAll("img").forEach((img) => {
      const src = (img.getAttribute("src") || "").replace(/^\/+/, "").replace(/^docs\//, "");
      img.setAttribute("src", src);
      const label = lang === "ja" ? "日本語" : "英語";
      if (!(img.getAttribute("alt") || "").trim()) {
        warnings.push(`本文（${label}）の画像（${src}）に説明がありません．![何が写っているか](${src || "images/news/ファイル名.jpg"}) のように書いてください（保存するとエラーになります）．`);
      }
      if (/^https?:\/\//i.test(src)) {
        warnings.push(`画像（${src}）はサイトの外の画像です．Pages CMS の「Media」からアップロードしてください（保存するとエラーになります）．`);
      }
      // 画像だけの段落は，写真（figure）にする
      const p = img.parentElement;
      if (p && p.tagName === "P" && Array.from(p.childNodes).every((n) => n === img || (n.nodeType === 3 && !n.data.trim()))) {
        const figure = document.createElement("figure");
        figure.appendChild(img);
        p.replaceWith(figure);
      }
    });

    box.querySelectorAll("p").forEach((p) => {
      if (!p.textContent.trim() && !p.querySelector("img")) p.remove();
    });
    return box.innerHTML;
  };

  const render = () => {
    const warnings = [];
    const title = fields[`title_${lang}`].value.trim();
    const body = fields[`body_${lang}`].value;

    // 一覧での見え方（main.js の newsItemElement を使う）．サイトの JA/EN 切り替えの影響を受けないよう data-en は外す
    listEl.replaceChildren();
    if (title) {
      const today = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      const item = newsItemElement({
        id: "preview",
        date: `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`,
        category: "news",
        title_ja: title.replace(/\s*\n\s*/g, lang === "ja" ? "" : " "),
        detail: body.trim() ? {} : undefined,
      });
      item.querySelectorAll("[data-en]").forEach((el) => el.removeAttribute("data-en"));
      item.querySelectorAll("a").forEach((a) => {
        if (!a.classList.contains("ext-link")) a.removeAttribute("href"); // 詳細ページへのリンクは，プレビューでは押せないようにする
      });
      listEl.appendChild(item);
    }

    titleEl.textContent = plainTitle(lang === "ja" ? toSitePunctuation(title) : title) || "（タイトル）";
    bodyEl.innerHTML = body.trim() ? renderBody(body, lang, warnings) : "";
    if (!body.trim()) {
      bodyEl.innerHTML = '<p class="news-preview__empty">本文が空です．本文を書かなければ，詳細ページは作られません（一覧のタイトルはリンクになりません）．</p>';
    }

    // 画像が見つからないときは，読み込みに失敗した時点で知らせる
    bodyEl.querySelectorAll("img").forEach((img) => {
      img.addEventListener("error", () => {
        addWarning(`画像（${img.getAttribute("src")}）が見つかりません．Pages CMS の「Media」でアップロードしたファイル名と同じか確かめてください（保存するとエラーになります）．`);
      }, { once: true });
    });

    warningsEl.replaceChildren();
    warnings.forEach(addWarning);

    try {
      const data = { lang };
      Object.keys(fields).forEach((k) => (data[k] = fields[k].value));
      localStorage.setItem(STORE, JSON.stringify(data));
    } catch (e) {
      // 保存できない環境では，このページを開いている間だけ使える
    }
  };

  function addWarning(text) {
    const li = document.createElement("li");
    li.textContent = text;
    warningsEl.appendChild(li);
  }

  const setLang = (next) => {
    lang = next;
    langButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.previewLang === lang)));
    root.querySelectorAll("[data-preview-fields]").forEach((el) => {
      el.hidden = el.dataset.previewFields !== lang;
    });
    render();
  };

  langButtons.forEach((b) => b.addEventListener("click", () => setLang(b.dataset.previewLang)));

  let timer = 0;
  Object.values(fields).forEach((el) =>
    el.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(render, 200);
    })
  );

  setLang(lang);
});
