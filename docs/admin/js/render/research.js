// 研究紹介（content/research/*.md）のデータの確かめ方と，自動で作る部分の HTML
// サイトを作り直すとき（scripts/build-research.mjs）と，編集画面（docs/admin/）の両方で使う

export const str = (v) => (v === undefined || v === null ? "" : String(v).trim());
export const toSitePunctuation = (text) => String(text).replace(/、/g, "，").replace(/。/g, "．");
export const esc = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// data-en は表示のときに HTML として読まれるので，2回エスケープする
const en = (text) => ` data-en="${esc(esc(text))}"`;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// 分野のキーはページ内リンクの id にも使う．
export function parseCategories(text) {
  const categories = JSON.parse(text);
  if (!isRecord(categories) || !categories.vision) throw new Error("分野の設定に vision がありません");
  const names = new Set();
  for (const [id, cat] of Object.entries(categories)) {
    if (!/^[a-z][a-z0-9-]*$/.test(id) || !isRecord(cat) ||
        !["ja", "en", "tag"].every((k) => typeof cat[k] === "string" && cat[k].trim())) {
      throw new Error(`分野「${id}」の設定を確認してください`);
    }
    if (names.has(cat.ja.trim())) throw new Error(`分野「${cat.ja}」が重複しています`);
    names.add(cat.ja.trim());
  }
  return categories;
}

// 研究1件のデータ（ファイルの --- の中身）を確かめて，ページを作るための形にする．問題は errors に入れる
//   d：ファイルの --- の中身，file：ファイル名，where：エラーに出す場所
export function normalizeResearch(d, file, where, errors, categories) {
  const data = isRecord(d) ? d : {};
  if (!isRecord(d)) errors.push(`${where}: front matter は項目名と値の組み合わせで書いてください`);
  const card = isRecord(data.card) ? data.card : {};
  // 文字列が必須の項目
  const need = (value, field) => {
    if (typeof value !== "string" || !value.trim()) {
      errors.push(`${where}: ${field} は空でない文字列にしてください`);
      return "";
    }
    return value.trim();
  };
  // 書かなくてもよい文字列の項目
  const opt = (value, field) => {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string") {
      errors.push(`${where}: ${field} は文字列にしてください`);
      return "";
    }
    return value.trim();
  };
  const r = {
    file,
    path: `content/research/${file}`,
    page: need(data.page, "page"),
    order: data.order,
    hidden: data.hidden,
    category: str(data.category),
    tag_ja: toSitePunctuation(need(data.tag_ja, "tag_ja")),
    tag_en: need(data.tag_en, "tag_en"),
    title_ja: toSitePunctuation(need(data.title_ja, "title_ja")),
    title_en: need(data.title_en, "title_en"),
    researcher_ja: need(data.researcher_ja, "researcher_ja"),
    researcher_en: need(data.researcher_en, "researcher_en"),
    // 研究ページの中身（#94）
    subtitle_en: opt(data.subtitle_en, "subtitle_en"),
    short_ja: toSitePunctuation(opt(data.short_ja, "short_ja")),
    short_en: opt(data.short_en, "short_en"),
    description: toSitePunctuation(opt(data.description, "description")),
    lead_ja: toSitePunctuation(need(data.lead_ja, "lead_ja")),
    lead_en: need(data.lead_en, "lead_en"),
    keywords_ja: toSitePunctuation(opt(data.keywords_ja, "keywords_ja")),
    keywords_en: opt(data.keywords_en, "keywords_en"),
    body_ja: need(data.body_ja, "body_ja"),
    body_en: opt(data.body_en, "body_en"),
    card: {},
  };
  if (r.page && !/^[\w-]+\.html$/.test(r.page)) errors.push(`${where}: page は HTML のファイル名にしてください`);
  if (!Number.isSafeInteger(r.order) || r.order < 1) errors.push(`${where}: order は正の整数にしてください`);
  if (typeof r.hidden !== "boolean") errors.push(`${where}: hidden は true または false にしてください`);
  if (!Object.hasOwn(categories, r.category)) errors.push(`${where}: category は ${Object.keys(categories).join("・")} から選んでください`);

  if (!isRecord(data.card)) {
    errors.push(`${where}: card の項目がありません`);
    return r;
  }
  r.card = {
    image: need(card.image, "card.image"),
    title_ja: toSitePunctuation(need(card.title_ja, "card.title_ja")),
    title_en: need(card.title_en, "card.title_en"),
    summary_ja: toSitePunctuation(need(card.summary_ja, "card.summary_ja")),
    summary_en: need(card.summary_en, "card.summary_en"),
  };
  // 書いていないときに代わりに使うもの
  r.short_ja ||= r.card.title_ja;
  r.short_en ||= r.card.title_en;
  r.description ||= r.card.summary_ja;
  const image = r.card.image;
  if (image && (!image.startsWith("images/") || image.includes("\\") || image.split("/").some((part) => part === "" || part === "." || part === ".."))) {
    errors.push(`${where}: card.image は images/ から始まる画像のパスにしてください`);
  }
  return r;
}

