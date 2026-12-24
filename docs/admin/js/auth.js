// ログイン（ID とパスワード，GitHub）・アカウント管理・操作の記録を，ログインの仲立ちの Worker とやりとりする
import { CONFIG } from "./config.js";
import { DEMO, getToken, setToken } from "./github.js";

export class AuthError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.code = code; // "wrong" | "locked" | "too_many" | "login" | "must_change" | "forbidden" | "not_configured" | "network" | …
    this.status = status;
  }
}

export const ROLE_NAMES = { admin: "管理者", editor: "編集者" };

async function call(path, { method = "GET", body, auth = true } = {}) {
  let res;
  try {
    res = await fetch(`${CONFIG.authUrl}${path}`, {
      method,
      headers: {
        ...(auth && getToken() ? { authorization: `Bearer ${getToken()}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new AuthError("network", "ログインの仲立ちの Worker から返事がありません．インターネットにつながっているか確かめてください");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 404 && !data.error) throw new AuthError("not_configured", "ID とパスワードのログインの準備がまだです（Worker が古いままです）", 404);
    throw new AuthError(data.error || "error", data.message || `うまくいきませんでした（${res.status}）`, res.status);
  }
  return data;
}

// ===== ログイン =====
export async function passwordLogin(id, password) {
  const data = await call("/auth/login", { method: "POST", body: { id, password }, auth: false });
  setToken(data.token);
  return data.user;
}
// GitHub でログインしたとき：URL で受け取った引換券（1回だけ・60秒だけ使える）を，Worker のログインの合言葉（sg_…）に替える
export async function githubExchange(code) {
  const data = await call("/auth/github", { method: "POST", body: { code }, auth: false });
  setToken(data.token);
  return data.user;
}
// ログインしている人．via は "password"（ID とパスワード）か "github"．
// githubKey は，Worker が GitHub への保存に使っている鍵（"app"＝GitHub App，"pat"＝PAT，"none"＝まだない）
export async function me() {
  if (DEMO) return { user: { id: "demo", name: "お試し", role: "admin", inbox: false, mustChange: false }, via: "password", githubKey: "pat", githubTokenExpires: demoExpires() };
  return call("/auth/me");
}
export async function serverLogout() {
  if (DEMO) return;
  await call("/auth/logout", { method: "POST" }).catch(() => {});
}
export async function changePassword(current, next) {
  if (DEMO) {
    await wait();
    if (current !== "demo-password") throw new AuthError("wrong_current", "今のパスワードが違います（お試しモードでは demo-password）");
    return { id: "demo", name: "お試し", role: "admin", mustChange: false };
  }
  const data = await call("/auth/password", { method: "POST", body: { current, next } });
  setToken(data.token);
  return data.user;
}

// 最初の管理者を作れるか（管理者が1人もいなくて，SETUP_CODE が入っているとき）
export async function setupNeeded() {
  if (DEMO) return false;
  try {
    return !!(await call("/auth/setup", { auth: false })).needed;
  } catch {
    return false;
  }
}
export async function setup({ code, id, name, password }) {
  const data = await call("/auth/setup", { method: "POST", body: { code, id, name, password }, auth: false });
  setToken(data.token);
  return data.user;
}

// ===== アカウント（管理者だけ） =====
export async function listAccounts() {
  if (DEMO) return { items: [...demoUsers.values()].map((u) => ({ ...u })), me: "demo" };
  return call("/accounts");
}
export async function createAccount({ id, name, role, inbox = false }) {
  if (DEMO) {
    await wait();
    if (demoUsers.has(id)) throw new AuthError("exists", "このログインIDはもう使われています");
    demoUsers.set(id, { id, name, role, inbox, created: new Date().toISOString(), lastLogin: null, mustChange: true, locked: false });
    return { user: demoUsers.get(id), password: "Demo7xKp2QwR9mTz" };
  }
  return call("/accounts", { method: "POST", body: { id, name, role, inbox } });
}
export async function updateAccount(id, changes) {
  if (DEMO) {
    await wait();
    const u = demoUsers.get(id);
    if (changes.name !== undefined) u.name = changes.name;
    if (changes.role !== undefined) {
      if (u.role === "admin" && changes.role !== "admin" && [...demoUsers.values()].filter((x) => x.role === "admin").length <= 1) {
        throw new AuthError("last_admin", "管理者が1人もいなくなるので，変えられません");
      }
      u.role = changes.role;
    }
    if (changes.inbox !== undefined) u.inbox = changes.inbox;
    if (changes.unlock) u.locked = false;
    if (changes.resetPassword) u.mustChange = true;
    return { user: u, password: changes.resetPassword ? "Demo4nVb8LcX3hJs" : null };
  }
  return call(`/accounts/${encodeURIComponent(id)}`, { method: "PATCH", body: changes });
}
export async function deleteAccount(id) {
  if (DEMO) {
    await wait();
    if (id === "demo") throw new AuthError("self", "自分のアカウントは削除できません．ほかの管理者に頼んでください");
    demoUsers.delete(id);
    return { ok: true };
  }
  return call(`/accounts/${encodeURIComponent(id)}`, { method: "DELETE" });
}

// ===== 操作の記録（管理者だけ） =====
export async function listLog(limit = 300) {
  if (DEMO) return { items: demoLog() };
  return call(`/log?limit=${limit}`);
}
export const ACTION_NAMES = {
  login: "ログイン",
  login_fail: "ログインに失敗",
  logout: "ログアウト",
  save: "保存",
  password_change: "パスワードを変更",
  password_fail: "パスワードの変更に失敗",
  account_create: "アカウントを追加",
  account_update: "アカウントを変更",
  account_delete: "アカウントを削除",
  setup: "最初の管理者を作成",
  setup_fail: "最初の設定に失敗",
};

// ===== お試しモードの見本 =====
const wait = () => new Promise((r) => setTimeout(r, 200));
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const demoExpires = () => new Date(Date.now() + 20 * 24 * 3600e3).toISOString().slice(0, 10);
const demoUsers = new Map(
  [
    { id: "demo", name: "お試し", role: "admin", inbox: false, created: ago(24 * 200), lastLogin: ago(0.1), mustChange: false, locked: false },
    { id: "shigei", name: "重井 先生", role: "admin", inbox: false, created: ago(24 * 180), lastLogin: ago(24 * 3), mustChange: false, locked: false },
    { id: "kadai-taro", name: "鹿大 太郎", role: "editor", inbox: true, created: ago(24 * 30), lastLogin: ago(26), mustChange: false, locked: true },
    { id: "kadai-hanako", name: "鹿大 花子", role: "editor", inbox: false, created: ago(5), lastLogin: null, mustChange: true, locked: false },
  ].map((u) => [u.id, u])
);
const demoLog = () => [
  { at: ago(0.1), who: "demo", action: "login", detail: "" },
  { at: ago(3), who: "kadai-taro", action: "save", detail: "update:ラボニュース「研究室紹介を行いました」を更新する（編集画面から．kadai-taro）" },
  { at: ago(5), who: "demo", action: "account_create", detail: "kadai-hanako（鹿大 花子・編集者）" },
  { at: ago(20), who: "kadai-taro", action: "login_fail", detail: "" },
  { at: ago(20.1), who: "kadai-taro", action: "login_fail", detail: "" },
  { at: ago(26), who: "kadai-taro", action: "login", detail: "" },
  { at: ago(72), who: "shigei", action: "password_change", detail: "" },
];
