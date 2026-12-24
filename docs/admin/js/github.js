// GitHub とのやりとり（ログインの合言葉の管理，ファイルの読み込み，保存＝コミット）
// ID とパスワードでログインしたとき（合言葉が sl_ で始まる）は，GitHub へ直接ではなく，
// ログインの仲立ちの Worker（/gh）に頼み，研究室用の鍵で代わりに読み書きしてもらう
import { CONFIG } from "./config.js";

const API = "https://api.github.com";

// お試しモード：手元のパソコン（localhost）で ?demo を付けて開くと，ログインせずに画面を確かめられる
// リポジトリの一番上で `python -m http.server 8765` を動かし，http://localhost:8765/docs/admin/?demo を開く
// 手元のファイルを読むだけで，保存は実際にはしない（保存しようとした中身は window.demoCommits に入る）
export const DEMO = ["localhost", "127.0.0.1"].includes(location.hostname) && new URLSearchParams(location.search).has("demo");
const demoRoot = () => location.pathname.replace(/\/docs\/admin\/.*$/, "/");
const TOKEN_KEY = "shigeiLabAdminToken";
const repoPath = `/repos/${CONFIG.owner}/${CONFIG.repo}`;

// ===== 合言葉（アクセストークン） =====
// ログイン後に URL の #token=… で受け取り，このタブを閉じるまで覚えておく
export function takeTokenFromUrl() {
  const m = location.hash.match(/^#token=([^&]+)/);
  if (!m) return;
  try {
    sessionStorage.setItem(TOKEN_KEY, decodeURIComponent(m[1]));
  } catch {
    /* 覚えられなくても，このページを開いている間は使える */
    memoryToken = decodeURIComponent(m[1]);
  }
  history.replaceState(null, "", location.pathname + location.search);
}
let memoryToken = "";
export function getToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || memoryToken;
  } catch {
    return memoryToken;
  }
}
export function setToken(token) {
  memoryToken = token;
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* 覚えられなくても，このページを開いている間は使える */
  }
}
// ID とパスワードでログインしているか（GitHub でログインしたときは false）
export const isPasswordLogin = () => getToken().startsWith("sl_");
export function logout() {
  memoryToken = "";
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* 何もしない */
  }
}
export function loginUrl() {
  const back = location.origin + location.pathname;
  return `${CONFIG.authUrl}/login?return=${encodeURIComponent(back)}`;
}

