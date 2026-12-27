// お問い合わせ：サイトのフォームから届いた内容を読み，メールで返信する
//   #/inbox        … 一覧（新しい順．まだ読んでいないものは太字と「未読」）
//   #/inbox/<id>   … 1件の中身（開くと既読になる）
// 読めるのは管理者と「お問い合わせ担当」の人だけ（Worker が確かめる．メニューにも出さない）
import { h } from "../ui.js";
import { icon } from "../icons.js";
import { confirmDialog } from "../dialog.js";
import { listMessages, getMessage, setRead, updateMessage, notifications, deleteMessage, MessagesError } from "../messages.js";
import { refreshBadges } from "../app.js";

export async function render(main, ctx) {
  const id = ctx.params[0];
  if (id === "notifications") return renderNotifications(main, ctx);
  return id ? renderOne(main, ctx, id) : renderList(main, ctx);
}

const statuses = { open: "未対応", working: "対応中", done: "対応完了" };
const colors = { open: "award", working: "presentation", done: "paper" };
const head = (lead) => h("div", { class: "page-head" }, [
  h("h1", {}, "お問い合わせ"),
  lead && h("p", { class: "lead" }, lead),
]);
const crumbs = (title) => h("p", { class: "crumbs" }, [
  h("a", { href: "#/" }, "ダッシュボード"), " ＞ ", h("a", { href: "#/inbox" }, "お問い合わせ"), " ＞ ", title,
]);

function assigneeSelect(m, users, attrs) {
  const select = h("select", attrs, [
    h("option", { value: "" }, "担当者なし"),
    ...users.map((u) => h("option", { value: u.id }, u.name)),
  ]);
  select.value = m.assignee || "";
  return select;
}

function listItem(m, users, ctx) {
  const title = m.subject || "（件名なし）";
  const status = m.status || "open";
  const person = users ? assigneeSelect(m, users, { "aria-label": `${title}の担当者` }) : m.assigneeName || "担当者なし";
  if (users) {
    person.addEventListener("change", async () => {
      person.disabled = true;
      try {
        const assignee = person.value || null;
        await updateMessage(m.id, { assignee });
        m.assignee = assignee;
        person.classList.toggle("unassigned", !assignee);
        ctx.toast("担当者を保存しました．");
      } catch (e) {
        person.value = m.assignee || "";
        ctx.toast(e.message, { error: true });
      } finally {
        person.disabled = false;
      }
    });
    person.classList.toggle("unassigned", !m.assignee);
  }
  return h("li", { class: `inbox__item${m.read ? "" : " is-unread"}${status === "open" ? " is-open" : ""}` }, [
    h("a", { href: `#/inbox/${encodeURIComponent(m.id)}` }, [
      h("span", { class: "inbox__top" }, [
        m.read ? null : h("span", { class: "badge badge--new" }, "未読"),
        h("span", { class: "inbox__subject" }, title),
      ]),
      h("span", { class: "inbox__meta" }, `${m.name}・${when(m.at)}`),
    ]),
    h("span", { class: `badge inbox__status badge--${colors[status]}` }, statuses[status]),
    person,
  ]);
}

async function renderList(main, ctx) {
  let data;
  try {
    data = await listMessages({ fresh: true });
  } catch (e) {
    main.replaceChildren(head("サイトのお問い合わせフォームから届いた内容です．"), ...problem(e));
    return;
  }
  refreshBadges(data.unread);
  const items = data.items;
  const admin = ctx.user.role === "admin";
  const open = items.filter((m) => !m.status || m.status === "open").length;
  main.replaceChildren(
    h("div", { class: "page-head inbox__head" }, [
      h("h1", {}, "お問い合わせ"),
      admin && h("a", { class: "btn", href: "#/inbox/notifications" }, "通知設定"),
    ]),
    h("section", { class: "panel inbox-panel", "aria-labelledby": "inbox-h" }, [
      h("div", { class: "panel__head" }, [
        h("h2", { id: "inbox-h" }, ["届いたもの", h("span", { class: "badge" }, `${items.length}件`)]),
        h("span", { class: "count" }, `未対応 ${open}件　・　未読 ${data.unread}件`),
      ]),
      items.length ? h("div", {}, [
        h("div", { class: "inbox__labels", "aria-hidden": "true" }, [
          h("span", {}, "件名"), h("span", {}, "対応状況"), h("span", {}, "担当者"),
        ]),
        h("ul", { class: "inbox" }, items.map((m) => listItem(m, admin && data.assignees, ctx))),
      ]) : h("p", { class: "status" }, [icon("info", { size: 20 }), "まだお問い合わせはありません．"]),
    ])
  );
}

