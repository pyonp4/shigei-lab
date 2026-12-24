// サイトの安全のための確かめ（#100）
//   node --test scripts/security.test.mjs
// - ニュースの本文（content/news/*.md）を HTML にするとき（scripts/build-news.mjs），危ないタグ・属性・URL が消えること
// - 研究の本文（content/research/*.md）に危ないものがあれば，scripts/build-research.mjs がエラーにすること
// - docs/ のすべてのページに Content Security Policy があり，ページ内のスクリプト・イベント属性を使っていないこと
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkBodyElement } from "../docs/admin/js/render/research.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

// 一時フォルダに files を置いて，そこでビルドの scripts を動かす（リポジトリのファイルは書き換えない）
// outputs に挙げたファイルを，動かした後に読んで返す（無ければ null）
function runBuild(script, files, outputs = []) {
  const dir = mkdtempSync(join(tmpdir(), "shigei-lab-security-"));
  try {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      if (content && content.copyFrom) copyFileSync(join(ROOT, content.copyFrom), join(dir, path));
      else writeFileSync(join(dir, path), content);
    }
    const res = spawnSync(process.execPath, [join(ROOT, "scripts", script)], { cwd: dir, encoding: "utf8" });
    const out = Object.fromEntries(outputs.map((path) => [path, existsSync(join(dir, path)) ? readFileSync(join(dir, path), "utf8") : null]));
    return { status: res.status, stdout: res.stdout, stderr: res.stderr, out };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ===== ニュースの本文 =====
const EVIL_NEWS_BODY = [
  "はじめに．",
  "",
  "<script>alert('script')</script>",
  "",
  '<img src="images/t.png" alt="図" onerror="alert(\'img\')">',
  "",
  "[markdown のリンク](javascript:alert('md'))",
  "",
  '<a href="JaVaScRiPt:alert(\'case\')">大文字</a>',
  "",
  '<a href="\u0001javascript:alert(\'ctrl\')">制御文字</a>',
  "",
  '<a href="java&#x09;script:alert(\'entity\')">文字参照</a>',
  "",
  '<a href="data:text/html,<script>alert(1)</script>">data</a>',
  "",
  '<a href="https://example.com/" onclick="alert(\'click\')" style="color:red">外部</a>',
  "",
  '<iframe src="https://example.com/"></iframe>',
  "",
  '<svg onload="alert(\'svg\')"><circle r="1"/></svg>',
  "",
  "<style>body{display:none}</style>",
  "",
  '<form action="https://example.com/"><input name="q"></form>',
  "",
  '<p onmouseover="alert(\'p\')">段落</p>',
].join("\n");

function buildEvilNews() {
  const md = [
    "---",
    "date: 2026-01-01",
    "category: news",
    "title_ja: テスト",
    "title_en: Test",
    "detail:",
    "  body_ja: |-",
    ...EVIL_NEWS_BODY.split("\n").map((l) => (l ? `    ${l}` : "")),
    "---",
    "",
  ].join("\n");
  const res = runBuild("build-news.mjs", {
    "content/news/2026-01-01-news.md": md,
    "docs/images/t.png": { copyFrom: "docs/images/qr.png" },
    "docs/data/.keep": "",
  }, ["docs/data/news.json"]);
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.out["docs/data/news.json"]).items[0].detail.body_ja;
}

