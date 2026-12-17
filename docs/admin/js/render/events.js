// 行事紹介（events.html）の自動で作る部分の HTML を作る
// サイトを作り直すとき（scripts/build-events.mjs）と，編集画面の「サイトでの見え方」の両方で使う
//
// 受け取るデータは確認済みのもの：
//   events:  [{ month_ja, month_en, title_ja, title_en, join, text_ja, text_en, photos: [photo] }]
//   gallery: [photo]
//   photo:   { src, width, height, alt, size }   size：timeline は auto／full／half，gallery は normal／wide

// 参加の表示
export const JOIN = {
  all: { ja: "（全員参加）", en: "(All members)" },
  free: { ja: "（参加自由）", en: "(Anyone welcome)" },
  none: null,
};

// 写真の大きさ（編集画面の選択肢．auto と normal は今までどおり）
export const TIMELINE_SIZES = {
  auto: { label: "おまかせ", hint: "1枚なら横いっぱい，2枚なら半分ずつ" },
  full: { label: "横いっぱい", hint: "行事の幅いっぱいに大きく出す" },
  half: { label: "半分", hint: "2枚を横に並べる大きさ" },
};
export const GALLERY_SIZES = {
  normal: { label: "ふつう", hint: "3列（狭い画面では2列・1列）に並ぶ" },
  wide: { label: "横いっぱい", hint: "列を区切って，ギャラリーの幅いっぱいに大きく出す" },
};

export const toSitePunctuation = (text) => String(text).replace(/、/g, "，").replace(/。/g, "．");
export const esc = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const en = (ja, enText) => (enText && enText !== ja ? ` data-en="${esc(esc(enText))}"` : "");

const img = (p, sizes, plain) => {
  const cls = p.size && p.size !== plain && sizes[p.size] ? ` class="is-${p.size}"` : "";
  return `<img${cls} src="${esc(p.src)}" width="${p.width}" height="${p.height}" loading="lazy" alt="${esc(p.alt)}">`;
};

export function renderTimeline(events) {
  return [
    `<ol class="timeline">`,
    ...events.flatMap((ev) => {
      const join = JOIN[ev.join];
      const lines = [
        `  <li>`,
        `    <span class="timeline-month"${en(ev.month_ja, ev.month_en)}>${esc(ev.month_ja)}</span>`,
        `    <h3${en(ev.title_ja, ev.title_en)}>${esc(ev.title_ja)}</h3>` +
          (join ? `<span class="timeline-join" data-en="${esc(join.en)}">${join.ja}</span>` : ""),
        `    <p${en(ev.text_ja, ev.text_en)}>${esc(ev.text_ja)}</p>`,
      ];
      if (ev.photos.length)
        lines.push(
          `    <div class="timeline-photos">`,
          ...ev.photos.map((p) => `      ${img(p, TIMELINE_SIZES, "auto")}`),
          `    </div>`
        );
      lines.push(`  </li>`);
      return lines;
    }),
    `</ol>`,
  ].join("\n");
}

export function renderGallery(gallery) {
  return [`<div class="event-gallery">`, ...gallery.map((p) => `  ${img(p, GALLERY_SIZES, "normal")}`), `</div>`].join("\n");
}
