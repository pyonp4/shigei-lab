// パスワードを変える（#/password）．仮のパスワードでログインした人は，ログインの直後にこの画面が出る
import { h } from "../ui.js";
import { changePassword } from "../auth.js";

export async function render(main, ctx) {
  const first = !!ctx.first;
  const status = h("p", { class: "form-status", role: "alert" });
  const button = h("button", { type: "submit", class: "btn btn--primary" }, "パスワードを変える");
  const input = (name, label, autocomplete, hint) =>
    h("div", { class: "field" }, [
      h("label", { for: `pw-${name}` }, label),
      hint ? h("p", { class: "hint", id: `pw-${name}-hint` }, hint) : null,
      h("input", { id: `pw-${name}`, name, type: "password", autocomplete, maxlength: "64", required: true, "aria-describedby": hint ? `pw-${name}-hint` : null }),
    ]);
  const form = h("form", { class: "panel password-form", novalidate: true }, [
    // ブラウザのパスワード保存が，どの ID のパスワードかを分かるように
    h("input", { type: "text", name: "username", autocomplete: "username", value: ctx.user.login, hidden: true }),
    input("current", first ? "仮のパスワード" : "今のパスワード", "current-password"),
    input("next", "新しいパスワード", "new-password", "12文字以上．ほかのサイトで使っているものや，ログインIDを含むものは使えません．覚えやすい言葉を3つ4つつなげると，長くても覚えやすくなります．"),
    input("next2", "新しいパスワード（確認）", "new-password"),
    h("label", { class: "check" }, [
      h("input", {
        type: "checkbox",
        onchange: (e) => form.querySelectorAll('input[name^="next"], input[name="current"]').forEach((i) => (i.type = e.target.checked ? "text" : "password")),
      }),
      "パスワードを表示する",
    ]),
    status,
    button,
  ]);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = (k) => form.elements[k].value;
    const say = (text, focus) => {
      status.textContent = text;
      form.elements[focus]?.focus();
    };
    if (!v("current")) return say(`${first ? "仮の" : "今の"}パスワードを入れてください．`, "current");
    if (v("next").length < 12) return say("新しいパスワードは12文字以上にしてください．", "next");
    if (v("next") !== v("next2")) return say("新しいパスワードと確認のパスワードが違います．", "next2");
    button.disabled = true;
    status.textContent = "";
    try {
      await changePassword(v("current"), v("next"));
      form.reset();
      ctx.toast("パスワードを変えました．ほかの端末でのログインは切れました");
      if (first) return ctx.done();
      status.textContent = "";
      main.querySelector(".password-done")?.removeAttribute("hidden");
    } catch (err) {
      say(`${err.message}．`, err.code === "wrong_current" ? "current" : "next");
    }
    button.disabled = false;
  });

  main.replaceChildren(
    h("div", { class: "page-head" }, [
      h("div", {}, [
        h("h1", {}, first ? "はじめに，パスワードを変えてください" : "パスワードを変える"),
        h(
          "p",
          { class: "lead" },
          first
            ? `${ctx.user.name} さん，ようこそ．いま使ったのは管理者が出した仮のパスワードです．自分だけが知っているパスワードに変えると，編集画面が使えるようになります．`
            : "変えると，ほかの端末（パソコンやスマホ）でのログインはすべて切れます．"
        ),
      ]),
    ]),
    h("p", { class: "notice password-done", hidden: true }, "パスワードを変えました．次から新しいパスワードでログインしてください．"),
    form
  );
  form.elements.current.focus();
}