test("ニュースの本文：<script>・イベント属性・危ない URL・使えないタグが消える", () => {
  const html = buildEvilNews();
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<(iframe|svg|style|form|input)\b/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "onerror・onclick などのイベント属性が残っていない");
  assert.doesNotMatch(html, /\sstyle\s*=/i);
  assert.doesNotMatch(html, /javascript:/i);
  assert.doesNotMatch(html, /href="data:/i);
  for (const m of html.matchAll(/\shref="([^"]*)"/g)) {
    assert.match(m[1], /^(https?:\/\/|mailto:|[\w./#?=&-]*$)/i, `リンク先 ${m[1]} は http(s)・mailto・サイト内だけ`);
    assert.doesNotMatch(m[1], /[\u0000-\u001f]/);
  }
  // 使ってよいもの（文章・写真・外部リンク）は残る
  assert.match(html, /はじめに．/);
  assert.match(html, /<img src="images\/t\.png" alt="図"/);
  assert.match(html, /<a href="https:\/\/example\.com\/" class="ext-link" target="_blank" rel="noopener">外部/);
});

// ===== 研究の本文 =====
test("研究の本文：使ってよいタグ・属性・URL だけを通す（checkBodyElement）", () => {
  const bad = [
    ["script", {}],
    ["iframe", { src: "https://example.com/" }],
    ["style", {}],
    ["svg", { onload: "alert(1)" }],
    ["img", { src: "images/research1/a.png", alt: "", onerror: "alert(1)" }],
    ["img", { src: "data:image/svg+xml,<svg onload=alert(1)>", alt: "" }],
    ["img", { src: "https://example.com/a.png", alt: "" }],
    ["img", { src: "images/research1/../../admin/a.png", alt: "" }],
    ["a", { href: "javascript:alert(1)" }],
    ["a", { href: " JavaScript:alert(1)" }],
    ["a", { href: "\u0001javascript:alert(1)" }],
    ["a", { href: "data:text/html,x" }],
    ["a", { href: "//example.com/" }],
    ["a", { href: "https://example.com/", onclick: "alert(1)" }],
    ["p", { style: "color:red" }],
    ["div", { class: "evil" }],
    ["span", { lang: "en\" onmouseover=\"alert(1)" }],
  ];
  for (const [tag, attrs] of bad) {
    assert.ok(checkBodyElement(tag, attrs).length > 0, `<${tag} ${JSON.stringify(attrs)}> はエラーになる`);
  }
  const good = [
    ["a", { href: "https://example.com/" }],
    ["a", { href: "mailto:someone@example.com" }],
    ["a", { href: "research1.html#top" }],
    ["img", { src: "images/research1/fig.png", alt: "図", title: "説明" }],
    ["span", { lang: "en" }],
    ["ul", { class: "point-list" }],
  ];
  for (const [tag, attrs] of good) assert.deepEqual(checkBodyElement(tag, attrs), [], `<${tag} ${JSON.stringify(attrs)}> は使える`);
});

test("研究の本文：危ないものがあると build-research.mjs はエラーにして，ファイルを書き換えない", () => {
  const src = readFileSync(join(ROOT, "content/research/research1.md"), "utf8");
  const head = src.match(/^---\r?\n([\s\S]*?)\r?\nbody_ja:/)[1];
  const md = [
    "---",
    head,
    "body_ja: |-",
    "  <script>alert(1)</script>",
    "",
    "  [リンク](javascript:alert(1))",
    "",
    '  <img src="images/research1/x.png" alt="x" onerror="alert(1)">',
    "body_en: |-",
    "  English.",
    "---",
    "",
  ].join("\n");
  const list = readFileSync(join(ROOT, "docs/research.html"), "utf8");
  const res = runBuild("build-research.mjs", {
    "content/research/research1.md": md,
    "content/research/categories.json": { copyFrom: "content/research/categories.json" },
    "scripts/research-page.html": { copyFrom: "scripts/research-page.html" },
    "docs/research.html": list,
    "docs/data/.keep": "",
  }, ["docs/research.html", "docs/data/research.json"]);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /<script> は使えません/);
  assert.match(res.stderr, /javascript:alert\(1\)/);
  assert.match(res.stderr, /onerror/);
  assert.equal(res.out["docs/research.html"], list, "docs/research.html は書き換えない");
  assert.equal(res.out["docs/data/research.json"], null, "docs/data/research.json は作らない");
});

// ===== Content Security Policy =====
const pages = [
  ...readdirSync(join(ROOT, "docs")).filter((f) => f.endsWith(".html")).map((f) => `docs/${f}`),
  "docs/admin/index.html",
  "scripts/research-page.html",
];
const cspOf = (html) => {
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  if (!m) return null;
  return Object.fromEntries(
    m[1].split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values])
  );
};

