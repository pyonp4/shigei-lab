// アクセス数（Cloudflare Web Analytics の数字を，ログインの仲立ちの Worker から受け取る）
import { CONFIG } from "./config.js";
import { DEMO, getToken } from "./github.js";

export class StatsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // "not_configured" | "forbidden" | "login" | "cloudflare" | "network"
  }
}

const cache = new Map();
// days 日分（日本時間の今日まで）．同じ期間は2分間覚えておき，ページを移っても読み直さない
export async function fetchStats(days = 30, { fresh = false } = {}) {
  const hit = cache.get(days);
  if (!fresh && hit && hit.time > Date.now() - 2 * 60 * 1000) return hit.data;
  // お試しモードで ?demo&nostats と開くと，「準備がまだ」のときの画面を確かめられる
  if (DEMO && new URLSearchParams(location.search).has("nostats")) throw new StatsError("not_configured", "アクセス数を見る準備がまだです");
  const data = DEMO ? demoStats(days) : await fromWorker(days);
  cache.set(days, { time: Date.now(), data });
  return data;
}

async function fromWorker(days) {
  let res;
  try {
    res = await fetch(`${CONFIG.authUrl}/stats?days=${days}`, { headers: { authorization: `Bearer ${getToken()}` }, cache: "no-store" });
  } catch {
    // 仲立ちが古い（アクセス数のしくみが入っていない）ときも，ここに来る
    throw new StatsError("network", "アクセス数を読み込めませんでした（ログインの仲立ちの Worker から返事がありません）");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // 仲立ちがまだ古い（/stats がない）ときも「準備がまだ」として扱う
    if (res.status === 404 || data.error === "not_configured") throw new StatsError("not_configured", "アクセス数を見る準備がまだです");
    throw new StatsError(data.error || "cloudflare", data.message || `アクセス数を読み込めませんでした（${res.status}）`);
  }
  if (!data.totals || !Array.isArray(data.daily)) throw new StatsError("not_configured", "アクセス数を見る準備がまだです");
  return data;
}

// ===== ページの名前 =====
// サイトの場所（/shigei-lab/members.html など）を，ページの名前にする
const PAGE_NAMES = {
  "index.html": "トップページ",
  "about.html": "研究室について",
  "research.html": "研究紹介",
  "research1.html": "研究：手術映像理解による外科手技の定量化",
  "research2.html": "研究：地図画像からの土砂災害警戒区域の推定",
  "research3.html": "研究：Visual SLAM の自己位置推定",
  "research4.html": "研究：インダクタのデータ駆動モデリング",
  "research5.html": "研究：熊本城石垣の安定性評価",
  "research6.html": "研究：微細ひび割れの検出",
  "members.html": "メンバー",
  "news.html": "ニュース一覧",
  "news-detail.html": "ニュースの詳細",
  "news-ishin2026.html": "ニュース：ISHIN 2026 に採択",
  "news-lab-intro.html": "ニュース：B3 向け研究室紹介",
  "seminar.html": "ゼミ紹介",
  "events.html": "行事紹介",
  "careers.html": "就職先",
  "contact.html": "お問い合わせ",
};
export function pageName(path) {
  const base = new URL(CONFIG.siteUrl).pathname; // /shigei-lab/
  let p = String(path || "/");
  if (p.startsWith(base)) p = p.slice(base.length);
  else if (p.startsWith("/")) p = p.slice(1);
  p = p.split(/[?#]/)[0];
  if (p === "" || p === "/") p = "index.html";
  if (p.startsWith("admin/")) return "編集画面";
  return PAGE_NAMES[p] || `/${p}`;
}

// どこから来たか（リンク元のサイト）を分かりやすい名前に
const REFERRERS = [
  [/(^|\.)google\./, "Google 検索"],
  [/(^|\.)bing\.com$/, "Bing 検索"],
  [/(^|\.)yahoo\.co\.jp$/, "Yahoo! JAPAN"],
  [/(^|\.)duckduckgo\.com$/, "DuckDuckGo"],
  [/(^|\.)kagoshima-u\.ac\.jp$/, "鹿児島大学のサイト"],
  [/(^|\.)github\.com$/, "GitHub"],
  [/(^|\.)(x|twitter|t)\.(com|co)$/, "X（旧 Twitter）"],
  [/(^|\.)(facebook|fb)\.com$/, "Facebook"],
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)line\.me$/, "LINE"],
];
export function referrerName(host) {
  if (!host) return "直接（ブックマークなど）";
  for (const [re, name] of REFERRERS) if (re.test(host)) return name;
  return host;
}
export const isOwnSite = (host) => host === new URL(CONFIG.siteUrl).hostname;

const DEVICES = { desktop: "パソコン", mobile: "スマートフォン", tablet: "タブレット" };
export const deviceName = (type) => DEVICES[String(type).toLowerCase()] || type || "不明";

const COUNTRIES = { JP: "日本", US: "アメリカ", CN: "中国", KR: "韓国", TW: "台湾", VN: "ベトナム", IN: "インド", DE: "ドイツ", GB: "イギリス", FR: "フランス", SG: "シンガポール", HK: "香港" };
export const countryName = (c) => COUNTRIES[c] || c || "不明";

// ===== お試しモードの数字（本物ではない） =====
function demoStats(days) {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const today = new Date(Date.now() + 9 * 3600e3);
  const daily = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400e3);
    const dow = d.getUTCDay();
    const base = dow === 0 || dow === 6 ? 14 : 32;
    const visits = Math.round(base * (0.7 + rand() * 0.6) + (i === 40 ? 60 : 0));
    daily.push({ date: d.toISOString().slice(0, 10), visits, views: Math.round(visits * (2.1 + rand())) });
  }
  const sum = (k) => daily.reduce((a, d) => a + d[k], 0);
  const totals = { visits: sum("visits"), views: sum("views") };
  const share = (rows) => rows.map(([name, r]) => ({ name, views: Math.round(totals.views * r), visits: Math.round(totals.visits * r) }));
  return {
    demo: true,
    days,
    from: daily[0].date,
    to: daily[daily.length - 1].date,
    updated: new Date().toISOString(),
    totals,
    prev: { visits: Math.round(totals.visits * 0.88), views: Math.round(totals.views * 0.93) },
    daily,
    pages: share([
      ["/shigei-lab/", 0.31],
      ["/shigei-lab/members.html", 0.14],
      ["/shigei-lab/research.html", 0.12],
      ["/shigei-lab/news.html", 0.09],
      ["/shigei-lab/research1.html", 0.06],
      ["/shigei-lab/events.html", 0.05],
      ["/shigei-lab/careers.html", 0.05],
      ["/shigei-lab/seminar.html", 0.04],
      ["/shigei-lab/contact.html", 0.03],
      ["/shigei-lab/news-detail.html", 0.03],
    ]),
    referrers: share([
      ["www.google.com", 0.42],
      ["", 0.27],
      ["www.eng.kagoshima-u.ac.jp", 0.12],
      ["pyonp4.github.io", 0.1],
      ["search.yahoo.co.jp", 0.05],
      ["github.com", 0.02],
    ]),
    devices: share([
      ["mobile", 0.58],
      ["desktop", 0.38],
      ["tablet", 0.04],
    ]),
    countries: share([
      ["JP", 0.93],
      ["US", 0.03],
      ["CN", 0.02],
    ]),
  };
}
