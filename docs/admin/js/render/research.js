// 研究紹介（content/research/*.md）のデータの確かめ方と，自動で作る部分の HTML
// サイトを作り直すとき（scripts/build-research.mjs）と，編集画面（docs/admin/）の両方で使う

// 分野（研究紹介ページ research.html の4つの欄．この順に並ぶ）
//   tag：カードの上の小さな文字
export const CATEGORIES = {
  vision: { ja: "画像・映像識別", en: "Image & Video Recognition", tag: "IMAGE & VIDEO" },
  iot: { ja: "IoT", en: "IoT", tag: "IoT" },
  nlp: { ja: "自然言語処理", en: "Natural Language Processing", tag: "NLP" },
  ee: { ja: "電気・電子", en: "Electrical & Electronic Engineering", tag: "ELECTRICAL & ELECTRONIC" },
};

export const str = (v) => (v === undefined || v === null ? "" : String(v).trim());
export const toSitePunctuation = (text) => String(text).replace(/、/g, "，").replace(/。/g, "．");
export const esc = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// data-en は表示のときに HTML として読まれるので，2回エスケープする
const en = (text) => ` data-en="${esc(esc(text))}"`;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// 研究1件のデータ（ファイルの --- の中身）を確かめて，ページを作るための形にする．問題は errors に入れる
//   d：ファイルの --- の中身，file：ファイル名，where：エラーに出す場所
export function normalizeResearch(d, file, where, errors) {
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
    card: {},
  };
  if (r.page && !/^[\w-]+\.html$/.test(r.page)) errors.push(`${where}: page は HTML のファイル名にしてください`);
  if (!Number.isSafeInteger(r.order) || r.order < 1) errors.push(`${where}: order は正の整数にしてください`);
  if (typeof r.hidden !== "boolean") errors.push(`${where}: hidden は true または false にしてください`);
  if (!CATEGORIES[r.category]) errors.push(`${where}: category は ${Object.keys(CATEGORIES).join("・")} から選んでください`);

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
export function renderCards(list, category) {
  const items = list.filter((r) => r.category === category);
  if (!items.length) {
    return [
      `<div class="notice">`,
      `  <p data-en="Research introductions in this area are coming soon.">この分野の研究紹介は準備中です．</p>`,
      `</div>`,
    ].join("\n");
  }
  const tag = esc(CATEGORIES[category].tag);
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
