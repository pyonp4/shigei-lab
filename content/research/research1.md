---
page: research1.html
order: 1
hidden: false
category: vision
tag_ja: 医療 × AI
tag_en: Medicine × AI
title_ja: 手術映像理解による外科手技の定量化
title_en: Surgical Video Understanding for Quantifying Surgical Skill
researcher_ja: 江藤 遥香
researcher_en: Eto Haruka
card:
  image: images/research1/card_tas.png
  title_ja: AIによる手術手技スキルの推定
  title_en: AI-based surgical skill assessment
  summary_ja: 手術映像から術者の操作をAIで自動認識し，手術技術の客観的で効率的な評価を目指します．
  summary_en: We use AI to automatically recognize the surgeon’s operations in surgical videos, aiming for objective and efficient assessment of surgical skill.
subtitle_en: Surgical Video Understanding toward Objective Assessment of Surgical Skill
short_ja: 手術映像理解による外科手技の定量化
short_en: Surgical video understanding
description: 手術映像から医師の操作を AI で見分ける時系列行動セグメンテーション（TAS）により，手術技術の客観的で効率的な評価を目指す研究の紹介ページです．
lead_ja: 腹腔鏡下手術の映像から術者の操作を AI で自動認識し，手術技術の客観的かつ効率的な評価の実現を目指す
lead_en: We aim to realize objective and efficient assessment of surgical skill by automatically recognizing the surgeon’s operations in laparoscopic surgery videos with AI.
keywords_ja: Surgical Data Science／Temporal Action Segmentation／Feature Extraction／Deep Learning
keywords_en: Surgical Data Science／Temporal Action Segmentation／Feature Extraction／Deep Learning
body_ja: |-
  ## はじめに

  外科医の手術技術は，患者の安全や術後の経過に直結します．技術を高めるには，自らの手術を振り返り，適切なフィードバックを受けることが欠かせません．しかし現在，手術技術の評価は主に，熟練医が録画された手術映像を見返して採点することで行われています．

  この方法には，大きく2つの問題があります．

  <div class="point-list">

  - <strong>主観的である：</strong>評価が評価者の経験や観点に左右され，同じ手術でも人によって点数が変わることがあります．
  - <strong>労力が大きい：</strong>外科医は日常的に手術や診療業務を担っており，評価に充てられる時間は限られています．一方，手術映像は1件あたり数時間に及ぶこともあり，その確認には多くの時間を要します．そのため，すべての手術を評価することは困難です．

  </div>

  もし AI が手術映像から技術を自動で評価できれば，すべての手術を同じ基準で，客観的かつ効率的に評価できるようになります．若手医師も，手術のたびにすばやくフィードバックを得られるようになります．

  ## 手術映像の行動認識：時系列行動セグメンテーション

  技術を評価するには，まず AI が「医師が，いつ，何をしているか」を把握できなければなりません．技術の良し悪しは，組織をどう丁寧に剥がすか，血管をどう手際よく処理するかといった，一つひとつの操作に表れるからです．そこで本研究では，手術映像の各フレームについて，「組織を剥がす（Dissection）」「血管をクリップで留める（Clip）」「血管を切る（Cut）」「止血する（Hemostasis）」といった操作のうち，どれを行っているかを推定する<strong>時系列行動セグメンテーション（Temporal Action Segmentation; TAS）</strong>に取り組んでいます．

  手術映像の TAS が難しいのは，見た目の似た操作が多く，その違いが器具のわずかな動きにしか表れない点にあります．

  ![時系列行動セグメンテーションの例](images/research1/fig1_tas_example.svg "図1：時系列行動セグメンテーションの例．映像の時間の流れに沿って，色の帯で操作の種類を表します（映像フレームは倫理的観点からイラストで示しています）．")

  ## 研究内容

  TAS は，大きく2つの段階で行います．

  <div class="point-list">

  1. <strong>特徴量抽出：</strong>映像は画像の連続にすぎず，そのままでは AI が意味を読み取れません．そこで映像を短い区間に区切り，各区間の「器具がどう動いているか」「何が映っているか」を要約した数値の並び（特徴ベクトル）に変換します．画像を，その本質的な特徴を表す数値に置き換えるこの処理を，特徴量抽出と呼びます．
  2. <strong>行動の推定：</strong>得られた特徴ベクトルの並びを深層学習モデルに入力し，前後の流れも踏まえて，各時刻の操作を推定します．

  </div>

  操作の違いはごくわずかであるため，特徴量抽出の段階で，器具の細かな動きをどれだけ捉えられるかが鍵となります．本研究では，手術映像に適した特徴量抽出の方法と，それを用いてモデルを正しく学習させる方法に着目しています．

  ![研究の全体像](images/research1/fig2_overview.svg "図2：研究の全体像．手術映像を短い区間ごとに特徴量へ変換し，深層学習モデルで各時刻の操作を推定します．①②は本研究で着目している部分です．")

  ## 今後の展望

  今後は，現状では見分けることが難しい操作の認識精度の向上に取り組みます．例えば，鈍的剥離（Blunt dissection）と鋭的剥離（Sharp dissection）のように外観や動作の差が小さい操作については，その違いを捉えるための特徴表現や学習方法の改善が必要です．

  さらに，行動認識の結果を手術技術の評価へとつなげます．認識した操作の系列からは，各操作の順序や所要時間，操作の切り替わりの頻度といった情報が得られます．これらを手がかりに，術者の技術を自動かつ客観的に評価する枠組みの構築と，若手外科医の教育支援への応用を目指します．

  ## 研究業績

  1. <span lang="en">H. Eto et al., “Improving CETNet-Based Temporal Action Segmentation through Downsampling-Based Data Augmentation in Laparoscopic Surgery Videos,” Proceedings of the International Symposium on Artificial Life and Robotics (AROB), pp. 100–105, 2026.</span>
  2. 江藤 遥香 他，“腹腔鏡下外科手術映像の時系列行動セグメンテーションにおける VideoMAE V2 特徴の有効性の検証，” 第42回ファジィシステムシンポジウム講演論文集，pp. 596–601，2026．
  3. <span lang="en">T. Hidaka et al., “Proposal of Ensemble Method for Action Segmentation in Laparoscopic Surgery Videos,” Journal of Japan Society for Fuzzy Theory and Intelligent Informatics, vol. 37, no. 1, pp. 571–576, 2025.</span>
