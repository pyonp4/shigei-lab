---
page: research5.html
order: 5
hidden: true
category: vision
tag_ja: 文化財保全 × AI
tag_en: Cultural Heritage Conservation × AI
title_ja: 熊本城石垣の安定性評価における機械学習を用いた省力化
title_en: Streamlining the Stability Assessment of Kumamoto Castle’s Stone Walls Using Machine Learning
researcher_ja: 出永 貴之
researcher_en: Idenaga Takayuki
card:
  image: images/research5/card.jpg
  title_ja: 熊本城石垣の安定性評価
  title_en: Stability assessment of Kumamoto Castle’s stone walls
  summary_ja: 画像認識 AI と3次元計測データを用いて，熊本城の石垣を構成する石の安定性を効率的に評価します．
  summary_en: Using image-recognition AI and 3D measurement data, we efficiently assess the stability of the stones that make up the walls of Kumamoto Castle.
description: 画像認識 AI と3次元計測データを用いて熊本城の石垣の安定性に関する指標を推定し，現地調査・評価作業の省力化を目指す研究の紹介ページです．
lead_ja: 画像認識 AI と3次元計測データを用いて熊本城の石垣の安定性に関する指標を推定し，現地調査・評価作業の省力化を目指す
lead_en: We aim to reduce the labour of on-site surveys and assessment by estimating indicators of the stability of Kumamoto Castle’s stone walls using image-recognition AI and 3D measurement data.
keywords_ja: 機械学習／画像セグメンテーション／SAM（Segment Anything Model）／LiDAR（3次元点群）／石垣の安定性評価／文化財保全
keywords_en: Machine Learning／Image Segmentation／SAM (Segment Anything Model)／LiDAR (3D Point Cloud)／Stability Assessment of Stone Walls／Cultural Heritage Conservation
body_ja: |-
  ## はじめに

  熊本城の石垣は，歴史的な建造物です．石垣を安全に保存・管理するためには，石垣を構成する一つひとつの石の状態を適切に把握することが重要です．現在，その把握には，石をたたいて状態を調べる現地での打撃試験や，計測・解析が必要で，多くの作業負担がかかります．

  もし AI と3次元計測データで石の安定性を評価できれば，こうした作業負担を減らし，石垣の点検や維持管理を効率化できます．文化財の長期的な保全への貢献も期待されます．

  ## 石垣の画像の解析：インスタンスセグメンテーションと回帰

  本研究では，AI に2つの処理を行わせます．1つ目は，画像中の石を1個ずつ識別・抽出する<strong>インスタンスセグメンテーション（Instance Segmentation）</strong>です．画像の中の「石」の部分をまとめて見つけるだけでなく，石を1個ずつ区別して切り出します．この処理には，画像の中のさまざまな物体を切り出せる画像認識 AI <strong>SAM（Segment Anything Model）</strong>を用います．

  2つ目は，数値を予測する<strong>回帰（Regression）</strong>です．石の形の特徴から，安定性に関する指標を推定します．石の形は，レーザーを当てて物の形を3次元の点の集まり（3次元点群）として計測する **LiDAR** で調べます．

  ![熊本城の石垣の一部を正面から撮影した写真．大小さまざまな石が積まれ，石に番号が書かれている．](images/research5/fig1.jpg "図1：研究対象である熊本城の石垣の一部．")

  ## 研究内容

  本研究では，AI と3次元計測データを用いて石垣の安定性に関する指標を推定し，現地調査・評価作業の省力化を実現することを目的としています．本研究は，大きく4つの段階で行います．

  <div class="point-list">

  1. <strong>計測：</strong>熊本城の石垣を，写真と LiDAR（レーザー計測）で計測します．
  2. <strong>石の抽出：</strong>画像認識 AI「SAM」を用いて，写真に写る石を1個ずつ抽出します．
  3. <strong>特徴の数値化：</strong>抽出した石と3次元点群を対応付けます．そして，石の大きさ・傾き・張り出し量などの特徴を数値にします．
  4. <strong>安定性の推定：</strong>石の形の特徴と，打撃試験による計測結果を機械学習に利用し，安定性に関する指標の推定を目指します．

  </div>

  ![石垣の写真の上で，SAM が抽出した石が1個ずつ色付きの領域と赤い輪郭で示され，番号が付けられている．](images/research5/fig2.jpg "図2：画像認識 AI「SAM」による築石（石垣の表面に積まれた石）の半自動抽出結果．色が付き，赤い線で囲まれた部分が，1個ずつ抽出された石を表します．")

  ## 参考文献

  1. <span lang="en">A. Dreier, A. Tobies, H. Kuhlmann, and L. Klingbeil, “Stone instance segmentation of rubble masonry based on laser scanning point clouds,” *Measurement*, vol. 242, 115905, 2025.</span>
  2. <span lang="en">A. Kirillov et al., “Segment Anything,” *Proceedings of the IEEE/CVF International Conference on Computer Vision (ICCV)*, pp. 4015–4026, 2023.</span>
  3. <span lang="en">N. Ravi et al., “SAM 2: Segment Anything in Images and Videos,” *International Conference on Learning Representations (ICLR)*, 2025.</span>