// 研究紹介ページ・「他の研究」に出す研究（hidden でないもの）を order の順に
export const visibleResearch = (list) =>
  list.filter((r) => r.hidden !== true).sort((a, b) => a.order - b.order || a.page.localeCompare(b.page));

// 各研究ページの「他の研究」の1件（行の配列）
export const sideItem = (r) => [
  "<li>",
  `  <a href="${esc(r.page)}">`,
  `    <span class="research-side__tag"${en(r.tag_en)}>${esc(r.tag_ja)}</span>`,
  `    <span${en(r.title_en)}>${esc(r.title_ja)}</span>`,
  "  </a>",
  "</li>",
];

// 研究紹介ページの1つの分野のカード一覧（研究がなければ「準備中」）．list は visibleResearch の結果
//   カードの画像の縦横の大きさは r.card.width・r.card.height（わからなければ付けない）
export function renderCards(list, category, categories) {
  const items = list.filter((r) => r.category === category);
  if (!items.length) {
    return [
      `<div class="notice">`,
      `  <p data-en="Research introductions in this area are coming soon.">この分野の研究紹介は準備中です．</p>`,
      `</div>`,
    ].join("\n");
  }
  const tag = esc(categories[category].tag);
  const size = (c) => (c.width && c.height ? ` width="${c.width}" height="${c.height}"` : "");
  return [
    `<div class="card-grid card-grid--3">`,
    ...items.flatMap((r) => [
      `  <a class="card" href="${esc(r.page)}">`,
      `    <img class="card-img" src="${esc(r.card.image)}"${size(r.card)} alt="">`,
      `    <div class="card-body">`,
      `      <span class="card-tag">${tag}</span>`,
      `      <h3${en(r.card.title_en)}>${esc(r.card.title_ja)}</h3>`,
      `      <p${en(r.card.summary_en)}>${esc(r.card.summary_ja)}</p>`,
      `      <span class="card-more" data-en="Read more →">詳しく見る →</span>`,
      `    </div>`,
      `  </a>`,
    ]),
    `</div>`,
  ].join("\n");
}

// 編集画面で使う研究の一覧（docs/data/research.json）．非表示のものも含めて order の順
export const researchList = (list) =>
  [...list]
    .sort((a, b) => a.order - b.order || a.page.localeCompare(b.page))
    .map((r) => ({ page: r.page, title_ja: r.title_ja, title_en: r.title_en, category: r.category, order: r.order, hidden: r.hidden }));

// ===== 研究ページの本文（Markdown）=====
// 本文は Markdown で書く．Markdown で書けない次の部分だけ，決まった HTML を書いてよい（ほかの HTML はエラーにする）
//   <div class="point-list">（空行）箇条書き（空行）</div> … 枠線の付いた箇条書き（中の箇条書きに point-list が付く）
//   <ul class="point-list">・<ol class="point-list"> … 同じもの（HTML で書くとき）
//   <div class="lead-box"> … 冒頭の要約と同じ紺色の枠
//   <figure>・<figcaption>・<img> … 図と図の説明（Markdown の ![説明](images/research1/fig1.png "図の説明") でも書ける）
//   lang="en"（<span>・<p>・<li>）… 日本語の本文の中の英語の文（研究業績の英語の文献など）
//   <span class="nowrap"> … 途中で改行しない文字
// 確かめ方は build（scripts/build-research.mjs）と編集画面（render/research-body.js）で同じ
export const BODY_TAGS = ["p", "br", "strong", "b", "em", "i", "u", "s", "del", "mark", "code", "a", "ul", "ol", "li",
  "h1", "h2", "h3", "h4", "blockquote", "table", "thead", "tbody", "tr", "th", "td", "figure", "figcaption", "img", "div", "span", "sup", "sub"];
