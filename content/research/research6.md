---
page: research6.html
order: 6
hidden: false
category: vision
tag_ja: インフラ管理 × AI
tag_en: Infrastructure Management × AI
title_ja: 機械学習を用いた微細ひび割れの検出精度向上に関する研究
title_en: Research on Improving the Detection Accuracy of Fine Cracks Using Machine Learning
researcher_ja: 黒木 勘太郎
researcher_en: Kuroki Kantaro
card:
  image: images/research6/card.jpg
  title_ja: 微細ひび割れの検出
  title_en: Detecting fine cracks
  summary_ja: コンクリート構造物の画像からひび割れを AI で検出し，微細なひび割れの見逃しや誤検出を減らします．
  summary_en: We use AI to detect cracks in images of concrete structures, reducing missed and false detections of fine cracks.
description: コンクリート構造物の画像からひび割れを AI で検出し，微細なひび割れの見逃しや誤検出を減らして検出精度の向上を目指す研究の紹介ページです．
lead_ja: コンクリート構造物の画像からひび割れを AI で検出し，微細なひび割れの見逃しや誤検出を減らして，検出精度の向上を目指す
lead_en: We aim to improve detection accuracy by using AI to detect cracks in images of concrete structures, reducing missed and false detections of fine cracks.
keywords_ja: 機械学習／画像セグメンテーション／YOLOv8-seg／ひび割れ
keywords_en: Machine Learning／Image Segmentation／YOLOv8-seg／Crack
body_ja: |-
  ## はじめに

  橋やトンネルなどのコンクリート構造物は，年月とともに劣化し，表面にひび割れが生じます．ひび割れを早く見つけることは，構造物を安全に使い続けるために大切です．現在，ひび割れの点検は主に，人が目で見て確かめる目視点検で行われています．

  しかし，目視点検には多くの労力と時間がかかります．もし AI が画像からひび割れを検出できれば，点検にかかる労力と時間を減らし，インフラの効率的な維持管理に貢献できると期待されます．

  ## ひび割れの領域検出：画像セグメンテーション

  ひび割れは，細く，形の決まっていない線です．そこで本研究では，画像を細かな点（画素）の単位で見て，それぞれの画素がひび割れかどうかを判別する<strong>画像セグメンテーション（Image Segmentation）</strong>に取り組んでいます．AI のモデルには，画像の中の物体を見つけ，その形を画素の単位で切り出せる **YOLOv8-seg** を用います．

  ![コンクリート表面の写真．縦に走るひび割れが赤く着色され，crack と書かれた赤い枠で囲まれている．](images/research6/fig1.jpg "図1：YOLOv8-seg によるコンクリート表面のひび割れ検出例．赤色の枠や着色部分は，モデルがひび割れと予測した箇所を示します．")

  ## 研究内容

  本研究では，機械学習による微細なひび割れの見逃しや誤検出を減らし，検出精度を向上させることを目的としています．本研究は，大きく2つの段階で行います．

  <div class="point-list">

  1. <strong>学習：</strong>ひび割れが写った画像を AI に与え，ひび割れの特徴を学ばせます．
  2. <strong>検出と評価：</strong>学習に使っていないテスト画像からひび割れを検出し，精度を評価します．

  </div>

  ## 参考文献

  1. 川畑 琉皇，「深層学習によるひび割れ検出とひび割れ幅推定に関する研究」，鹿児島大学大学院理工学研究科 修士論文，2026年3月．
body_en: |-
  ## Introduction

  Concrete structures such as bridges and tunnels deteriorate over the years, and cracks appear on their surfaces. Finding cracks early is important for using structures safely. At present, cracks are mainly inspected visually by people.

  However, visual inspection takes a great deal of effort and time. If AI could detect cracks in images, it is expected to reduce the effort and time of inspection and contribute to the efficient maintenance of infrastructure.

  ## Crack Area Detection: Image Segmentation

  Cracks are thin lines with irregular shapes. This research therefore tackles **image segmentation**: the task of examining an image pixel by pixel and deciding whether each pixel is part of a crack. As the AI model, we use **YOLOv8-seg**, a model that can find objects in an image and cut out their shapes pixel by pixel.

  ![Photo of a concrete surface. A vertical crack is coloured red and enclosed in a red box labelled “crack”.](images/research6/fig1.jpg "Figure 1: An example of crack detection on a concrete surface by YOLOv8-seg. The red boxes and coloured areas show where the model predicted cracks.")

  ## Research

  The aim of this research is to reduce missed and false detections of fine cracks by machine learning and improve detection accuracy. The research proceeds in two steps.

  <div class="point-list">

  1. **Training:** images of cracks are given to the AI, which learns the features of cracks.
  2. **Detection and evaluation:** the AI detects cracks in test images not used for training, and its accuracy is evaluated.

  </div>

  ## References

  1. 川畑 琉皇，「深層学習によるひび割れ検出とひび割れ幅推定に関する研究」，鹿児島大学大学院理工学研究科 修士論文，2026年3月．
---
