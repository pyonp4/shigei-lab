// アカウント（管理者だけ）：編集画面にログインできる人の追加・変更・削除，仮のパスワードの出し直し
import { h } from "../ui.js";
import { icon } from "../icons.js";
import { openDialog, confirmDialog } from "../dialog.js";
import { listAccounts, createAccount, updateAccount, deleteAccount, ROLE_NAMES } from "../auth.js";

const ID_RULE = /^[a-z0-9_-]{3,32}$/;

export async function render(main, ctx) {
  const head = h("div", { class: "page-head" }, [
    h("div", {}, [
      h("h1", {}, "アカウント"),
      h("p", { class: "lead" }, "編集画面にログインできる人です．追加すると仮のパスワードが出るので，本人に伝えてください．本人は最初のログインで自分のパスワードに変えます．"),
    ]),
    h("div", { class: "page-head__actions" }, h("button", { type: "button", class: "btn btn--primary", onclick: () => add(ctx, () => render(main, ctx)) }, [icon("plus", { size: 18 }), "アカウントを追加"])),
  ]);
  let data;
  try {
    data = await listAccounts();
  } catch (e) {
    main.replaceChildren(head, h("p", { class: "notice notice--error" }, `${e.message}．`));
    return;
  }
  const reload = () => render(main, ctx);
  const items = data.items;
  main.replaceChildren(
    head,
    h("section", { class: "panel", "aria-labelledby": "acc-h" }, [
      h("div", { class: "panel__head" }, [h("h2", { id: "acc-h" }, ["ログインできる人", h("span", { class: "badge" }, `${items.length}人`)])]),
      h("ul", { class: "accounts" }, items.map((u) => row(u, data.me, ctx, reload))),
    ]),
    h("section", { class: "panel" }, [
      h("h2", {}, "役割について"),
      h("dl", { class: "roles" }, [
        h("dt", {}, "編集者"),
        h("dd", {}, "サイトの編集，アクセス解析を見る，自分のパスワードを変える．"),
        h("dt", {}, "管理者"),
        h("dd", {}, "編集者ができることに加えて，お問い合わせを読む，アカウントの追加・変更・削除，仮のパスワードの出し直し，操作の記録を見る．管理者は2人以上いると安心です．"),
        h("dt", {}, "お問い合わせ担当"),
        h("dd", {}, "編集者に付けると，お問い合わせ（名前・メールアドレスなどの個人の情報が入っています）を読んで返信できます．返信する人にだけ付けてください．「編集」から付け外しできます．"),
      ]),
    ])
  );
}

function row(u, me, ctx, reload) {
  const states = [];
  if (u.locked) states.push(h("span", { class: "acc-state acc-state--warn" }, [icon("warn", { size: 16 }), "ロック中（失敗が続いたため）"]));
  if (u.mustChange) states.push(h("span", { class: "acc-state" }, [icon("clock", { size: 16 }), "仮のパスワードのまま"]));
  return h("li", { class: "acc" }, [
    h("span", { class: "acc__avatar", "aria-hidden": "true" }, [...(u.name || "?")][0]),
    h("div", { class: "acc__main" }, [
      h("p", { class: "acc__name" }, [
        u.name,
        h("span", { class: `badge${u.role === "admin" ? " badge--admin" : ""}` }, ROLE_NAMES[u.role] || u.role),
        u.role !== "admin" && u.inbox ? h("span", { class: "badge" }, "お問い合わせ担当") : null,
        u.id === me ? h("span", { class: "badge" }, "自分") : null,
      ]),
      h("p", { class: "acc__meta" }, `ログインID：${u.id}・${u.lastLogin ? `最後のログイン ${when(u.lastLogin)}` : "まだログインしていません"}`),
      states.length ? h("p", { class: "acc__states" }, states) : null,
    ]),
    h("div", { class: "acc__tools" }, [
      u.locked
        ? h("button", { type: "button", class: "btn btn--small", onclick: () => act(ctx, reload, () => updateAccount(u.id, { unlock: true }), `${u.name} さんのロックを解きました`) }, "ロックを解く")
        : null,
      h("button", { type: "button", class: "btn btn--small", onclick: () => edit(u, ctx, reload) }, "編集"),
      h("button", { type: "button", class: "btn btn--small", onclick: () => reset(u, ctx, reload) }, "仮のパスワード"),
      u.id === me
        ? null
        : h("button", { type: "button", class: "btn btn--small btn--icon btn--danger", "aria-label": `${u.name} さんを削除`, title: "削除", onclick: () => remove(u, ctx, reload) }, icon("trash", { size: 18 })),
    ]),
  ]);
}

