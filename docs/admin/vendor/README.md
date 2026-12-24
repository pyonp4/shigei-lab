# 編集画面で使う部品（外の配信元から毎回読まず，ここに置く）

| ファイル | 部品 | 版 | ライセンス | 入手元 |
|---|---|---|---|---|
| `Sortable.min.js` | SortableJS（ドラッグで並び替え） | 1.15.7 | MIT | https://cdnjs.cloudflare.com/ajax/libs/Sortable/1.15.7/Sortable.min.js |
| `cropper.min.js`，`cropper.min.css` | Cropper.js（写真の切り抜き） | 1.7.0 | MIT | https://cdnjs.cloudflare.com/ajax/libs/cropperjs/1.7.0/ |
| `marked.min.js` | marked（ニュースの本文 Markdown → HTML） | 18.4.4 | MIT | https://cdn.jsdelivr.net/npm/marked@18.4.4/lib/marked.umd.js |
| `purify.min.js` | DOMPurify（本文の危ないタグを消す） | 3.5.2 | Apache-2.0 / MPL-2.0 | https://cdn.jsdelivr.net/npm/dompurify@3.5.2/dist/purify.min.js |
| `yaml.js` | yaml（content/ のデータの読み書き） | 2.9.1 | ISC | https://cdn.jsdelivr.net/npm/yaml@2.9.1/+esm |

版を上げるときは，同じ入手元から新しい版を取ってきて入れ替え，この表を直す．
