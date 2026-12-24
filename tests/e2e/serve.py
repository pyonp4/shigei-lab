# E2E テスト用のサーバー：リポジトリの一番上を 127.0.0.1 だけに配信する（playwright.config.js の webServer が起動・終了する）
# python -m http.server と同じだが，同時に多くの読み込みが来ても断らないよう，待ち行列を長くしている
# 使い方：python tests/e2e/serve.py 8765
import http.server
import sys


class Handler(http.server.SimpleHTTPRequestHandler):
    # Windows では .js が text/plain になることがあり，編集画面（type="module" の JavaScript）が動かなくなるので決めておく
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".json": "application/json",
        ".svg": "image/svg+xml",
        ".md": "text/markdown; charset=utf-8",
        ".yml": "text/yaml; charset=utf-8",
    }

    def log_message(self, format, *args):
        pass  # 1件ごとの記録は出さない


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    with Server(("127.0.0.1", port), Handler) as server:
        server.serve_forever()