body_en: |-
  ## Introduction

  The stone walls of Kumamoto Castle are a historic structure. To preserve and manage them safely, it is important to properly understand the condition of each stone that makes up the walls. At present, this involves on-site hammering tests, in which stones are struck to examine their condition, as well as measurement and analysis, all of which place a heavy workload on people.

  If AI and 3D measurement data could be used to assess the stability of the stones, this workload could be reduced, making inspection and maintenance of the stone walls more efficient. This research is also expected to contribute to the long-term conservation of cultural heritage.

  ## Analysing Stone Wall Images: Instance Segmentation and Regression

  This research has AI perform two tasks. The first is **instance segmentation**: the task of identifying and extracting each stone in an image one by one. Rather than simply finding the areas that are “stone”, it distinguishes each individual stone. For this, we use **SAM (Segment Anything Model)**, an image-recognition AI that can cut out a wide variety of objects in images.

  The second is **regression**: the task of predicting a numerical value. From the shape features of each stone, the AI estimates indicators of its stability. The shape features are obtained from **LiDAR**, a device that shines laser light on objects and measures their shape as a collection of points in 3D space (a 3D point cloud).

  ![Photo of part of a stone wall of Kumamoto Castle taken from the front. Stones of various sizes are stacked, with numbers written on them.](images/research5/fig1.jpg "Figure 1: Part of the stone walls of Kumamoto Castle studied in this research.")

  ## Research

  The aim of this research is to estimate indicators of the stability of the stone walls using AI and 3D measurement data, and thereby reduce the labour of on-site surveys and assessment. The research proceeds in four steps.

  <div class="point-list">

  1. **Measurement:** the stone walls of Kumamoto Castle are measured with photographs and LiDAR (laser measurement).
  2. **Extracting stones:** the image-recognition AI SAM is used to extract each stone in the photographs one by one.
  3. **Quantifying features:** the extracted stones are matched with the 3D point cloud, and features such as the size, tilt and protrusion of each stone are turned into numbers.
  4. **Estimating stability:** the shape features of the stones and the results of hammering tests are used for machine learning, with the goal of estimating indicators of stability.

  </div>

  ![On the photo of the stone wall, each stone extracted by SAM is shown as a coloured region with a red outline and a number.](images/research5/fig2.jpg "Figure 2: Semi-automatic extraction of wall stones by the image-recognition AI SAM. The coloured areas outlined in red are the stones extracted one by one.")

  ## References

  1. A. Dreier, A. Tobies, H. Kuhlmann, and L. Klingbeil, “Stone instance segmentation of rubble masonry based on laser scanning point clouds,” *Measurement*, vol. 242, 115905, 2025.
  2. A. Kirillov et al., “Segment Anything,” *Proceedings of the IEEE/CVF International Conference on Computer Vision (ICCV)*, pp. 4015–4026, 2023.
  3. N. Ravi et al., “SAM 2: Segment Anything in Images and Videos,” *International Conference on Learning Representations (ICLR)*, 2025.
---
