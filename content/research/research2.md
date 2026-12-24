---
page: research2.html
order: 2
hidden: false
category: vision
tag_ja: 災害 × AI
tag_en: Disaster × AI
title_ja: YOLOv8 を用いた地図画像からの土砂災害警戒区域の推定
title_en: Estimation of Sediment Disaster Prone Areas Using YOLOv8 from Map Images
researcher_ja: 山下 旺亮
researcher_en: Yamashita Osuke
card:
  image: images/research2/card.png
  title_ja: AIによる土砂災害警戒区域の推定
  title_en: AI-based estimation of sediment disaster prone areas
  summary_ja: YOLOv8 を用いて地図画像から土砂災害が起こりうる危険箇所を推定し，土砂災害警戒区域の推定精度の向上を目指します．
  summary_en: We use AI to estimate places where sediment disasters could occur from map images, aiming to improve the accuracy of estimating sediment disaster prone areas.
short_ja: 土砂災害警戒区域の推定
short_en: Estimating sediment disaster prone areas
description: YOLOv8 による画像セグメンテーションで，地図画像から土砂災害警戒区域を推定する研究の紹介ページです．区域の指定にかかる専門家の労力と時間の削減が期待されます．
lead_ja: 機械学習モデル YOLOv8 を用いて地図画像から土砂災害が起こりうる危険箇所を推定．機械学習による土砂災害警戒区域の推定精度の向上を目指す．
lead_en: Using the machine learning model YOLOv8, we estimate places where sediment disasters could occur from map images. We aim to improve the accuracy of estimating sediment disaster prone areas with machine learning.
keywords_ja: 機械学習／YOLOv8／土砂災害警戒区域／数値標高モデル（DEM）
keywords_en: Machine Learning／YOLOv8／Sediment Disaster Prone (SDP) Area／DEM
body_ja: |-
  ## はじめに

  急傾斜地の崩壊や土石流などの土砂災害は，人の命や住まいに大きな被害をもたらします．そのため危険な場所は**土砂災害警戒区域**として指定され，ハザードマップなどで住民に知らされています．この指定には，専門家の現地調査が必要です．

  しかし，調査すべき場所は数多くあり，区域の指定には膨大な労力と時間がかかります．そこで，AI が地図画像から土砂災害警戒区域を推定することで，専門家の労力と時間の削減ができると期待されています．

  ## 危険区域の領域推定：画像セグメンテーション

  本研究では，<strong>画像セグメンテーション（Image Segmentation）</strong>を用いて，土砂災害警戒区域の推定に取り組んでいます．画像セグメンテーションは，画像を細かな点（画素）の単位で見て，それぞれの画素が何にあたるかを判別する技術です．本研究では地図画像を入力し，各画素が土砂災害警戒区域かどうかを答えとして出します．

  AI のモデルには，物体検出に加えて画像セグメンテーションタスクが可能な **YOLOv8** を使用しています．地図画像は，地面の高さを細かな格子ごとに記録した<strong>数値標高モデル（Digital Elevation Model; DEM）</strong>をもとに作成しています．

  ## 研究内容

  本研究では，AI による土砂災害警戒区域の推定精度を向上させることを目的としています．本研究は，大きく2つの段階で行います．

  <div class="point-list">

  1. <strong>学習：</strong>地図画像と，実際の土砂災害警戒区域を AI に与え，区域の特徴を学ばせます．
  2. <strong>推定と評価：</strong>学習を終えた AI に，学習に使っていない地図画像から区域を推定させます．そして，推定した区域が実際の区域とどれだけ一致するかで，精度を評価します．

  </div>

  ![研究の流れの図．1. 地図画像と実際の警戒区域を YOLOv8 に与えて区域の特徴を学ばせる．2. 学習に使っていない地図画像で区域を推定させ，実際の区域と比べて，一致した区域・見逃した区域・余分に推定した区域を色分けして示す．](images/research2/fig1.png "図1：研究の流れ．AI に土砂災害警戒区域の特徴を学習させたあと，区域を推定させて精度を評価します．")

  ## 研究業績

  1. <span lang="en">O. Yamashita et al., “Application of YOLOv8 for Detecting Sediment Disaster Prone Areas From Map Images,” ICIC Express Letters Part B: Applications, pp. 767–774, 2026.</span>
  2. 重井 徳貴 他，“推定方法，推定システム及びプログラム，” 公開特許公報，<span class="nowrap">特開 2026-69440</span>，2026．
body_en: |-
  ## Introduction

  Sediment disasters such as steep slope failures and debris flows can cause serious damage to lives and homes. In Japan, dangerous places are therefore designated as **sediment disaster prone areas** and shown to residents on hazard maps. The designation requires on-site surveys by experts.

  However, there are a great many places to survey, and designating the areas takes an enormous amount of effort and time. Estimating sediment disaster prone areas from map images with AI is therefore expected to reduce the effort and time required of experts.

  ## Area Estimation in Map Images: Image Segmentation

  This research uses **image segmentation** to estimate sediment disaster prone areas. Image segmentation is a technique that examines an image pixel by pixel and decides what each pixel represents. Given a map image as input, the AI outputs whether each pixel belongs to a sediment disaster prone area.

  As the AI model, we use **YOLOv8**, which can perform image segmentation in addition to object detection. The map images are created from a **Digital Elevation Model (DEM)**, data that records the height of the ground surface on a fine grid.

  ## Research

  The aim of this research is to improve the accuracy of AI-based estimation of sediment disaster prone areas. The research proceeds in two steps.

  <div class="point-list">

  1. **Training:** map images and the actual sediment disaster prone areas are given to the AI, which learns the features of the areas.
  2. **Estimation and evaluation:** the trained AI estimates the areas on map images not used for training. We then evaluate its accuracy by how well the estimates match the actual areas.

  </div>

  ![Diagram of the research flow. 1. Map images and the actual prone areas are given to YOLOv8 so that it learns the features of the areas. 2. It estimates the areas on map images not used for training, and the estimates are compared with the actual areas, with matched, missed and extra areas shown in different colours.](images/research2/fig1.png "Figure 1: The flow of the research. The AI first learns the features of sediment disaster prone areas, then estimates the areas, and its accuracy is evaluated.")

  ## Publications

  1. O. Yamashita et al., “Application of YOLOv8 for Detecting Sediment Disaster Prone Areas From Map Images,” ICIC Express Letters Part B: Applications, pp. 767–774, 2026.
  2. 重井 徳貴 他，“推定方法，推定システム及びプログラム，” 公開特許公報，<span class="nowrap">特開 2026-69440</span>，2026．
---
