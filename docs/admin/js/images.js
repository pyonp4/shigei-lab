// 写真の道具：サイトの写真の場所，アップロードした写真の縮小，切り抜き
import { CONFIG } from "./config.js";
import { h } from "./ui.js";
import { openDialog } from "./dialog.js";

export const MAX_SIDE = 1600; // 長い辺をこの大きさまで縮める（サイトの写真と同じ）
const QUALITY = 0.85;

// サイトの写真（images/…）を編集画面から見る場所．まだサイトに出ていない（保存直後の）写真は GitHub から直接読む
export const siteImageUrl = (src) => new URL(`../${src}`, location.href).href;
export const rawImageUrl = (src) =>
  `https://raw.githubusercontent.com/${CONFIG.owner}/${CONFIG.repo}/${CONFIG.branch}/docs/${src.split("/").map(encodeURIComponent).join("/")}`;

// <img> を作る．読めなければ GitHub から直接読み直す
export function thumb(src, preview, attrs = {}) {
  const img = h("img", { alt: "", loading: "lazy", decoding: "async", ...attrs, src: preview || siteImageUrl(src) });
  if (!preview) {
    img.addEventListener("error", function retry() {
      img.removeEventListener("error", retry);
      img.src = rawImageUrl(src);
    });
  }
  return img;
}

// 画像を読み込む（切り抜きや縦横の大きさを調べるため）
export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("写真を読み込めませんでした"));
    img.src = url;
  });
}
export async function loadSiteImage(src, preview) {
  if (preview) return loadImage(preview);
  try {
    return await loadImage(siteImageUrl(src));
  } catch {
    return loadImage(rawImageUrl(src));
  }
}

// 画像やキャンバスを，長い辺が MAX_SIDE 以下の JPEG にする
export function toJpeg(source, width, height) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const hgt = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = hgt;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; // 透明な部分は白にする
  ctx.fillRect(0, 0, w, hgt);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, w, hgt);
  const dataUrl = canvas.toDataURL("image/jpeg", QUALITY);
  return { dataUrl, base64: dataUrl.split(",")[1], width: w, height: hgt };
}

// パソコンやスマホから選んだ写真を読み，縮めた JPEG にする
export async function fileToJpeg(file) {
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif)$/i.test(file.name))
    throw new Error(`${file.name} は写真ではありません`);
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    return toJpeg(img, img.naturalWidth, img.naturalHeight);
  } catch {
    throw new Error(`${file.name} を読めませんでした（JPEG か PNG の写真にしてください）`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// 保存するときの名前（英数字と日時．同じ名前にならないようにする）
const used = new Set();
export function newImagePath(dir, originalName, suffix = "") {
  const base =
    String(originalName)
      .replace(/\.[^.]+$/, "")
      .toLowerCase()
      .replace(/-crop-\d{8}-\d{6}(-\d+)?$/, "")
      .replace(/-\d{8}-\d{6}(-\d+)?$/, "")
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "photo";
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  let path = `${dir}/${base}${suffix}-${stamp}.jpg`;
  for (let i = 2; used.has(path); i++) path = `${dir}/${base}${suffix}-${stamp}-${i}.jpg`;
  used.add(path);
  return path;
}

// ===== 切り抜き（Cropper.js） =====
let cropperReady;
function loadCropper() {
  cropperReady ||= new Promise((resolve, reject) => {
    document.head.append(h("link", { rel: "stylesheet", href: new URL("../vendor/cropper.min.css", import.meta.url).href }));
    const s = h("script", { src: new URL("../vendor/cropper.min.js", import.meta.url).href });
    s.onload = () => resolve(window.Cropper);
    s.onerror = () => reject(new Error("切り抜きの道具を読み込めませんでした"));
    document.head.append(s);
  });
  return cropperReady;
}

const RATIOS = [
  { label: "自由", value: NaN },
  { label: "横長 4:3", value: 4 / 3 },
  { label: "横長 16:9", value: 16 / 9 },
  { label: "正方形", value: 1 },
  { label: "縦長 3:4", value: 3 / 4 },
];

// 写真を切り抜く．決定したら縮めた JPEG（{ dataUrl, base64, width, height }），やめたら null
export async function cropImage(src, preview, { ratio = NaN } = {}) {
  const [Cropper, img] = await Promise.all([loadCropper(), loadSiteImage(src, preview)]);
  const stage = h("div", { class: "crop-stage" }, img);
  let cropper;
  const ratioButtons = RATIOS.map((r, i) =>
    h(
      "button",
      {
        type: "button",
        class: "chip",
        "aria-pressed": Object.is(r.value, ratio) || r.value === ratio ? "true" : "false",
        onclick: (e) => {
          ratioButtons.forEach((b) => b.setAttribute("aria-pressed", "false"));
          e.currentTarget.setAttribute("aria-pressed", "true");
          cropper.setAspectRatio(r.value);
        },
      },
      r.label
    )
  );
  const rotate = h("button", { type: "button", class: "chip", onclick: () => cropper.rotate(90) }, "右に90°回す");
  return openDialog({
    title: "写真を切り抜く",
    wide: true,
    body: [
      h("p", { class: "hint" }, "枠をドラッグして，残したい範囲を決めます．枠の角を動かすと大きさが変わります．"),
      h("div", { class: "chips", role: "group", "aria-label": "形" }, [...ratioButtons, rotate]),
      stage,
    ],
    onOpen: () => {
      cropper = new Cropper(img, { viewMode: 1, autoCropArea: 1, background: false, responsive: true, aspectRatio: ratio });
    },
    actions: [
      { label: "やめる", value: null },
      {
        label: "この範囲で切り抜く",
        primary: true,
        value: () => {
          const canvas = cropper.getCroppedCanvas({ maxWidth: 4096, maxHeight: 4096, imageSmoothingQuality: "high" });
          return toJpeg(canvas, canvas.width, canvas.height);
        },
      },
    ],
    onClose: () => cropper?.destroy(),
  });
}
