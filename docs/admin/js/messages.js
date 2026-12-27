// お問い合わせ（サイトのフォームから送られたもの）を，ログインの仲立ちの Worker から読む
import { listAccounts } from "./auth.js";
import { CONFIG } from "./config.js";
import { DEMO, getToken } from "./github.js";

export class MessagesError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // "not_configured" | "forbidden" | "login" | "not_found" | "network" | …
  }
}

// お問い合わせを読めるのは，ID とパスワードでログインした管理者と「お問い合わせ担当」の人だけ
// （本当の確認は Worker がする．ここではメニューやダッシュボードに出すかどうかを決めるだけ）
export const canReadInbox = (u) => !!u && u.via === "password" && (u.role === "admin" || u.inbox === true);

async function call(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(`${CONFIG.authUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${getToken()}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new MessagesError("network", "お問い合わせを読み込めませんでした（ログインの仲立ちの Worker から返事がありません）");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 404 && path === "/messages") throw new MessagesError("not_configured", "お問い合わせを受け付ける準備がまだです");
    throw new MessagesError(data.error || "error", data.message || `お問い合わせを読み込めませんでした（${res.status}）`);
  }
  if (path === "/messages" && !Array.isArray(data.items)) throw new MessagesError("not_configured", "お問い合わせを受け付ける準備がまだです");
  return data;
}

// 一覧（新しい順）．何度も読まないよう1分間覚えておく（メニューの件数とダッシュボードで使う）
let cache = null;
export async function listMessages({ fresh = false } = {}) {
  if (!fresh && cache && cache.time > Date.now() - 60 * 1000) return cache.data;
  const data = DEMO ? await demoList() : await call("/messages");
  cache = { time: Date.now(), data };
  return data;
}
export const forgetList = () => (cache = null);

export async function getMessage(id) {
  if (DEMO) {
    const m = demo.get(id);
    if (!m) throw new MessagesError("not_found", "見つかりません（削除された可能性があります）");
    const assignees = await demoAssignees();
    return { id, ...m, ...demoWorkflow(m, assignees), assignees };
  }
  return call(`/messages/${encodeURIComponent(id)}`);
}
export const setRead = (id, read) => updateMessage(id, { read });

export async function updateMessage(id, changes) {
  forgetList();
  if (DEMO) {
    Object.assign(demo.get(id), changes);
    return;
  }
  return call(`/messages/${encodeURIComponent(id)}`, { method: "PATCH", body: changes });
}

const demoRecipients = new Map([["office@example.com", true]]);
export async function notifications(method = "GET", email) {
  if (!DEMO) return call("/notifications", { method, body: email ? { email } : undefined });
  if (method === "POST" && !demoRecipients.has(email)) demoRecipients.set(email, false);
  if (method === "DELETE") demoRecipients.delete(email);
  return { items: [...demoRecipients].map(([email, verified]) => ({ email, verified })) };
}

export async function deleteMessage(id) {
  forgetList();
  if (DEMO) return demo.delete(id);
  return call(`/messages/${encodeURIComponent(id)}`, { method: "DELETE" });
}

// ===== お試しモードの見本（本物ではない） =====
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const demo = new Map([
  ["msg:demo-1", { at: ago(2), name: "鹿大 花子", email: "hanako@example.com", subject: "研究室見学について", message: "工学部の3年生です．\n来週，研究室を見学させていただくことはできますか？\n火曜日か木曜日の午後だと助かります．", lang: "ja", read: false }],
  ["msg:demo-2", { at: ago(30), name: "Taro Example", email: "taro@example.com", subject: "Question about your research", message: "Hello,\nI read about your work on surgical video understanding. Could you share the paper?\n\nBest regards,\nTaro", lang: "en", read: false, status: "working", assignee: "kadai-taro" }],
  ["msg:demo-3", { at: ago(24 * 9), name: "株式会社サンプル 採用担当", email: "recruit@example.co.jp", subject: "インターンシップのご案内", message: "いつもお世話になっております．\n来年度のインターンシップのご案内をお送りします．", lang: "ja", read: true, status: "done", assignee: "shigei" }],
]);
async function demoAssignees() {
  const { items } = await listAccounts();
  return items.filter((u) => !u.mustChange && (u.role === "admin" || u.inbox));
}

function demoWorkflow(m, users) {
  const user = users.find((u) => u.id === m.assignee);
  return { status: m.status || "open", assignee: user?.id || null, assigneeName: user?.name || null };
}

async function demoList() {
  const assignees = await demoAssignees();
  const items = [...demo].map(([id, m]) => ({
    id, at: m.at, name: m.name, subject: m.subject, read: m.read, ...demoWorkflow(m, assignees),
  }));
  return { demo: true, items, assignees, unread: items.filter((i) => !i.read).length };
}