function workflowForm(m, users, ctx) {
  const status = h("select", { id: "inbox-status" }, Object.entries(statuses).map(([value, label]) => h("option", { value }, label)));
  status.value = m.status || "open";
  const person = users && assigneeSelect(m, users, { id: "inbox-assignee" });
  const save = h("button", { class: "btn btn--primary", type: "submit" }, "保存する");
  const submit = async (event) => {
    event.preventDefault();
    const changes = {};
    if (status.value !== (m.status || "open")) changes.status = status.value;
    if (person && person.value !== (m.assignee || "")) changes.assignee = person.value || null;
    status.disabled = save.disabled = true;
    if (person) person.disabled = true;
    try {
      if (Object.keys(changes).length) await updateMessage(m.id, changes);
      Object.assign(m, changes);
      ctx.toast("保存しました．");
    } catch (e) {
      ctx.toast(e.message, { error: true });
    } finally {
      status.disabled = save.disabled = false;
      if (person) person.disabled = false;
    }
  };
  return h("form", { class: "panel inbox__form", onsubmit: submit }, [
    h("div", { class: "field" }, [h("label", { for: status.id }, "対応状況"), status]),
    person ? h("div", { class: "field" }, [h("label", { for: person.id }, "担当者"), person])
      : h("div", { class: "field" }, [h("strong", {}, "担当者"), h("div", {}, m.assigneeName || "担当者なし")]),
    save,
  ]);
}

async function renderNotifications(main, ctx) {
  const title = [crumbs("通知設定"), h("h1", {}, "通知設定")];
  if (ctx.user.role !== "admin") {
    main.replaceChildren(...title, h("p", { class: "notice" }, "通知先を変更できるのは管理者だけです．"));
    return;
  }
  const input = h("input", { id: "notification-email", type: "email", maxlength: 200, required: true, placeholder: "lab@example.com" });
  const list = h("div");
  const error = h("p", { role: "alert", class: "form-status" });
  const change = async (method, email) => {
    error.textContent = "";
    const buttons = main.querySelectorAll("button");
    for (const button of buttons) button.disabled = true;
    try {
      const { items } = await notifications(method, email);
      list.replaceChildren(...items.map(({ email, verified }) => h("div", { class: "inbox__recipient" }, [
        h("span", {}, email),
        h("span", { class: `badge badge--${verified ? "paper" : "award"}` }, verified ? "確認済み" : "確認待ち"),
        h("button", { class: "btn btn--small btn--danger", type: "button", "aria-label": `${email}を削除`, onclick: async () => {
          if (await confirmDialog(`${email} を通知先から削除しますか？`, "削除する", { danger: true })) await change("DELETE", email);
        } }, "削除"),
      ])));
      if (method === "POST") input.value = "";
    } catch (e) {
      error.textContent = e.message;
    } finally {
      for (const button of buttons) button.disabled = false;
    }
  };
  main.replaceChildren(...title,
    h("section", { class: "panel" }, [
      h("h2", {}, "通知先メールアドレス"),
      h("form", { class: "inbox__form", onsubmit: (event) => {
        event.preventDefault();
        change("POST", input.value.trim());
      } }, [
        h("div", { class: "field" }, [h("label", { for: input.id }, "メールアドレス"), input]),
        h("button", { class: "btn btn--primary", type: "submit" }, "追加する"),
      ]),
      h("p", { class: "hint" }, "新着と担当者のいない未対応分を通知します．"),
      h("p", { class: "hint" }, "追加後，Cloudflare から届く確認メールで登録を完了してください．確認が済むまで通知は届きません．"),
      error, list,
    ]),
    h("section", { class: "panel" }, [
      h("h2", {}, "通知のタイミング"),
      h("p", {}, [h("strong", {}, "新着"), "　お問い合わせを受け付けた直後に通知します．"]),
      h("p", {}, [h("strong", {}, "受付後の最初の朝9時から3日後・7日後"), "　担当者がいない未対応のお問い合わせをまとめて通知します．"]),
    ])
  );
  await change("GET");
}