for (const path of pages) {
  test(`${path}：Content Security Policy があり，ページ内のスクリプト・イベント属性を使っていない`, () => {
    const html = readFileSync(join(ROOT, path), "utf8");
    const csp = cspOf(html);
    assert.ok(csp, "<meta http-equiv=\"Content-Security-Policy\"> がある");
    // CSP の meta は，読み込むものより前（<head> の最初の方）に置く
    assert.ok(html.indexOf("Content-Security-Policy") < html.search(/<(script|link)\b/), "CSP は <script>・<link> より前にある");
    for (const name of ["default-src", "script-src", "object-src", "base-uri"]) assert.ok(csp[name], `${name} がある`);
    assert.deepEqual(csp["object-src"], ["'none'"]);
    for (const bad of ["'unsafe-inline'", "'unsafe-eval'", "*", "https:", "http:", "data:"]) {
      assert.ok(!csp["script-src"].includes(bad), `script-src に ${bad} がない`);
    }
    if (path !== "docs/admin/index.html") {
      assert.ok(!(csp["style-src"] || []).includes("'unsafe-inline'"), "公開ページの style-src に 'unsafe-inline' がない");
      assert.doesNotMatch(html, /<style\b/i, "ページ内の <style> がない");
      assert.doesNotMatch(html, /\sstyle\s*=\s*["']/i, "style 属性がない");
    }
    // <script> は src で読み込むものだけ
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      assert.match(m[1], /\ssrc=/, `ページ内のスクリプトがない：${m[0].slice(0, 80)}`);
      assert.equal(m[2].trim(), "");
    }
    // onclick などのイベント属性（コメントの中は除く）
    const body = html.replace(/<!--[\s\S]*?-->/g, "");
    assert.doesNotMatch(body, /<[a-z][^>]*\son[a-z]+\s*=/i, "イベント属性がない");
  });
}

test("お問い合わせ：Turnstile と送り先の Worker を許可している（#116）", () => {
  const csp = cspOf(readFileSync(join(ROOT, "docs/contact.html"), "utf8"));
  assert.ok(csp["script-src"].includes("https://challenges.cloudflare.com"));
  assert.ok(csp["frame-src"].includes("https://challenges.cloudflare.com"));
  assert.ok(csp["connect-src"].includes("https://shigei-lab-auth.shigei-pluto.workers.dev"));
  const form = readFileSync(join(ROOT, "docs/contact.html"), "utf8").match(/data-endpoint="([^"]+)"/);
  assert.ok(form && csp["connect-src"].includes(new URL(form[1]).origin), "フォームの送り先（data-endpoint）を connect-src で許可している");
});

test("追加した分野へカードを移し，分野名を日英とも文字として表示する", () => {
  const src = readFileSync(join(ROOT, "content/research/research1.md"), "utf8");
  const head = src.match(/^---\r?\n([\s\S]*?)\r?\nbody_ja:/)[1];
  const image = head.match(/^  image: (.+)$/m)[1].trim();
  const categories = JSON.parse(readFileSync(join(ROOT, "content/research/categories.json"), "utf8"));
  categories["area-test"] = { ja: "研究<例>", en: "Test <em>area</em>", tag: "Test" };
  const res = runBuild("build-research.mjs", {
    "content/research/research1.md": `---\n${head.replace(/^category: .+$/m, "category: area-test").replace(/^hidden: .+$/m, "hidden: false")}\nbody_ja: 本文\n---\n`,
    "content/research/categories.json": JSON.stringify(categories),
    "scripts/research-page.html": { copyFrom: "scripts/research-page.html" },
    "docs/research.html": { copyFrom: "docs/research.html" },
    [`docs/${image}`]: { copyFrom: `docs/${image}` },
    "docs/data/.keep": "",
  }, ["docs/research.html", "docs/research1.html"]);
  assert.equal(res.status, 0, res.stderr);
  const list = res.out["docs/research.html"];
  assert.match(list, /href="#area-test"/);
  assert.match(list, /id="area-test"[^]*?class="card" href="research1.html"/);
  for (const html of Object.values(res.out)) {
    assert.match(html, /href="research.html#area-test" data-en="Test &amp;lt;em&amp;gt;area&amp;lt;\/em&amp;gt;">研究&lt;例&gt;/);
  }
});
