import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyDZiPsxm-Kw1zSN9V702GW_pX5GlBN4pvc",
  authDomain: "murumoya-dual-poster.firebaseapp.com",
  projectId: "murumoya-dual-poster",
};
const FUNCTIONS_BASE = "https://asia-northeast1-murumoya-dual-poster.cloudfunctions.net";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const $ = (id) => document.getElementById(id);
const getStatusEl = () => document.getElementById("status");
const getPreviewGrid = () => document.getElementById("previewGrid");

let selectedFiles = [];

const showStatus = (msg) => {
  const el = getStatusEl();
  if (!el) {
    console.log(msg);
    return;
  }
  el.classList.remove("hidden");
  el.textContent = msg;
};

$("themeSelect").addEventListener("change", (e) => {
  document.documentElement.dataset.theme = e.target.value === "paper" ? "paper" : "";
});

$("postText").addEventListener("input", (e) => {
  $("charCount").textContent = `${e.target.value.length} 文字`;
});

$("images").addEventListener("change", (e) => {
  selectedFiles = Array.from(e.target.files || []).slice(0, 4);
  const previewGrid = getPreviewGrid();
  if (!previewGrid) return;
  previewGrid.innerHTML = "";
  selectedFiles.forEach((file, idx) => {
    const item = document.createElement("div");
    item.className = "preview-item";
    const img = document.createElement("img");
    img.src = URL.createObjectURL(file);
    img.alt = file.name;
    const altInput = document.createElement("input");
    altInput.type = "text";
    altInput.placeholder = `ALTテキスト (${idx + 1})`;
    item.appendChild(img);
    item.appendChild(altInput);
    previewGrid.appendChild(item);
  });
});

onAuthStateChanged(auth, (user) => {
  $("authSection").classList.toggle("hidden", Boolean(user));
  $("postSection").classList.toggle("hidden", !user);
  $("userLabel").textContent = user ? `ログイン中: ${user.email}` : "";
});

$("loginBtn").addEventListener("click", async () => {
  try {
    await signInWithEmailAndPassword(auth, $("email").value.trim(), $("password").value);
    showStatus("ログインしました。");
  } catch (err) {
    showStatus(`ログイン失敗: ${err.message}`);
  }
});

$("logoutBtn").addEventListener("click", () => signOut(auth));

// X OAuth 2.0 連携開始
async function startXOAuth() {
  const user = auth.currentUser;
  if (!user) return;
  const idToken = await user.getIdToken();
  const res = await fetch(`${FUNCTIONS_BASE}/xAuthStart`, {
    method: "POST",
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "xAuthStart failed");
  window.open(data.authorizeUrl, "_blank", "noopener,noreferrer");
  showStatus("別タブでXの認証画面を開きました。完了後に投稿してください。");
}

// postSection のログアウトボタン横に連携ボタンを動的追加（HTML編集不要にしたい場合）
const oauthBtn = document.createElement("button");
oauthBtn.type = "button";
oauthBtn.className = "secondary";
oauthBtn.textContent = "XをOAuth連携";
oauthBtn.addEventListener("click", () => startXOAuth().catch((e) => showStatus(e.message)));
$("logoutBtn").before(oauthBtn);

const fileToBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

$("submitBtn").addEventListener("click", async () => {
  const user = auth.currentUser;
  if (!user) return;
  const btn = $("submitBtn");
  btn.disabled = true;
  showStatus("投稿中...");

  try {
    const previewGrid = getPreviewGrid();
    const altInputs = previewGrid
      ? Array.from(previewGrid.querySelectorAll("input[type='text']"))
      : [];
    const images = await Promise.all(
      selectedFiles.map(async (f, idx) => ({
        name: f.name,
        mimeType: f.type,
        base64: await fileToBase64(f),
        alt: altInputs[idx]?.value || "",
      }))
    );

    const idToken = await user.getIdToken();
    const res = await fetch(`${FUNCTIONS_BASE}/publishPost`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        text: $("postText").value,
        toX: $("toX").checked,
        toBsky: $("toBsky").checked,
        stripTagOnBsky: $("stripTagOnBsky").checked,
        images,
      }),
    });
    const data = await res.json();
    showStatus(JSON.stringify(data, null, 2));
  } catch (err) {
    showStatus(`エラー: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
});