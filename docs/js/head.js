// 表示する前に決めておくこと（ちらつき防止）．<head> の中で，defer を付けずに読み込む
// （以前は各ページの <script> に直接書いていたが，Content Security Policy でページ内のスクリプトを禁止するため，このファイルに移した）
(function () {
  var root = document.documentElement;
  // Lucian の登場アニメーション用（JavaScript が動くときだけ最初に隠す）
  root.classList.add("lx-js");
  // トップの写真を時間帯で切り替える（写真が入れ替わって見えないよう，表示する前に決める．トップ以外では使わない）
  // 午前（5～11時）は morning，昼（12～16時）は day，夕方～夜（17～翌4時）は evening
  var h = new Date().getHours();
  root.dataset.heroTime = h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "day" : "evening";
  // 保存した文字サイズを反映する．まだ選んでいない人は「小」で表示する
  var fs = "small";
  try {
    fs = localStorage.getItem("fontSize") || "small";
  } catch (e) {
    // 保存できない環境では「小」
  }
  if (fs === "small" || fs === "large") root.dataset.fontSize = fs;
})();
