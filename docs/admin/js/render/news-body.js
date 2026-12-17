// ニュースの詳細ページの本文（Markdown）を，サイトに出る HTML にする（編集画面のプレビュー用）
// 規則は scripts/build-news.mjs の renderBody と同じ（どちらかを変えたら，もう一方も変える）．docs/js/news-preview.js とも同じ
//  - 使ってよいタグだけを残す / h1→h2，h4→h3，b→strong，i→em
//  - 表は情報の表（info-table）にし，各行の1列目を項目（th）にする．空の行は消す
//  - 画像だけの段落は横幅いっぱいの写真（figure）にする
//  - 外部リンクは新しいタブで開く．日本語は「、」「。」を「，」「．」に直す
// warnings には，保存するとエラーになること・知っておくとよいことを入れる

const ALLOWED_TAGS = ["p", "br", "strong", "b", "em", "i", "a", "ul", "ol", "li", "h1", "h2", "h3", "h4", "blockquote", "u", "s", "del", "mark", "code",
  "table", "thead", "tbody", "tr", "th", "td", "img"];
const NEW_TAB = { ja: "（新しいタブで開きます）", en: "(opens in a new tab)" };

let ready;
export function loadMarkdownLibs() {
  const load = (file) =>
    new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = new URL(`../../vendor/${file}`, import.meta.url).href;
      s.onload = resolve;
      s.onerror = () => reject(new Error("本文を変換する道具を読み込めませんでした"));
      document.head.append(s);
    });
  ready ||= Promise.all([load("marked.min.js"), load("purify.min.js")]);
  return ready;
}

const rename = (el, tag) => {
  const next = document.createElement(tag);
  while (el.firstChild) next.appendChild(el.firstChild);
  el.replaceWith(next);
  return next;
};

// srcMap：まだ保存していない写真の場所 → 表示用の data URL
export function renderNewsBody(markdown, lang, { warnings = [], errors = [], srcMap = new Map() } = {}) {
  const label = lang === "ja" ? "日本語" : "英語";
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
    img.setAttribute("src", srcMap.get(src) || src);
    if (!(img.getAttribute("alt") || "").trim()) errors.push(`本文（${label}）の写真（${src}）に説明がありません．写真の説明（何が写っているか）を書いてください．`);
    if (/^https?:\/\//i.test(src)) errors.push(`本文（${label}）の写真（${src}）はサイトの外の写真です．「写真」ボタンからアップロードしてください．`);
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
}
