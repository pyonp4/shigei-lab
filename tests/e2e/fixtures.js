// E2E テストで共通に使う準備（fixture）
// - テスト用のサーバー（127.0.0.1 の同じポート）以外への通信は，すべて止める（本物の GitHub・Worker・Turnstile・Google などに届かない）
//   止めた通信は blockedRequests に記録する
// - 各テストで外のサービスの返事を作りたいときは，page.route() で先に横取りする（page.route は下の context.route より優先される）
// - 読み込み中の JavaScript のエラー，Content Security Policy の違反と，サイト内のファイル（CSS・JS・画像・データ）の読み込み失敗を pageIssues に集め，
//   テストの終わりに1件もないことを確かめる（わざと失敗させるテストでは pageIssues.allow(/…/) で除く）
import { test as base, expect } from "@playwright/test";

export const test = base.extend({
  // 止めた外への通信の一覧（{ method, url }）
  blockedRequests: async ({ context, baseURL }, use) => {
    const origin = new URL(baseURL).origin;
    const blocked = [];
    await context.route(
      (url) => url.origin !== origin,
      (route) => {
        const req = route.request();
        blocked.push({ method: req.method(), url: req.url() });
        return route.abort("blockedbyclient");
      }
    );
    await use(blocked);
  },

  // 読み込みエラーなどの記録．テストの終わりに空であることを確かめる
  pageIssues: [
    async ({ page, baseURL, blockedRequests }, use, testInfo) => {
      void blockedRequests; // 外への通信を止める準備を先に済ませる
      const origin = new URL(baseURL).origin;
      const issues = [];
      // images/contact.jpg は「置けば背景写真になる」任意の写真（css/style.css）なので，無くても問題にしない
      const allowed = [/\/docs\/images\/contact\.jpg$/];
      const sameOrigin = (url) => {
        try {
          return new URL(url).origin === origin;
        } catch {
          return false;
        }
      };
      page.on("pageerror", (error) => issues.push(`JavaScript のエラー：${error.message}`));
      // Content Security Policy（各ページの <meta http-equiv="Content-Security-Policy">）で止められた読み込み・スクリプト
      page.on("console", (msg) => {
        if (/Content Security Policy/i.test(msg.text())) issues.push(`CSP の違反：${msg.text()}`);
      });
      page.on("response", (res) => {
        if (sameOrigin(res.url()) && res.status() >= 400 && !res.url().endsWith("/favicon.ico")) {
          issues.push(`読み込み失敗（${res.status()}）：${res.url()}`);
        }
      });
      page.on("requestfailed", (req) => {
        const error = req.failure()?.errorText || "";
        // ページを移るときに途中で止まった読み込み（ERR_ABORTED）は問題にしない
        if (sameOrigin(req.url()) && !error.includes("ERR_ABORTED")) issues.push(`読み込み失敗（${error}）：${req.url()}`);
      });
      const api = {
        list: () => issues.filter((text) => !allowed.some((re) => re.test(text))),
        allow: (re) => allowed.push(re),
      };
      await use(api);
      if (testInfo.status === testInfo.expectedStatus) {
        expect(api.list(), "ページの読み込みエラーがないこと").toEqual([]);
      }
    },
    { auto: true },
  ],
});

export { expect };

// ===== Cloudflare Turnstile（お問い合わせのロボット対策）の代わり =====
// 本物のスクリプト（challenges.cloudflare.com）を読み込む代わりに，小さな偽物を返す
// mode: "pass"（すぐ合格してトークンを渡す）/ "error"（確認でエラーになる）/ "fail-load"（スクリプトを読み込めない）
export const FAKE_TURNSTILE_TOKEN = "e2e-fake-turnstile-token";
export async function mockTurnstile(page, { mode = "pass" } = {}) {
  const fake = `
    (function () {
      var seq = 0;
      var widgets = {};
      function run(id) {
        var w = widgets[id];
        if (!w) return;
        setTimeout(function () {
          if (${JSON.stringify(mode)} === "error") { if (w.opts["error-callback"]) w.opts["error-callback"]("e2e"); return; }
          if (w.opts.callback) w.opts.callback(${JSON.stringify(FAKE_TURNSTILE_TOKEN)} + "-" + (++seq));
        }, 0);
      }
      window.__turnstileCalls = { render: 0, reset: 0, remove: 0 };
      window.turnstile = {
        render: function (box, opts) {
          window.__turnstileCalls.render++;
          var id = "w" + Object.keys(widgets).length;
          widgets[id] = { box: box, opts: opts };
          box.setAttribute("data-fake-turnstile", opts.language || "");
          run(id);
          return id;
        },
        reset: function (id) { window.__turnstileCalls.reset++; run(id); },
        remove: function (id) { window.__turnstileCalls.remove++; delete widgets[id]; },
        getResponse: function () { return ""; },
      };
      var onload = new URL(document.currentScript.src).searchParams.get("onload");
      if (onload && typeof window[onload] === "function") window[onload]();
    })();
  `;
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (route) =>
    mode === "fail-load" ? route.abort("failed") : route.fulfill({ contentType: "text/javascript", body: fake })
  );
}