body_en: |-
  ## Introduction

  A surgeon’s skill directly affects patient safety and surgical outcomes. To improve it, surgeons need to look back on their operations and receive appropriate feedback. Today, however, surgical skill is mainly assessed by expert surgeons who review recorded surgical videos and score them.

  This approach has two major problems:

  <div class="point-list">

  - **Subjectivity:** scores depend on the experience and viewpoint of each evaluator, so the same operation can be rated differently by different people.
  - **Heavy workload:** surgeons routinely carry out operations and clinical duties, leaving limited time for assessment. Meanwhile, a single surgical video can last several hours, and reviewing it takes considerable time. It is therefore difficult to assess every operation.

  </div>

  If AI could assess surgical skill automatically from video, every operation could be evaluated by the same criteria, objectively and efficiently. Young surgeons would also be able to get feedback quickly after each operation.

  ## Action Recognition in Surgical Video: Temporal Action Segmentation

  To assess skill, the AI first needs to know what the surgeon is doing, and when. Skill shows up in each operation — how carefully tissue is dissected, how smoothly a vessel is clipped. This research therefore tackles **Temporal Action Segmentation (TAS)**: the task of estimating, for every frame of a surgical video, which operation (such as dissecting tissue (Dissection), clipping a vessel (Clip), cutting a vessel (Cut), or stopping bleeding (Hemostasis)) is being performed.

  TAS on surgical video is difficult because many operations look alike: the difference often lies only in subtle movements of the instruments.

  ![An example of temporal action segmentation](images/research1/fig1_tas_example.svg "Figure 1: An example of temporal action segmentation. Each colour band represents an operation, along the timeline of the video (for ethical reasons, the video frames are drawn as illustrations).")

  ## Research

  TAS proceeds in two steps.

  <div class="point-list">

  1. **Feature extraction:** a video is just a sequence of images, and AI cannot interpret it as it is. The video is therefore divided into short clips, and each clip is converted into a sequence of numbers (a feature vector) that summarizes how the instruments move and how the scene looks. Turning images into numbers that capture their essential characteristics is called feature extraction.
  2. **Action estimation:** the sequence of feature vectors is fed into a deep-learning model, which estimates the operation at each moment while also taking into account what happened before and after.

  </div>

  Because the differences between operations are so subtle, how well the feature extraction captures fine instrument movements is key. This research focuses on what kind of feature extraction is best suited to surgical video, and on how to train the model accurately.

  ![Overview of the research](images/research1/fig2_overview.svg "Figure 2: Overview of the research. Features are extracted from each short clip of the surgical video, and a deep-learning model estimates the operation at each moment. ① and ② mark the parts this research focuses on.")

  ## Future work

  Going forward, we will work to improve recognition of operations that are currently hard to distinguish. For operations whose appearance and motion differ only slightly, such as blunt and sharp dissection, better feature representations and training methods are needed to capture those differences.

  We will also connect the results of action recognition to the assessment of surgical skill. From the recognized sequence of operations, we can obtain information such as the order of operations, the time spent on each, and how often the surgeon switches between them. Using these as cues, we aim to build a framework that assesses surgeon skill automatically and objectively, and to apply it to supporting the training of young surgeons.

  ## Publications

  1. H. Eto et al., “Improving CETNet-Based Temporal Action Segmentation through Downsampling-Based Data Augmentation in Laparoscopic Surgery Videos,” Proceedings of the International Symposium on Artificial Life and Robotics (AROB), pp. 100–105, 2026.
  2. 江藤 遥香 他，“腹腔鏡下外科手術映像の時系列行動セグメンテーションにおける VideoMAE V2 特徴の有効性の検証，” 第42回ファジィシステムシンポジウム講演論文集，pp. 596–601，2026．
  3. T. Hidaka et al., “Proposal of Ensemble Method for Action Segmentation in Laparoscopic Surgery Videos,” Journal of Japan Society for Fuzzy Theory and Intelligent Informatics, vol. 37, no. 1, pp. 571–576, 2025.
---