async function act(ctx, reload, fn, message) {
  try {
    await fn();
    ctx.toast(message);
    reload();
  } catch (e) {
    ctx.toast(e.message, { error: true });
  }
}

// 入力欄と，そのすぐ下の誤りの知らせ
function input(name, label, attrs = {}, hint) {
  return h("div", { class: "field" }, [
    h("label", { for: `acc-${name}` }, label),
    hint ? h("p", { class: "hint" }, hint) : null,
    h("input", { id: `acc-${name}`, name, ...attrs }),
  ]);
}
function roleChoice(current) {
  return h("fieldset", { class: "field" }, [
    h("legend", {}, "役割"),
    ...Object.entries(ROLE_NAMES).map(([value, label]) =>
      h("label", { class: "check" }, [h("input", { type: "radio", name: "role", value, checked: value === current }), label])
    ),
  ]);
}

// 「お問い合わせ担当」のチェック．管理者はいつでも読めるので，管理者を選んだときは押せないようにする
function inboxChoice(form, checked) {
  const box = h("input", { type: "checkbox", name: "inbox", checked: !!checked });
  const hint = h("p", { class: "hint" }, "");
  const sync = () => {
    const admin = form.elements.role?.value === "admin";
    box.disabled = admin;
    hint.textContent = admin ? "管理者は，いつでもお問い合わせを読めます．" : "付けると，お問い合わせ（個人の情報が入っています）を読んで返信できます．";
  };
  form.addEventListener("change", (e) => e.target.name === "role" && sync());
  queueMicrotask(sync);
  return h("div", { class: "field" }, [h("label", { class: "check" }, [box, "お問い合わせ担当にする"]), hint]);
}

async function add(ctx, reload) {
  const status = h("p", { class: "form-status", role: "alert" });
  const form = h("form", { novalidate: true, onsubmit: (e) => e.preventDefault() }, [
    input("id", "ログインID", { autocapitalize: "none", spellcheck: "false", maxlength: "32", autocomplete: "off" }, "半角の英小文字・数字・「-」「_」で3〜32文字．あとから変えられません．例：kadai-taro"),
    input("name", "表示名", { maxlength: "40", autocomplete: "off" }, "保存の履歴に残る名前です．例：鹿大 太郎"),
    roleChoice("editor"),
    status,
  ]);
  form.insertBefore(inboxChoice(form, false), status);
  let created = null;
  await openDialog({
    title: "アカウントを追加",
    body: form,
    actions: [
      { label: "やめる", value: null },
      {
        label: "追加して仮のパスワードを出す",
        primary: true,
        value: async () => {
          const id = form.elements.id.value.trim().toLowerCase();
          const name = form.elements.name.value.trim();
          if (!ID_RULE.test(id)) return fail(status, "ログインIDは半角の英小文字・数字・「-」「_」で3〜32文字にしてください．", form.elements.id);
          if (!name) return fail(status, "表示名を入れてください．", form.elements.name);
          try {
            const role = form.elements.role.value;
            created = await createAccount({ id, name, role, inbox: role !== "admin" && form.elements.inbox.checked });
            return true;
          } catch (e) {
            return fail(status, `${e.message}．`, e.code === "exists" ? form.elements.id : null);
          }
        },
      },
    ],
    onOpen: () => form.elements.id.focus(),
  });
  if (!created) return;
  await showPassword(created.user, created.password, "追加しました");
  reload();
}

