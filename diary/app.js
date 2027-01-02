import { initializeApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import {
  getFirestore, collection, query, orderBy, limit, where, getDocs, onSnapshot,
  addDoc, serverTimestamp, doc, updateDoc, increment, deleteDoc
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

const container = document.getElementById("entriesContainer");
const archiveList = document.getElementById("archiveList");
const monthFilterLabel = document.getElementById("monthFilterLabel");
const authStatus = document.getElementById("authStatus");
const btnLogin = document.getElementById("btnLogin");
const btnLogout = document.getElementById("btnLogout");
const btnCreate = document.getElementById("btnCreate");

let currentUser = null;

function decodeEntities(str = "") {
  return String(str)
    // 壊れた &#12316; を先に補正
    .replace(/&#12316;/g, "〜")
    .replace(/&#x301c;/gi, "〜")
    // その他の数値文字参照・基本エンティティを復元
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function escapeHtml(str = "") {
  return str.replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}

function formatBody(entry) {
  const normalized = decodeEntities(entry.bodyText || "");
  let html = escapeHtml(normalized).replace(/\r?\n/g, "<br>");
  if (entry.autoLink !== false) {
    html = html.replace(
      /(https?:\/\/[^\s<]+)/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
    );
  }
  return html;
}

function formatDateLabel(entry) {
  const timePart = entry.showTime && entry.timeStr ? ` ${entry.timeStr}` : "";
  return `■${entry.dateLabel || entry.dateKey}${timePart} ${escapeHtml(entry.title || "")}`;
}

function formatCommentDate(c) {
  if (c.dateText) return String(c.dateText);
  if (c.createdAt?.toDate) {
    const d = c.createdAt.toDate();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  // serverTimestamp() 確定前（ローカル反映直後）のフォールバック
  if (c.localDate instanceof Date) {
    const d = c.localDate;
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return "たった今";
}

function renderCommentsBox(boxEl, comments, entryId) {
  if (!comments.length) {
    boxEl.innerHTML = "";
    boxEl.style.display = "none";
    return;
  }
  boxEl.style.display = "block";
  boxEl.innerHTML = `<ul>${comments.map((c) => {
    const name = escapeHtml(decodeEntities(c.name || "名無し"));
    const dt = escapeHtml(formatCommentDate(c));
    const msg = escapeHtml(decodeEntities(c.message || "")).replace(/\r?\n/g, "<br>");
    const meta = dt ? `${name}(${dt})` : name;
    const isRealDoc = c.id && !String(c.id).startsWith("temp_");
    const delBtn = (currentUser && isRealDoc)
      ? ` <button type="button" class="button btn-delete-comment" data-entry-id="${escapeHtml(entryId)}" data-comment-id="${escapeHtml(c.id)}" style="padding:1px 6px;font-size:11px;margin-left:6px;">削除</button>`
      : "";
    return `<li>${meta}${delBtn}<div>${msg}</div></li>`;
  }).join("")}</ul>`;
}

async function loadComments(entryId) {
  const snap = await getDocs(collection(db, "entries", entryId, "comments"));
  const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  return list.sort((a, b) => {
    const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : Date.parse(a.dateText || "") || 0;
    const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.parse(b.dateText || "") || 0;
    if (ta !== tb) return ta - tb;
    return String(a.id).localeCompare(String(b.id));
  });
}

function renderEntryCard(entry, initialComments) {
  const article = document.createElement("section");
  article.className = "diaryArea";

  const imgHtml = entry.imageUrl
    ? `<div class="diaryImage"><a href="${escapeHtml(entry.imageUrl)}" target="_blank" rel="noopener"><img src="${escapeHtml(entry.thumbUrl || entry.imageUrl)}" style="max-width:${Number(entry.fitSize) || 200}px;" alt="${escapeHtml(entry.title || "")}"></a></div>`
    : "";

  const adminActions = currentUser
    ? `<div style="text-align:right;margin-top:6px;">
         <a class="button" href="./editor.html?id=${encodeURIComponent(entry.id)}" style="text-decoration:none;">記事編集</a>
         <button type="button" class="button btn-delete-entry" data-id="${entry.id}">削除</button>
       </div>`
    : "";

  const commentFormHtml = entry.commentEnabled !== false
    ? `<form class="comment-form" data-id="${entry.id}">
         <div class="diaryCommentForm">
           <div class="diaryCommentFormLeft">
             Name<br><input type="text" name="name" maxlength="50" required style="width:100%;">
           </div>
           <div class="diaryCommentFormRight">
             Message<br><input type="text" name="message" maxlength="1024" required style="width:100%;">
           </div>
         </div>
         <div class="diaryCommentFormButton">
           <button type="submit" class="button">Send</button>
         </div>
       </form>`
    : "";

  article.innerHTML = `
    <div class="diaryTitle">${formatDateLabel(entry)}</div>
    <div class="diaryBody">
      ${imgHtml}
      <div>${formatBody(entry)}</div>
      ${adminActions}
    </div>
    <div class="diaryComment">
      コメント（Sendで投稿してね）
      <div class="diaryCommentMessage"></div>
      ${commentFormHtml}
    </div>
  `;

  const commentBox = article.querySelector(".diaryCommentMessage");
  let commentsCache = [...initialComments];
  // 初期描画と onSnapshot 内
  renderCommentsBox(commentBox, commentsCache, entry.id);

  // コメント削除（管理者のみ）
  commentBox.addEventListener("click", async (e) => {
    const btn = e.target.closest(".btn-delete-comment");
    if (!btn) return;
    if (!currentUser) {
      alert("管理者ログインが必要です。");
      return;
    }
    if (!confirm("このコメントを削除しますか？")) return;

    const targetEntryId = btn.dataset.entryId;
    const targetCommentId = btn.dataset.commentId;
    btn.disabled = true;

    try {
      await deleteDoc(doc(db, "entries", targetEntryId, "comments", targetCommentId));
      // commentsCount を使っている場合は任意で減算（失敗しても致命的ではないため別扱い）
      try {
        await updateDoc(doc(db, "entries", targetEntryId), { commentsCount: increment(-1) });
      } catch (countErr) {
        console.warn("commentsCount 減算はスキップされました:", countErr);
      }
    } catch (err) {
      console.error("コメント削除エラー:", err);
      alert("コメントの削除に失敗しました。");
      btn.disabled = false;
    }
  });

  // コメントのリアルタイム購読
  const commentsCol = collection(db, "entries", entry.id, "comments");
  onSnapshot(commentsCol, (snap) => {
    commentsCache = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ...data,
          localDate: data.createdAt?.toDate ? data.createdAt.toDate() : new Date()
        };
      })
      .sort((a, b) => {
        const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : (Date.parse(a.dateText || "") || a.localDate.getTime());
        const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : (Date.parse(b.dateText || "") || b.localDate.getTime());
        if (ta !== tb) return ta - tb;
        return String(a.id).localeCompare(String(b.id));
      });
    renderCommentsBox(commentBox, commentsCache, entry.id);
  });

  // コメント送信（即時反映＋Firestore保存）
  article.querySelector(".comment-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const submitBtn = form.querySelector('button[type="submit"]');
    const name = form.name.value.trim();
    const message = form.message.value.trim();
    if (!name || !message) return;

    submitBtn.disabled = true;
    try {
      const tempId = `temp_${Date.now()}`;
      commentsCache = [...commentsCache, { id: tempId, name, message, localDate: new Date() }];
      renderCommentsBox(commentBox, commentsCache, entry.id);
      form.reset();

      await addDoc(commentsCol, {
        name,
        message,
        createdAt: serverTimestamp()
      });

      // 管理者以外で拒否されても投稿自体は成功扱いにする
      try {
        await updateDoc(doc(db, "entries", entry.id), { commentsCount: increment(1) });
      } catch (countErr) {
        console.warn("commentsCount 更新はスキップされました:", countErr);
      }
    } catch (err) {
      console.error("コメント投稿エラー:", err);
      commentsCache = commentsCache.filter((c) => c.id !== tempId);
      renderCommentsBox(commentBox, commentsCache, entry.id);
      alert("コメントの投稿に失敗しました。");
    } finally {
      submitBtn.disabled = false;
    }
  });

  article.querySelector(".btn-delete-entry")?.addEventListener("click", async (e) => {
    if (!confirm("この記事を削除しますか？")) return;
    await deleteDoc(doc(db, "entries", e.currentTarget.dataset.id));
    await loadEntries(new URLSearchParams(location.search).get("month"));
  });

  return article;
}

async function loadEntries(month = null) {
  container.innerHTML = "読み込み中...";
  const baseCol = collection(db, "entries");
  const q = month
    ? query(baseCol, where("yearMonth", "==", month), orderBy("dateKey", "desc"))
    : query(baseCol, orderBy("dateKey", "desc"), limit(5));

  monthFilterLabel.textContent = month ? ` / 表示中: ${month}` : " / 最新5件";

  const snap = await getDocs(q);
  container.innerHTML = "";
  if (snap.empty) {
    container.textContent = "記事がありません。";
    return;
  }

  for (const d of snap.docs) {
    const entry = { id: d.id, ...d.data() };
    const comments = await loadComments(entry.id);
    container.appendChild(renderEntryCard(entry, comments));
  }
}

async function loadArchiveIndex() {
  const snap = await getDocs(collection(db, "entries"));
  const yearMap = new Map(); // year -> Set<month>

  snap.forEach((d) => {
    const ym = String(d.data().yearMonth || "");
    if (!/^\d{6}$/.test(ym)) return;
    const year = ym.slice(0, 4);
    const month = ym.slice(4, 6);
    if (!yearMap.has(year)) {
      yearMap.set(year, new Set());
    }
    yearMap.get(year).add(month);
  });

  const years = [...yearMap.keys()].sort((a, b) => a.localeCompare(b));
  archiveList.innerHTML = "";

  for (const year of years) {
    const months = [...yearMap.get(year)].sort((a, b) => a.localeCompare(b));
    const li = document.createElement("li");

    const yearSpan = document.createElement("span");
    yearSpan.className = "archiveYear";
    yearSpan.textContent = `${year}年`;
    li.appendChild(yearSpan);

    months.forEach((month, idx) => {
      const a = document.createElement("a");
      a.className = "archiveMonth";
      a.href = `?month=${encodeURIComponent(`${year}${month}`)}`;
      a.textContent = `${month}月`;
      a.addEventListener("click", async (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        const ym = `${year}${month}`;
        history.pushState(null, "", `?month=${encodeURIComponent(ym)}`);
        await loadEntries(ym);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
      li.appendChild(a);
      if (idx < months.length - 1) {
        li.appendChild(document.createTextNode(" "));
      }
    });

    archiveList.appendChild(li);
  }
}

const loginModal = document.getElementById("loginModal");
const loginForm = document.getElementById("loginForm");
const loginEmail = document.getElementById("loginEmail");
const loginPassword = document.getElementById("loginPassword");
const loginError = document.getElementById("loginError");
const btnLoginCancel = document.getElementById("btnLoginCancel");

btnLogin.addEventListener("click", () => {
  loginError.style.display = "none";
  loginError.textContent = "";
  loginPassword.value = "";
  if (typeof loginModal.showModal === "function") {
    loginModal.showModal();
    loginEmail.focus();
  } else {
    alert("お使いのブラウザはモーダル表示に未対応です。");
  }
});

btnLoginCancel.addEventListener("click", () => {
  loginPassword.value = "";
  loginModal.close();
});

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.style.display = "none";

  const email = loginEmail.value.trim();
  const password = loginPassword.value;
  if (!email || !password) return;

  try {
    await signInWithEmailAndPassword(auth, email, password);
    loginPassword.value = "";
    loginModal.close();
  } catch (err) {
    console.error("ログインエラー:", err);
    loginError.textContent = "メールアドレスまたはパスワードが正しくありません。";
    loginError.style.display = "block";
    loginPassword.select();
  }
});

btnLogout.addEventListener("click", () => signOut(auth));
document.getElementById("btnLatest").addEventListener("click", () => {
  history.pushState(null, "", "./index.html");
  loadEntries(null);
});

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  authStatus.textContent = user ? `管理者: ${user.email}` : "ゲスト閲覧中";
  btnLogin.style.display = user ? "none" : "inline-block";
  btnLogout.style.display = user ? "inline-block" : "none";
  btnCreate.style.display = user ? "inline-block" : "none";
  await loadEntries(new URLSearchParams(location.search).get("month"));
});

loadArchiveIndex();