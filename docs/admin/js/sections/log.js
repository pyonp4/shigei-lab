// 操作の記録（管理者だけ）：だれが，いつ，何をしたか（ログイン・保存・アカウントの変更）．1年たつと消える
import { h } from "../ui.js";
import { icon } from "../icons.js";
import { listLog, ACTION_NAMES } from "../auth.js";

const FILTERS = [
  ["all", "すべて", () => true],
  ["fail", "失敗", (a) => /_fail$/.test(a)],
  ["login", "ログイン", (a) => /^(login|logout|setup)/.test(a)],
  ["save", "保存", (a) => a === "save"],
  ["account", "アカウント・パスワード", (a) => /^(account|password)/.test(a)],
];

export async function render(main) {
  const head = h("div", { class: "page-head" }, [
    h("div", {}, [
      h("h1", {}, "操作の記録"),
      h("p", { class: "lead" }, "だれが，いつ，何をしたかの記録です（新しい順．1年たつと消えます）．知らない人のログインや，失敗が続いていないかを確かめられます．"),
    ]),
  ]);
  let items;
  try {
    items = (await listLog()).items;
  } catch (e) {
    main.replaceChildren(head, h("p", { class: "notice notice--error" }, `${e.message}．`));
    return;
  }
  let filter = "all";
  const list = h("ul", { class: "logs" });
  const draw = () => {
    const test = FILTERS.find((f) => f[0] === filter)[2];
    const shown = items.filter((i) => test(i.action));
    list.replaceChildren(
      ...(shown.length
        ? shown.map((i) => {
            const failed = /_fail$/.test(i.action);
            return h("li", { class: `log${failed ? " log--fail" : ""}` }, [
              icon(failed ? "warn" : i.action === "save" ? "ok" : "info", { size: 18 }),
              h("div", {}, [
                h("p", { class: "log__what" }, [h("strong", {}, i.who), ` ${ACTION_NAMES[i.action] || i.action}`]),
                i.detail ? h("p", { class: "log__detail" }, i.detail) : null,
              ]),
              h("time", { class: "log__when", datetime: i.at }, when(i.at)),
            ]);
          })
        : [h("li", { class: "status" }, [icon("info", { size: 20 }), "当てはまる記録はありません．"])])
    );
  };
  const chips = h(
    "div",
    { class: "chips", role: "group", "aria-label": "記録の種類" },
    FILTERS.map(([key, label]) =>
      h(
        "button",
        {
          type: "button",
          class: "chip",
          "aria-pressed": String(key === filter),
          onclick: (e) => {
            filter = key;
            chips.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", "false"));
            e.currentTarget.setAttribute("aria-pressed", "true");
            draw();
          },
        },
        label
      )
    )
  );
  const fails = items.filter((i) => i.action === "login_fail" && Date.now() - Date.parse(i.at) < 7 * 864e5).length;
  main.replaceChildren(
    head,
    fails >= 10 ? h("p", { class: "notice notice--error" }, `この7日間に，ログインの失敗が${fails}回あります．心当たりがないときは，パスワードを変えるよう皆に伝えてください．`) : "",
    h("section", { class: "panel" }, [chips, list])
  );
  draw();
}

function when(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${pad(d.getMinutes())}`;
}
