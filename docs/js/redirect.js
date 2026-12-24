// 移ったページ（古い URL）から，<link rel="canonical"> に書いた新しいページへすぐ移す．#… はそのまま引き継ぐ
// JavaScript が動かないときは，<meta http-equiv="refresh"> で移る
(function () {
  var link = document.querySelector('link[rel="canonical"]');
  if (link) location.replace(link.getAttribute("href") + location.hash);
})();
