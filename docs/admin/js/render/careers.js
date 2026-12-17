// 就職先（careers.html）の自動で作る部分の HTML を作る
// サイトを作り直すとき（scripts/build-careers.mjs）と，編集画面の「サイトでの見え方」の両方で使う
//   periods: [{ title_ja, title_en, companies: [{ name, former }] }]（確認済みのもの）

export const toSitePunctuation = (text) => String(text).replace(/、/g, "，").replace(/。/g, "．");
export const esc = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const en = (ja, enText) => (enText && enText !== ja ? ` data-en="${esc(esc(enText))}"` : "");

export function renderCareers(periods) {
  return periods
    .map((p) =>
      [
        `<h3 class="career-period"${en(p.title_ja, p.title_en)}>${esc(p.title_ja)}</h3>`,
        `<ul class="career-list">`,
        ...p.companies.map(
          (c) => `  <li>${esc(c.name)}${c.former ? `<span class="career-former">（旧：${esc(c.former)}）</span>` : ""}</li>`
        ),
        `</ul>`,
      ].join("\n")
    )
    .join("\n\n");
}