// タグごとに使ってよい属性（class と lang は下の BODY_CLASSES・BODY_LANG で確かめる）
export const BODY_ATTRS = {
  a: ["href", "title"],
  img: ["src", "alt", "title", "width", "height"],
  ol: ["start", "class"],
  ul: ["class"],
  div: ["class"],
  span: ["class", "lang"],
  p: ["lang"],
  li: ["lang"],
  th: ["align"],
  td: ["align"],
};
export const BODY_CLASSES = { ul: ["point-list"], ol: ["point-list"], div: ["point-list", "lead-box"], span: ["nowrap"] };
// 図の画像は images/research…/ の中のものだけ
export const BODY_IMAGE = /^images\/research[\w-]*\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:png|jpe?g|gif|webp|svg)$/i;
export const isSafeHref = (href) => /^(https?:\/\/|mailto:)\S+$/i.test(href) || /^([\w-]+\.html)?(#[\w-]*)?$/.test(href) && href !== "";
// Markdown の決まりでは「**太字：**説明」のように記号のすぐ後で太字を終えると太字にならないので，残った ** の組も太字にする
export const LEFT_BOLD = /\*\*(?=\S)([^*\n]*?\S)\*\*/g;
// 本文の画像の場所をそろえる（先頭の / や docs/ を外す）
export const bodyImageSrc = (src) => String(src || "").trim().replace(/^\/+/, "").replace(/^docs\//, "");

// 1つの要素を確かめて，問題があれば説明の配列を返す（tag：小文字のタグ名，attrs：{ 属性名: 値 }）
export function checkBodyElement(tag, attrs) {
  const problems = [];
  if (!BODY_TAGS.includes(tag)) return [`<${tag}> は使えません`];
  const allowed = BODY_ATTRS[tag] || [];
  for (const [name, value] of Object.entries(attrs)) {
    const v = String(value);
    const bad = () => problems.push(`<${tag}> の ${name}="${v}" は使えません`);
    if (!allowed.includes(name)) bad();
    else if (name === "class") {
      if (!(BODY_CLASSES[tag] || []).includes(v.trim())) bad();
    } else if (name === "lang") {
      if (v !== "en") bad();
    } else if (name === "href") {
      if (!isSafeHref(v.trim())) problems.push(`リンク先（${v}）は https:// から始まる URL か research1.html のようなファイル名にしてください`);
    } else if (name === "src") {
      const src = bodyImageSrc(v);
      if (!BODY_IMAGE.test(src) || src.split("/").includes(".."))
        problems.push(`画像（${v}）は images/research… の中の画像にしてください（編集画面からアップロードできます）`);
    } else if (name === "start" || name === "width" || name === "height") {
      if (!/^\d+$/.test(v)) bad();
    } else if (name === "align") {
      if (!["left", "right", "center"].includes(v)) bad();
    }
  }
  if (tag === "div" && !attrs.class) problems.push(`<div> は class="point-list" か class="lead-box" を付けて使ってください`);
  return problems;
}

// 研究ページの本文の欄（冒頭の要約・キーワード・本文）の HTML．bodyJa・bodyEn は本文を HTML にしたもの
// 英語の本文は，本文全体を包む <div class="research-body"> の data-en に入れ，言語の切り替えでまるごと入れ替える（js/main.js）
export function renderArticle(r, bodyJa, bodyEn) {
  const lines = [`<div class="lead-box"${en(r.lead_en)}>${esc(r.lead_ja)}</div>`, ""];
  if (r.keywords_ja || r.keywords_en) {
    const ja = r.keywords_ja || r.keywords_en;
    const enText = `<strong>Keywords:</strong><br>${esc(r.keywords_en || ja)}`;
    lines.push(`<p data-en="${esc(enText)}"><strong>キーワード：</strong><br>${esc(ja)}</p>`, "");
  }
  lines.push(`<div class="research-body" data-en="${esc(bodyEn || bodyJa).replace(/\n/g, "&#10;")}">`, ...bodyJa.split("\n").map((l) => (l ? `  ${l}` : l)), `</div>`);
  return lines.join("\n");
}

// ひな形（scripts/research-page.html）の {{…}} に入れるもの．article・side は HTML（行の頭の下げ方はひな形に合わせる）
export function pageValues(r, article, sideLines, categories) {
  const cat = categories[r.category];
  const indent = (text, n) => text.split("\n").map((l) => (l ? " ".repeat(n) + l : l)).join("\n");
  return {
    notice: `このページは scripts/build-research.mjs が ${esc(r.path)} から自動で作る（直接書き換えない．編集画面の「研究」か ${esc(r.path)} を直す）`,
    head_title_ja: esc(`${r.title_ja} | 重井研究室`),
    head_title_en: esc(esc(`${r.subtitle_en || r.title_en} | Shigei Lab`)),
    description: esc(r.description),
    category: esc(r.category),
    category_ja: esc(cat.ja),
    category_en: esc(esc(cat.en)),
    short_ja: esc(r.short_ja),
    short_en: esc(esc(r.short_en)),
    tag_ja: esc(r.tag_ja),
    tag_en: esc(esc(r.tag_en)),
    title_ja: esc(r.title_ja),
    title_en: esc(esc(r.title_en)),
    subtitle_en: esc(r.subtitle_en || r.title_en),
    researcher_ja: esc(`担当：${r.researcher_ja}`),
    researcher_en: esc(esc(`Researcher: ${r.researcher_en}`)),
    article: indent(article, 10),
    side: indent(sideLines.join("\n"), 12),
  };
}

// ひな形に入れる
export const fillTemplate = (template, values) => template.replace(/\{\{(\w+)\}\}/g, (all, key) => (key in values ? values[key] : all));
