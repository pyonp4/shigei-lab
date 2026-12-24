// 研究ページの本文（Markdown）を，サイトに出る HTML にする（編集画面の見え方と，保存前の確認用）
// 規則は scripts/build-research.mjs の renderBody と同じ（どちらかを変えたら，もう一方も変える）
//  - 使ってよいタグ・属性だけか確かめる（render/research.js の checkBodyElement．ほかのものがあれば errors に入れる）
//  - h1→h2，h4→h3，b→strong，i→em．「**太字：**説明」のように太字にならずに残った **…** も太字にする
//  - <div class="point-list"> で囲んだ箇条書きは，枠線の付いた箇条書きにする
//  - 箇条書きの1項目が <span lang="en"> だけのときは，項目に lang="en" を付ける
//  - 画像だけの段落は図（figure）にし，画像の title を図の説明（figcaption）にする
//  - 表は情報の表（info-table）にする．外部リンクは新しいタブで開く．日本語は「、」「。」を「，」「．」に直す
// 画像の縦横の大きさは，サイトを作るとき（build）に付ける（ここでは付けない）
import { BODY_TAGS, BODY_ATTRS, LEFT_BOLD, checkBodyElement, bodyImageSrc } from "./research.js";

export { loadMarkdownLibs } from "./news-body.js";

const NEW_TAB = { ja: "（新しいタブで開きます）", en: "(opens in a new tab)" };
const ATTRS = [...new Set(Object.values(BODY_ATTRS).flat())];

const rename = (el, tag) => {
  const next = el.ownerDocument.createElement(tag);
  for (const a of el.attributes) next.setAttribute(a.name, a.value);
  while (el.firstChild) next.appendChild(el.firstChild);
  el.replaceWith(next);
  return next;
};
const onlyChild = (el) => [...el.childNodes].filter((n) => !(n.nodeType === 3 && !n.data.trim()));

// srcMap：まだ保存していない写真の場所 → 表示用の data URL
export function renderResearchBody(markdown, lang, { warnings = [], errors = [], srcMap = new Map() } = {}) {
  const label = `本文（${lang === "ja" ? "日本語" : "英語"}）`;
  const raw = window.marked.parse(markdown, { gfm: true, breaks: false });

  // 使ってはいけない書き方がないか確かめる（DOMParser の中では <script> も画像も動かない）
  const doc = new DOMParser().parseFromString(`<body>${raw}</body>`, "text/html");
  doc.body.querySelectorAll("*").forEach((el) => {
    const attrs = Object.fromEntries([...el.attributes].map((a) => [a.name, a.value]));
    for (const p of checkBodyElement(el.localName, attrs)) if (!errors.includes(`${label}：${p}`)) errors.push(`${label}：${p}`);
  });

  const clean = window.DOMPurify.sanitize(raw, {
    ALLOWED_TAGS: BODY_TAGS,
    ALLOWED_ATTR: ATTRS,
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
  });
  // プレビューに渡すまで画像を admin/ から読み込まないよう，画面とは別の文書で整形する．
  const box = doc.createElement("div");
  box.innerHTML = clean;

  box.querySelectorAll("b").forEach((el) => rename(el, "strong"));
  box.querySelectorAll("i").forEach((el) => rename(el, "em"));
  box.querySelectorAll("h1").forEach((el) => rename(el, "h2"));
  box.querySelectorAll("h4").forEach((el) => rename(el, "h3"));

  box.querySelectorAll("div.point-list").forEach((div) => {
    const kids = onlyChild(div);
    if (kids.length !== 1 || !["UL", "OL"].includes(kids[0].nodeName)) {
      errors.push(`${label}：<div class="point-list"> の中には，箇条書きを1つだけ書いてください（前後に空行を入れる）`);
      return;
    }
    kids[0].classList.add("point-list");
    div.replaceWith(kids[0]);
  });

  // 太字にならずに残った **…** を太字にする（コードの中はそのまま）
  const texts = [];
  const walker0 = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  while (walker0.nextNode()) if (!walker0.currentNode.parentElement.closest("code")) texts.push(walker0.currentNode);
  texts.forEach((node) => {
    LEFT_BOLD.lastIndex = 0;
    if (!LEFT_BOLD.test(node.data)) return;
    LEFT_BOLD.lastIndex = 0;
    const span = doc.createElement("span");
    span.textContent = node.data;
    span.innerHTML = span.innerHTML.replace(LEFT_BOLD, "<strong>$1</strong>");
    node.replaceWith(...span.childNodes);
  });
  LEFT_BOLD.lastIndex = 0;

  box.querySelectorAll("li").forEach((li) => {
    const kids = onlyChild(li);
    if (kids.length === 1 && kids[0].nodeName === "SPAN" && kids[0].getAttribute("lang") === "en" && !kids[0].getAttribute("class")) {
      li.setAttribute("lang", "en");
      li.innerHTML = kids[0].innerHTML;
    }
  });

  box.querySelectorAll("img").forEach((img) => {
    const src = bodyImageSrc(img.getAttribute("src"));
    const alt = (img.getAttribute("alt") || "").trim();
    const caption = (img.getAttribute("title") || "").trim();
    if (!alt) errors.push(`${label}：画像（${src}）に説明を書いてください（画面を読み上げて使う人のため）`);
    img.removeAttribute("title");
    img.setAttribute("src", srcMap.get(src) || src);
    const p = img.parentElement;
    if (p && p.nodeName === "P" && onlyChild(p).length === 1) {
      const fig = doc.createElement("figure");
      fig.appendChild(img);
      if (caption) {
        const cap = doc.createElement("figcaption");
        cap.textContent = caption;
        fig.appendChild(cap);
      }
      p.replaceWith(fig);
    }
  });

  box.querySelectorAll("table").forEach((table) => {
    const next = doc.createElement("table");
    next.className = "info-table";
    const tbody = doc.createElement("tbody");
    next.appendChild(tbody);
    table.querySelectorAll("tr").forEach((tr) => {
      const cells = [...tr.children].filter((c) => c.nodeName === "TH" || c.nodeName === "TD");
      if (!cells.some((c) => c.innerHTML.trim())) return;
      const row = doc.createElement("tr");
      cells.forEach((c, i) => {
        const cell = doc.createElement(i === 0 ? "th" : "td");
        if (i === 0) cell.setAttribute("scope", "row");
        cell.innerHTML = c.innerHTML.trim();
        row.appendChild(cell);
      });
      tbody.appendChild(row);
    });
    table.replaceWith(next);
  });

  box.querySelectorAll("a").forEach((a) => {
    if (/^https?:\/\//i.test(a.getAttribute("href") || "")) {
      a.className = "ext-link";
      a.target = "_blank";
      a.rel = "noopener";
      const span = doc.createElement("span");
      span.className = "visually-hidden";
      span.textContent = NEW_TAB[lang];
      a.appendChild(span);
    }
  });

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

  box.querySelectorAll("p").forEach((p) => {
    if (!p.textContent.trim() && !p.querySelector("img")) p.remove();
  });
  return box.innerHTML.trim();
}