function fail(status, message, focus) {
  status.textContent = message;
  focus?.focus();
  return undefined; // 窓は閉じない
}

async function edit(u, ctx, reload) {
  const status = h("p", { class: "form-status", role: "alert" });
  const form = h("form", { novalidate: true, onsubmit: (e) => e.preventDefault() }, [
    h("p", {}, `ログインID：${u.id}`),
    input("name", "表示名", { maxlength: "40", value: u.name, autocomplete: "off" }),
    roleChoice(u.role),
    status,
  ]);
  form.insertBefore(inboxChoice(form, u.inbox), status);
  const saved = await openDialog({
    title: `${u.name} さんのアカウント`,
    body: form,
    actions: [
      { label: "やめる", value: null },
      {
        label: "保存する",
        primary: true,
        value: async () => {
          const name = form.elements.name.value.trim();
          if (!name) return fail(status, "表示名を入れてください．", form.elements.name);
          try {
            const role = form.elements.role.value;
            // 管理者にするときは，チェックは変えない（管理者はいつでも読める）
            await updateAccount(u.id, { name, role, ...(role === "admin" ? {} : { inbox: form.elements.inbox.checked }) });
            return true;
          } catch (e) {
            return fail(status, `${e.message}．`);
          }
        },
      },
    ],
    onOpen: () => form.elements.name.focus(),
  });
  if (saved) {
    ctx.toast("保存しました");
    reload();
  }
}

async function reset(u, ctx, reload) {
  const ok = await confirmDialog(
    `${u.name} さんの仮のパスワードを出し直しますか？今のパスワードは使えなくなり，ログイン中の端末もすべてログアウトされます．`,
    "出し直す"
  );
  if (!ok) return;
  try {
    const res = await updateAccount(u.id, { resetPassword: true, unlock: !!u.locked });
    await showPassword(u, res.password, "仮のパスワードを出し直しました");
    reload();
  } catch (e) {
    ctx.toast(e.message, { error: true });
  }
}

async function remove(u, ctx, reload) {
  const ok = await confirmDialog(
    `${u.name} さん（${u.id}）のアカウントを削除しますか？この人は編集画面にログインできなくなります．これまでの保存の履歴は残ります．`,
    "削除する",
    { danger: true }
  );
  if (!ok) return;
  await act(ctx, reload, () => deleteAccount(u.id), `${u.name} さんのアカウントを削除しました`);
}

// 仮のパスワードは，この窓を閉じると二度と見られない
async function showPassword(u, password, title) {
  const copied = h("span", { class: "hint", role: "status" });
  await openDialog({
    title,
    body: [
      h("p", {}, `${u.name} さんに，次のログインIDと仮のパスワードを伝えてください．`),
      h("dl", { class: "temp-pass" }, [
        h("dt", {}, "ログインID"),
        h("dd", {}, h("code", {}, u.id)),
        h("dt", {}, "仮のパスワード"),
        h("dd", {}, [
          h("code", { class: "temp-pass__value" }, password),
          h(
            "button",
            {
              type: "button",
              class: "btn btn--small",
              onclick: async () => {
                try {
                  await navigator.clipboard.writeText(password);
                  copied.textContent = "コピーしました";
                } catch {
                  copied.textContent = "コピーできませんでした．手で書き写してください";
                }
              },
            },
            "コピー"
          ),
          copied,
        ]),
      ]),
      h("p", { class: "notice" }, "この窓を閉じると，仮のパスワードは二度と表示されません．できるだけ口頭など，記録に残らない方法で伝えてください．本人は最初のログインで自分のパスワードに変えます．"),
    ],
    actions: [{ label: "伝えたので閉じる", value: true, primary: true }],
  });
}

function when(iso) {
  const d = new Date(iso);
  const day = (x) => Math.floor((x - x.getTimezoneOffset() * 6e4) / 864e5);
  const days = day(new Date()) - day(d);
  if (days === 0) return `今日 ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (days === 1) return "昨日";
  return days < 7 ? `${days}日前` : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
