// Playwright の E2E テストの設定（使い方は README.md の「E2E テスト」）
// - リポジトリの一番上を Python の簡単なサーバー（tests/e2e/serve.py．python -m http.server と同じもの）で配信し，GitHub Pages と同じく /docs/ の下でサイトを開く
// - Chromium だけで，パソコン（desktop）とスマホ（幅375px．mobile）の2通りの画面で同じテストを動かす
// - 外への通信（GitHub・Cloudflare・Google など）は tests/e2e/fixtures.js で止める
import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT) || 8765;
const isCI = !!process.env.CI;
// Windows は python，Linux・Mac は python3
const python = process.platform === "win32" ? "python" : "python3";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}/docs/`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    serviceWorkers: "block",
  },
  projects: [
    {
      name: "desktop",
      use: { browserName: "chromium", viewport: { width: 1280, height: 800 } },
    },
    {
      name: "mobile",
      use: {
        browserName: "chromium",
        viewport: { width: 375, height: 812 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: `${python} tests/e2e/serve.py ${PORT}`,
    url: `http://127.0.0.1:${PORT}/docs/index.html`,
    reuseExistingServer: !isCI,
    timeout: 30_000,
    stdout: "ignore",
    stderr: "ignore",
  },
});
