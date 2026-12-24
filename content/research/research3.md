---
page: research3.html
order: 3
hidden: true
category: vision
tag_ja: ロボット工学 × コンピュータビジョン
tag_en: Robotics × Computer Vision
title_ja: RGB-D・ステレオカメラを用いた Visual SLAM の自己位置推定精度と安定性の評価
title_en: Evaluation of Localization Accuracy and Stability in Visual SLAM Using RGB-D and Stereo Cameras
researcher_ja: 索 天章
researcher_en: Suo Tianzhang
card:
  image: images/research3/card.png
  title_ja: Visual SLAM による自己位置推定
  title_en: Localization with Visual SLAM
  summary_ja: RGB-D・ステレオカメラの画像で移動ロボットの自己位置を推定する Visual SLAM で，赤外線投光の有無が精度と安定性に与える影響を調べます．
  summary_en: Using RGB-D and stereo camera images, we estimate a mobile robot’s position with Visual SLAM and study how infrared projection affects its accuracy and stability.
description: RGB-D カメラやステレオカメラの画像から移動ロボットの自己位置を推定する Visual SLAM で，赤外線投光の有無が推定の精度と安定性に与える影響を調べる研究の紹介ページです．
lead_ja: RGB-D・ステレオカメラの画像で移動ロボットの自己位置を推定する Visual SLAM で，赤外線投光の有無が精度と安定性に与える影響の解明を目指す
lead_en: Using Visual SLAM, which estimates a mobile robot’s position from RGB-D and stereo camera images, we aim to clarify how infrared projection affects the accuracy and stability of localization.
keywords_ja: Visual SLAM／RGB-D カメラ／ステレオカメラ／ORB-SLAM3／自己位置推定／特徴点マッチング／移動ロボット
keywords_en: Visual SLAM／RGB-D Camera／Stereo Camera／ORB-SLAM3／Localization／Feature Matching／Mobile Robot
body_ja: |-
  ## はじめに

  移動ロボットが自分で動き回るには，「自分が今どこにいるか」を知る必要があります．屋外では GPS で位置を知ることができます．しかし屋内では GPS の電波が届かないため，GPS を使えません．

  もし GPS が使えない屋内でも，移動ロボットがカメラの画像から安定して自己位置を推定できれば，自律移動が可能になります．将来的には，物流，設備点検，災害対応などへの応用が期待できます．

  ## カメラ画像からの位置推定：Visual SLAM

  本研究では，<strong>Visual SLAM（Simultaneous Localization and Mapping）</strong>に取り組んでいます．Visual SLAM は，カメラの画像をもとに，カメラ（ロボット）の位置の推定と，周りの地図づくりを同時に行う技術です．まず，画像の中から，物の角や模様など目印になりやすい点（**特徴点**）を見つけます．次に，画像どうしで同じ特徴点を対応付けます．そして，特徴点の見え方の変化から，カメラがどう動いたかを計算し，自己位置を推定します．

  本研究では，Intel RealSense D435i という1台のカメラで，2種類の入力を比べます．**ステレオカメラ**は，左右2つの赤外線（IR）カメラの画像から，人の両目と同じしくみで奥行きを求めます．**RGB-D カメラ**は，カラー画像（RGB）と，各画素までの距離を表す深度画像を組にして使います．D435i の深度画像は，左右の IR 画像の対応から，カメラの内部で作られます．また D435i には，赤外線の模様を投影する IR 投影器があり，投影のオン・オフで IR 画像の見え方が変わります．

  ![Intel RealSense D435i の左右の IR カメラ，IR 投影器，RGB カメラから得た画像が，ステレオ入力と RGB-D 入力として ORB-SLAM3 に渡される流れを示した図．](images/research3/fig1.png "図1：Intel RealSense D435i を用いた Visual SLAM の実験構成．カメラから RGB-D 画像とステレオ画像を取得し，ORB-SLAM3 で自己位置と移動軌跡を推定します．青の線はステレオ入力，緑の線は RGB-D 入力の流れを表します．")

  ## 研究内容

  本研究では，カメラの撮影条件，特に赤外線投光の有無が，Visual SLAM の自己位置推定の精度と安定性に与える影響を明らかにすることを目的としています．本研究は，大きく4つの段階で行います．

  <div class="point-list">

  1. <strong>画像の取得：</strong>D435i カメラで，RGB-D 画像とステレオ画像を撮影します．
  2. <strong>自己位置の推定：</strong>撮影した画像を，公開されている Visual SLAM のソフトウェア ORB-SLAM3 に入力します．そして，カメラの自己位置と，移動した道のり（移動軌跡）を推定します．
  3. <strong>誤差の評価：</strong>実際の位置を表す正解データ（Ground Truth）と SLAM の推定結果を比べ，誤差を評価します．
  4. <strong>比較と分析：</strong>条件による結果の違いを比べ，分析します．

  </div>
body_en: |-
  ## Introduction

  For a mobile robot to move around on its own, it needs to know where it is right now. Outdoors, its position can be found with GPS. Indoors, however, GPS signals do not reach, so GPS cannot be used.

  If a mobile robot could estimate its own position stably from camera images even indoors without GPS, it could move autonomously. In the future, this technology is expected to be applied to logistics, equipment inspection and disaster response.

  ## Localization from Camera Images: Visual SLAM

  This research works on **Visual SLAM (Simultaneous Localization and Mapping)**, a technology that uses camera images to estimate the position of the camera (the robot) and build a map of its surroundings at the same time. First, it finds points in the image that make good landmarks, such as corners and patterns (**feature points**). Next, it matches the same feature points between images. From how the feature points move, it calculates how the camera has moved and estimates its position.

  We use a single camera, the Intel RealSense D435i, to compare two kinds of input. A **stereo camera** finds depth from the images of left and right infrared (IR) cameras, just as our two eyes do. An **RGB-D camera** uses a colour (RGB) image together with a depth image that shows the distance to each pixel. The D435i creates its depth image internally by matching the left and right IR images. The D435i also has an IR projector that casts a pattern, and turning it on or off changes how the IR images look.

  ![Diagram showing how images from the left and right IR cameras, the IR projector and the RGB camera of an Intel RealSense D435i are passed to ORB-SLAM3 as stereo and RGB-D input.](images/research3/fig1.png "Figure 1: Experimental setup of Visual SLAM using the Intel RealSense D435i. RGB-D and stereo images are obtained from the camera, and ORB-SLAM3 estimates the camera’s position and trajectory. Blue lines show the stereo input and green lines show the RGB-D input.")

  ## Research

  The aim of this research is to clarify how camera settings, especially whether infrared projection is used, affect the accuracy and stability of localization in Visual SLAM. The research proceeds in four steps.

  <div class="point-list">

  1. **Capturing images:** RGB-D and stereo images are captured with the D435i camera.
  2. **Estimating position:** the images are fed into ORB-SLAM3, a publicly available Visual SLAM software, which estimates the camera’s position and the path it moved along (its trajectory).
  3. **Evaluating errors:** the SLAM results are compared with the true positions (ground truth) to evaluate the errors.
  4. **Comparison and analysis:** the differences between the results are compared and analysed.

  </div>
---
