// 画面の上に出す窓（<dialog>）．openDialog(...) は，押したボタンの value を返す
import { h } from "./ui.js";

export function openDialog({ title, body, actions = [{ label: "閉じる", value: null }], wide = false, onOpen, onClose }) {
  return new Promise((resolve) => {
    const titleId = `dlg-${Math.random().toString(36).slice(2)}`;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      dlg.close();
      onClose?.();
      dlg.remove();
      resolve(value);
    };
    const buttons = actions.map((a) =>
      h(
        "button",
        {
          type: "button",
          class: `btn${a.primary ? " btn--primary" : ""}${a.danger ? " btn--danger" : ""}`,
          onclick: async () => {
            if (typeof a.value !== "function") return finish(a.value);
            try {
              const v = await a.value();
              if (v !== undefined) finish(v); // undefined を返したら閉じない（入力ミスなど）
            } catch (e) {
              alert(e.message);
            }
          },
        },
        a.label
      )
    );
    const dlg = h("dialog", { class: `dlg${wide ? " dlg--wide" : ""}`, "aria-labelledby": titleId }, [
      h("div", { class: "dlg__head" }, [
        h("h2", { id: titleId }, title),
        h("button", { type: "button", class: "dlg__close", "aria-label": "閉じる", onclick: () => finish(null) }, "×"),
      ]),
      h("div", { class: "dlg__body" }, body),
      h("div", { class: "dlg__foot" }, buttons),
    ]);
    dlg.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    onOpen?.(dlg);
  });
}

export const confirmDialog = (message, okLabel = "はい", { danger = false } = {}) =>
  openDialog({
    title: "確認",
    body: h("p", {}, message),
    actions: [
      { label: "やめる", value: false },
      { label: okLabel, value: true, primary: !danger, danger },
    ],
  });
