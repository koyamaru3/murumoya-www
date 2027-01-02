import { initializeApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import { getFirestore, doc, getDoc, setDoc, addDoc, collection, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";
import { getStorage, ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-storage.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const storage = getStorage(app);
const auth = getAuth(app);

const MAX_EDGE = 1024;
const editId = new URLSearchParams(location.search).get("id");

const dateInput = document.getElementById("dateInput");
const timeInput = document.getElementById("timeInput");
const showTime = document.getElementById("showTime");
const titleInput = document.getElementById("titleInput");
const bodyInput = document.getElementById("bodyInput");
const autoLink = document.getElementById("autoLink");
const commentEnabled = document.getElementById("commentEnabled");
const fitSize = document.getElementById("fitSize");
const fitEnabled = document.getElementById("fitEnabled");
const imageFileInput = document.getElementById("imageFile");
const previewArea = document.getElementById("previewArea");
const btnPickFile = document.getElementById("btnPickFile");
const btnPickPhoto = document.getElementById("btnPickPhoto");
const selectedFileName = document.getElementById("selectedFileName");

btnPickFile?.addEventListener("click", () => {
  imageFileInput.removeAttribute("capture");
  imageFileInput.click();
});

btnPickPhoto?.addEventListener("click", () => {
  imageFileInput.removeAttribute("capture");
  imageFileInput.click();
});

imageFileInput.addEventListener("change", () => {
  const file = imageFileInput.files?.[0];
  selectedFileName.textContent = file ? file.name : "未選択";
});

let existingImageUrl = "";
let existingImagePath = "";

// 初期日時（JST）
const now = new Date();
const pad = (n) => String(n).padStart(2, "0");
const localDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

dateInput.value = localDate;
timeInput.value = `${pad(now.getHours())}:${pad(now.getMinutes())}`;

/**
 * 長辺が1024pxを超える画像をCanvasで縮小する（GIFはアニメーション保持のため除外）
 */
async function resizeImageIfNeeded(file) {
  if (!file) return null;
  if (file.type === "image/gif") return file;

  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const maxDim = Math.max(width, height);

  if (maxDim <= MAX_EDGE) {
    bitmap.close();
    return file;
  }

  const scale = MAX_EDGE / maxDim;
  const targetW = Math.round(width * scale);
  const targetH = Math.round(height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, targetW, targetH);
  bitmap.close();

  const mimeType = file.type === "image/png" ? "image/png" : "image/jpeg";
  const quality = mimeType === "image/jpeg" ? 0.88 : undefined;

  return await new Promise((resolve) => {
    canvas.toBlob((blob) => {
      const ext = mimeType === "image/png" ? "png" : "jpg";
      const baseName = file.name.replace(/\.[^.]+$/, "");
      resolve(new File([blob], `${baseName}_1024.${ext}`, { type: mimeType }));
    }, mimeType, quality);
  });
}

function buildPayload(imageUrl, imagePath) {
  const [y, m, d] = dateInput.value.split("-");
  const t = (timeInput.value || "00:00").replace(":", "");
  const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
  const dtObj = new Date(Number(y), Number(m) - 1, Number(d));
  const w = weekdays[dtObj.getDay()];

  return {
    dateKey: `${y}${m}${d}_${t}`,
    yearMonth: `${y}${m}`,
    dateLabel: `${y}年${m}月${d}日（${w}）`,
    showTime: showTime.checked,
    timeStr: timeInput.value,
    title: titleInput.value,
    bodyText: bodyInput.value,
    autoLink: autoLink.checked,
    commentEnabled: commentEnabled.checked,
    fitSize: Number(fitSize.value) || 200,
    fitEnabled: fitEnabled.checked,
    imageUrl,
    imagePath,
    updatedAt: serverTimestamp()
  };
}

document.getElementById("btnPreview").addEventListener("click", async () => {
  const file = imageFileInput.files[0];
  const processed = file ? await resizeImageIfNeeded(file) : null;
  const imgSrc = processed ? URL.createObjectURL(processed) : existingImageUrl;

  previewArea.style.display = "block";
  previewArea.innerHTML = `
    <div class="diaryTitle">${dateInput.value} ${titleInput.value}</div>
    <div class="diaryBody">
      ${imgSrc ? `<div class="diaryImage"><img src="${imgSrc}" style="max-width:${Number(fitSize.value) || 200}px;"></div>` : ""}
      <div>${bodyInput.value.replace(/\r?\n/g, "<br>")}</div>
    </div>
  `;
});

document.getElementById("editorForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!auth.currentUser) {
    alert("管理者ログインが必要です。index.html からログインしてください。");
    return;
  }

  let imageUrl = existingImageUrl;
  let imagePath = existingImagePath;

  const rawFile = imageFileInput.files[0];
  if (rawFile) {
    const fileToUpload = await resizeImageIfNeeded(rawFile);
    const year = dateInput.value.slice(0, 4);
    imagePath = `diary/${year}/${Date.now()}_${fileToUpload.name}`;
    const storageRef = ref(storage, imagePath);
    await uploadBytes(storageRef, fileToUpload, { contentType: fileToUpload.type });
    imageUrl = await getDownloadURL(storageRef);
  }

  const payload = buildPayload(imageUrl, imagePath);
  if (editId) {
    await setDoc(doc(db, "entries", editId), payload, { merge: true });
  } else {
    payload.createdAt = serverTimestamp();
    payload.commentsCount = 0;
    await addDoc(collection(db, "entries"), payload);
  }

  location.href = "./index.html";
});

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    alert("管理者としてログインしてください。");
    location.href = "./index.html";
    return;
  }
  if (editId) {
    const snap = await getDoc(doc(db, "entries", editId));
    if (snap.exists()) {
      const d = snap.data();
      titleInput.value = d.title || "";
      bodyInput.value = (d.bodyText || "").replace(/<br\s*\/?>/gi, "\n");
      autoLink.checked = d.autoLink !== false;
      commentEnabled.checked = d.commentEnabled !== false;
      fitSize.value = d.fitSize || 200;
      fitEnabled.checked = d.fitEnabled !== false;
      existingImageUrl = d.imageUrl || "";
      existingImagePath = d.imagePath || "";
    }
  }
});