async function renderOne(main, ctx, id) {
  let m, users;
  try {
    m = await getMessage(id);
    if (ctx.user.role === "admin") users = m.assignees;
    if (!m.read) {
      await setRead(id, true); // 開いたら既読にする
      m.read = true;
    }
  } catch (e) {
    main.replaceChildren(head(""), ...problem(e), h("p", {}, h("a", { href: "#/inbox" }, "一覧に戻る")));
    return;
  }
  refreshBadges();
  const replyUrl = `mailto:${encodeURIComponent(m.email).replace("%40", "@")}?subject=${encodeURIComponent(`Re: ${m.subject}`)}&body=${encodeURIComponent(
    `${m.name} 様\n\n\n\n----- ${when(m.at)} のお問い合わせ -----\n${m.message.replace(/^/gm, "> ")}`
  )}`;
  const markUnread = async () => {
    await setRead(id, false);
    ctx.toast("未読に戻しました．");
    location.hash = "#/inbox";
  };
  const remove = async () => {
    if (!(await confirmDialog(`「${m.subject}」のお問い合わせを削除しますか？ 元に戻せません．`, "削除する", { danger: true }))) return;
    try {
      await deleteMessage(id);
      ctx.toast("削除しました．");
      location.hash = "#/inbox";
    } catch (e) {
      ctx.toast(`削除できませんでした：${e.message}`, { error: true });
    }
  };
  main.replaceChildren(
    crumbs("中身"),
    h("h1", {}, m.subject || "（件名なし）"),
    workflowForm(m, users, ctx),
    h("section", { class: "panel message" }, [
      h("dl", { class: "message__meta" }, [
        h("dt", {}, "お名前"),
        h("dd", {}, m.name),
        h("dt", {}, "メール"),
        h("dd", {}, h("a", { href: `mailto:${encodeURIComponent(m.email).replace("%40", "@")}` }, m.email)),
        h("dt", {}, "届いた日時"),
        h("dd", {}, when(m.at, true)),
        m.lang === "en" ? h("dt", {}, "言葉") : null,
        m.lang === "en" ? h("dd", {}, "英語のページから") : null,
      ]),
      // 中身は送った人が書いた文字なので，そのまま文字として出す（HTML として扱わない）
      h("div", { class: "message__body" }, m.message),
      h("div", { class: "message__actions" }, [
        h("a", { class: "btn btn--primary", href: replyUrl }, "メールで返信する"),
        h("button", { type: "button", class: "btn", onclick: markUnread }, "未読に戻す"),
        h("button", { type: "button", class: "btn btn--danger", onclick: remove }, [icon("trash", { size: 18 }), "削除"]),
      ]),
      h("p", { class: "hint" }, "「メールで返信する」を押すと，パソコンのメールソフトが，宛先と件名が入った状態で開きます．研究室のメールアドレスから送ってください．"),
    ])
  );
}

function problem(e) {
  if (e instanceof MessagesError && e.code === "forbidden") {
    return [
      h("section", { class: "panel empty" }, [
        h("span", { class: "empty__icon" }, icon("mail", { size: 32 })),
        h("h2", {}, "お問い合わせを読む権限がありません"),
        h("p", {}, "お問い合わせには個人の情報（名前・メールアドレス）が入っているので，管理者と「お問い合わせ担当」の人だけが読めます．"),
        h("p", { class: "hint" }, "読む必要があるときは，編集画面の管理者に「アカウント」で「お問い合わせ担当」を付けてもらい，ログインIDとパスワードでログインしてください．"),
      ]),
    ];
  }
  if (e instanceof MessagesError && e.code === "not_configured") {
    return [
      h("section", { class: "panel empty" }, [
        h("span", { class: "empty__icon" }, icon("mail", { size: 32 })),
        h("h2", {}, "お問い合わせを受け付ける準備がまだです"),
        h("p", {}, "サイトの担当者が Cloudflare に保管庫（KV）を作り，ログインの仲立ち（Worker）につなぐと，フォームから届いた内容がここに出ます．"),
        h("p", { class: "hint" }, "くわしい手順は auth-worker/README.md の「6.」にあります．"),
      ]),
    ];
  }
  return [h("p", { class: "notice notice--error" }, [h("strong", {}, "読み込めませんでした．"), " ", e.message])];
}

function when(iso, long = false) {
  const d = new Date(iso);
  const date = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (long) return `${date} ${time}`;
  const min = (Date.now() - d) / 60000;
  if (min < 60) return `${Math.max(1, Math.round(min))}分前`;
  if (min < 24 * 60) return `${Math.round(min / 60)}時間前`;
  return date;
}
