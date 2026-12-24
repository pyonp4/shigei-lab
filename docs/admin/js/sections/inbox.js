// お問い合わせ：サイトのフォームから届いた内容を読み，メールで返信する
//   #/inbox        … 一覧（新しい順．まだ読んでいないものは太字と「未読」）
//   #/inbox/<id>   … 1件の中身（開くと既読になる）
// 読めるのは管理者と「お問い合わせ担当」の人だけ（Worker が確かめる．メニューにも出さない）
import { h } from "../ui.js";
import { icon } from "../icons.js";
import { confirmDialog } from "../dialog.js";
import { listMessages, getMessage, setRead, deleteMessage, MessagesError } from "../messages.js";
import { refreshBadges } from "../app.js";

export async function render(main, ctx) {
  const id = ctx.params[0];
  return id ? renderOne(main, ctx, id) : renderList(main, ctx);
}

const head = (lead) =>
  h("div", { class: "page-head" }, h("div", {}, [h("h1", {}, "お問い合わせ"), h("p", { class: "lead" }, lead)]));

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
  main.replaceChildren(
    head(
      `サイトのお問い合わせフォームから届いた内容です．返信は，開いた画面の「メールで返信する」から，自分のメールで送ってください．届いた日から${data.retentionDays || 180}日たつと自動で削除されます．`
    ),
    data.demo ? h("p", { class: "notice" }, "お試しモードなので，見本のお問い合わせを出しています．") : "",
    h("section", { class: "panel", "aria-labelledby": "inbox-h" }, [
      h("div", { class: "panel__head" }, [
        h("h2", { id: "inbox-h" }, ["届いたもの", h("span", { class: "badge" }, `${items.length}件`)]),
        data.unread ? h("span", { class: "count" }, `まだ読んでいないもの ${data.unread}件`) : null,
      ]),
      items.length
        ? h(
            "ul",
            { class: "inbox" },
            items.map((m) =>
              h("li", { class: `inbox__item${m.read ? "" : " is-unread"}` }, [
                h("a", { href: `#/inbox/${encodeURIComponent(m.id)}` }, [
                  h("span", { class: "inbox__top" }, [
                    m.read ? null : h("span", { class: "badge badge--new" }, "未読"),
                    h("span", { class: "inbox__subject" }, m.subject || "（件名なし）"),
                  ]),
                  h("span", { class: "inbox__meta" }, `${m.name}・${when(m.at)}`),
                ]),
              ])
            )
          )
        : h("p", { class: "status" }, [icon("info", { size: 20 }), "まだお問い合わせはありません．"]),
    ])
  );
}

async function renderOne(main, ctx, id) {
  let m;
  try {
    m = await getMessage(id);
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
    h("p", { class: "crumbs" }, [h("a", { href: "#/" }, "ダッシュボード"), " ＞ ", h("a", { href: "#/inbox" }, "お問い合わせ"), " ＞ 中身"]),
    h("h1", {}, m.subject || "（件名なし）"),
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
        m.expires ? h("dt", {}, "自動で削除") : null,
        m.expires ? h("dd", {}, `${when(m.expires, true).split(" ")[0]}ごろ（届いた日から決まった日数で消えます）`) : null,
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
