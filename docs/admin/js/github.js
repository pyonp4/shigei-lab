// GitHub とのやりとり（ログインの合言葉の管理，ファイルの読み込み，保存＝コミット）
// GitHub へは直接送らず，すべてログインの仲立ちの Worker（/gh）に頼み，研究室の GitHub の鍵で代わりに読み書きしてもらう．
// この画面が持つのは Worker のログインの合言葉（ID とパスワードは sl_…，GitHub でログインしたときは sg_…）だけで，
// GitHub の合言葉（トークン）は持たない
import { CONFIG } from "./config.js";

// お試しモード：手元のパソコン（localhost）で ?demo を付けて開くと，ログインせずに画面を確かめられる
// リポジトリの一番上で `python -m http.server 8765` を動かし，http://localhost:8765/docs/admin/?demo を開く
// 手元のファイルを読むだけで，保存は実際にはしない（保存しようとした中身は window.demoCommits に入る）
export const DEMO = ["localhost", "127.0.0.1"].includes(location.hostname) && new URLSearchParams(location.search).has("demo");
const demoRoot = () => location.pathname.replace(/\/docs\/admin\/.*$/, "/");
const TOKEN_KEY = "shigeiLabAdminToken";
const repoPath = `/repos/${CONFIG.owner}/${CONFIG.repo}`;
// Worker のログインの合言葉の形（これ以外のもの，たとえば GitHub の合言葉は覚えない・送らない）
const SESSION_TOKEN = /^s[lg]_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/;

// ===== 合言葉（Worker のログインのセッション） =====
// 前の仕組みの残り（GitHub の合言葉）を消す．前は GitHub でログインすると，GitHub の合言葉を URL の #token=… で受け取り，
// sessionStorage に置いていた．今はどちらも使わないので，見つけたら読まずに消す
export function cleanOldTokens() {
  try {
    const saved = sessionStorage.getItem(TOKEN_KEY);
    if (saved && !SESSION_TOKEN.test(saved)) sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* 何もしない */
  }
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* 何もしない */
  }
  if (/^#token=/.test(location.hash)) history.replaceState(null, "", location.pathname + location.search);
}
// GitHub でログインした後，URL の #ghcode=… で引換券を受け取る（1回だけ・60秒だけ使える）．すぐに URL から消す
export function takeGithubCode() {
  const m = location.hash.match(/^#ghcode=([A-Za-z0-9_-]{1,100})$/);
  if (!m) return "";
  history.replaceState(null, "", location.pathname + location.search);
  return m[1];
}
let memoryToken = "";
export function getToken() {
  let token = memoryToken;
  try {
    token = sessionStorage.getItem(TOKEN_KEY) || memoryToken;
  } catch {
    /* 覚えられなくても，このページを開いている間は使える */
  }
  return SESSION_TOKEN.test(token) ? token : "";
}
// Worker から受け取った合言葉を，このタブを閉じるまで覚えておく
export function setToken(token) {
  if (!SESSION_TOKEN.test(String(token))) throw new Error("ログインの合言葉の形が違います");
  memoryToken = token;
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* 覚えられなくても，このページを開いている間は使える */
  }
}
export function logout() {
  memoryToken = "";
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* 何もしない */
  }
}
// 「GitHubでログイン」の行き先（Worker が GitHub のログイン画面へ送り，終わったらこの画面に戻す）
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

// ログインが途中で切れたときに，もう一度ログインしてもらう仕組み（app.js が入れる）
let relogin = null;
export const setReloginHandler = (fn) => (relogin = fn);

// GitHub の API（/repos/…）を，Worker の /gh を通して呼ぶ
export async function api(path, { method = "GET", body, retried = false } = {}) {
  let res;
  try {
    res = await fetch(`${CONFIG.authUrl}/gh${path}`, {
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
  } catch {
    throw new GitHubError(0, "ログインの仲立ちの Worker から返事がありません．インターネットにつながっているか確かめてください", "network");
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  // ログインが切れていたら，もう一度ログインしてもらい，同じお願いをやり直す（入力した内容は消えない）
  if (res.status === 401 && relogin && !retried && (await relogin())) return api(path, { method, body, retried: true });
  if (!res.ok) throw new GitHubError(res.status, data.message || `GitHub のエラー（${res.status}）`, data.error);
  return data;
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