// ===== API =====
export class GitHubError extends Error {
  constructor(status, message, code = "") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// ID とパスワードのログインが途中で切れたときに，もう一度ログインしてもらう仕組み（app.js が入れる）
let relogin = null;
export const setReloginHandler = (fn) => (relogin = fn);

export async function api(path, { method = "GET", body, retried = false } = {}) {
  const base = isPasswordLogin() ? `${CONFIG.authUrl}/gh` : API;
  const res = await fetch(path.startsWith("http") ? path : base + path, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${getToken()}`,
      "x-github-api-version": "2022-11-28",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  // ログインが切れていたら，もう一度ログインしてもらい，同じお願いをやり直す（入力した内容は消えない）
  if (res.status === 401 && isPasswordLogin() && relogin && !retried && (await relogin())) return api(path, { method, body, retried: true });
  if (!res.ok) throw new GitHubError(res.status, data.message || `GitHub のエラー（${res.status}）`, data.error);
  return data;
}

// ログインしている人と，このリポジトリに保存できるか
export async function whoAmI() {
  if (DEMO) return { login: "demo", name: "お試し", avatar: "", canPush: true };
  const [user, repo] = await Promise.all([api("/user"), api(repoPath)]);
  return { login: user.login, name: user.name || user.login, avatar: user.avatar_url, canPush: !!repo.permissions?.push };
}

// ===== 文字と base64 =====
const toBase64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (b64) => Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0));
export const textToBase64 = (text) => toBase64(new TextEncoder().encode(text));

// ===== 読み込み =====
// ファイル1つを文字として読む（最新の main から）．sha は「読んだときの版」の印で，保存のときの確認に使う
export async function readFile(path) {
  if (DEMO) {
    const res = await fetch(demoRoot() + path, { cache: "no-store" });
    if (!res.ok) throw new GitHubError(res.status, `${path} が見つかりません`);
    return { text: await res.text(), sha: "demo" };
  }
  const data = await api(`${repoPath}/contents/${encodePath(path)}?ref=${CONFIG.branch}`);
  return { text: new TextDecoder().decode(fromBase64(data.content)), sha: data.sha };
}
// フォルダの中のファイル一覧
export async function listDir(path) {
  if (DEMO) {
    // http.server のフォルダ一覧のページから読む
    const html = await (await fetch(demoRoot() + path + "/", { cache: "no-store" })).text();
    return [...html.matchAll(/href="([^"/?]+)"/g)].map((m) => decodeURIComponent(m[1])).map((name) => ({ name, path: `${path}/${name}` }));
  }
  const data = await api(`${repoPath}/contents/${encodePath(path)}?ref=${CONFIG.branch}`);
  return Array.isArray(data) ? data.filter((f) => f.type === "file").map((f) => ({ name: f.name, path: f.path })) : [];
}
const encodePath = (p) => p.split("/").map(encodeURIComponent).join("/");

// ===== 保存（1回のコミットで，複数のファイルを書き換え・追加・削除する） =====
// files: [{ path, text }]（文字のファイル）または [{ path, base64 }]（写真など）
// remove: [path, …]
// expect: { path: sha }（読んだときの版．保存の前に，ほかの人がその後に変えていないか確かめる．新しいファイルは null）
export class ConflictError extends Error {}
export async function commit(message, { files = [], remove = [], expect = {} } = {}) {
  if (DEMO) {
    (window.demoCommits ||= []).push({ message, files, remove, expect });
    await new Promise((r) => setTimeout(r, 300));
    return "demo";
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const ref = await api(`${repoPath}/git/ref/heads/${CONFIG.branch}`);
    const head = ref.object.sha;
    const headCommit = await api(`${repoPath}/git/commits/${head}`);
    for (const [path, sha] of Object.entries(expect)) {
      const now = await currentSha(path, head);
      if (now !== sha) throw new ConflictError(`${path} は，開いた後にほかの人が保存しています`);
    }
    const tree = [];
    for (const f of files) {
      const blob = await api(`${repoPath}/git/blobs`, {
        method: "POST",
        body: f.base64 !== undefined ? { content: f.base64, encoding: "base64" } : { content: f.text, encoding: "utf-8" },
      });
      tree.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
    }
    remove.forEach((path) => tree.push({ path, mode: "100644", type: "blob", sha: null }));
    const newTree = await api(`${repoPath}/git/trees`, { method: "POST", body: { base_tree: headCommit.tree.sha, tree } });
    const newCommit = await api(`${repoPath}/git/commits`, {
      method: "POST",
      body: { message, tree: newTree.sha, parents: [head] },
    });
    try {
      await api(`${repoPath}/git/refs/heads/${CONFIG.branch}`, { method: "PATCH", body: { sha: newCommit.sha } });
      return newCommit.sha;
    } catch (e) {
      // ちょうど同じときに別の保存（GitHub Actions など）があったら，最新の状態に重ねてやり直す
      if (e.status === 422 && attempt < 2) continue;
      throw e;
    }
  }
}

async function currentSha(path, ref) {
  try {
    return (await api(`${repoPath}/contents/${encodePath(path)}?ref=${ref}`)).sha;
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

// 保存の後，サイトに反映されたか（GitHub Actions の結果）を見る
export async function latestRuns() {
  if (DEMO) return [{ name: "サイトのデータの更新", status: "completed", conclusion: "success", created_at: new Date(Date.now() - 3 * 3600e3).toISOString(), html_url: "" }];
  const data = await api(`${repoPath}/actions/runs?branch=${CONFIG.branch}&per_page=5`);
  return data.workflow_runs || [];
}

// 最近の保存（人が保存したものだけ．GitHub Actions の自動のコミットとマージは除く）
export async function recentCommits(count = 8) {
  if (DEMO) {
    const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
    return [
      { message: "update:ラボニュース「情報・生体工学PGのB3を対象に研究室紹介を行いました」を更新する（編集画面から．demo）", name: "お試し", login: "demo", avatar: "", date: ago(3), url: "" },
      { message: "update:メンバーの並び順を変える（編集画面から．demo）", name: "お試し", login: "demo", avatar: "", date: ago(28), url: "" },
      { message: "update:行事紹介を更新する（編集画面から．demo）", name: "お試し", login: "demo", avatar: "", date: ago(24 * 6), url: "" },
    ];
  }
  const data = await api(`${repoPath}/commits?sha=${CONFIG.branch}&per_page=40`);
  return data
    .filter((c) => c.parents?.length === 1 && !/\[bot\]$/.test(c.author?.login || c.commit.author?.name || ""))
    .slice(0, count)
    .map((c) => ({
      message: c.commit.message.split("\n")[0],
      name: c.commit.author?.name || c.author?.login || "",
      login: c.author?.login || "",
      avatar: c.author?.avatar_url || "",
      date: c.commit.author?.date || c.commit.committer?.date,
      url: c.html_url,
    }));
}
