// ドラッグで並び替え（SortableJS）．list の子要素の順番と arr の順番を合わせ，動かしたら after() を呼ぶ
// つかめるのは .drag-handle（スマホでは画面のスクロールと区別するため）
let ready;
function load() {
  ready ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = new URL("../vendor/Sortable.min.js", import.meta.url).href;
    s.onload = () => resolve(window.Sortable);
    s.onerror = () => reject(new Error("並び替えの道具を読み込めませんでした"));
    document.head.append(s);
  });
  return ready;
}

export function sortable(list, arr, after) {
  load().then((Sortable) =>
    Sortable.create(list, {
      handle: ".drag-handle",
      animation: 150,
      ghostClass: "is-ghost",
      chosenClass: "is-chosen",
      onEnd: (e) => {
        if (e.oldIndex === e.newIndex) return;
        const [item] = arr.splice(e.oldIndex, 1);
        arr.splice(e.newIndex, 0, item);
        after();
      },
    })
  );
}
