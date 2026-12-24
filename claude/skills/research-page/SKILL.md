---
name: research-page
description: 研究室サイトに、研究紹介ページ（content/research/researchN.md から docs/researchN.html が自動で作られる）を RESEARCH_GUIDE.md の構成で作る。「研究紹介ページを作って」「自分の研究を載せたい」「フォームの回答からページを作って」などのときに使う。
---

# 研究紹介ページを作る

ルールはすべて、リポジトリ直下の `RESEARCH_GUIDE.md` にある。最初にそれと `content/research/research1.md`（書き方と文体のお手本）を読み、そのとおりに作る。`docs/research*.html` は自動で作られるので、直接書き換えない。
節の構成は `RESEARCH_GUIDE.md` の「2. ページの構成」に従う。お手本にある「今後の展望」「研究業績」の節は作らず、工夫した点や難しい点も書かない。

1. `RESEARCH_GUIDE.md` の「1. 用意するもの」の質問のうち、まだ答えがないものをまとめて質問する。Google フォームの回答を貼ってもらってもよい。図の画像は、ファイルのパスを教えてもらう。
2. 「2. ページの構成」「3. 文章のルール」に従い、日本語と英語の原稿を書く。答えにない数値や成果は書かず、【要確認：〇〇】と書いて残す。
3. 「5. ページにする手順」のやり方Bに従い、`content/research/research<番号>.md` を作り（画像は `docs/images/research<番号>/`）、`npm run build:research` でページ・カード・「他の研究」を作る。`npm run check:research` が通ることを確かめる。
4. 画面幅 1280px と 375px で表示を確かめ、「6. 公開前チェック」の結果を報告する。

作業は `CLAUDE.md` のブランチ運用に従う（main で作業しない）。
