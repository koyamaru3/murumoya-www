import fs from "fs";
import path from "path";
import iconv from "iconv-lite";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

const serviceAccount = JSON.parse(fs.readFileSync("./serviceAccountKey.json", "utf8"));

initializeApp({
  credential: cert(serviceAccount),
  storageBucket: "murumoya-diary.firebasestorage.app"
});

const db = getFirestore();
const bucket = getStorage().bucket();

const SOURCE_DIR = process.argv[2] || "./diary_src"; // 年フォルダ(2005〜2027)の親ディレクトリ

function decodeEuc(buf) {
  return iconv.decode(buf, "euc-jp");
}

function parseComments(cmntPath) {
  if (!fs.existsSync(cmntPath)) return [];
  const raw = decodeEuc(fs.readFileSync(cmntPath));
  return raw
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [namePart, msg = "", dateText = ""] = line.split("\x01");
      const name = (namePart || "").split("\x02")[0].replace(/^\x03/, "");
      return { name, message: msg, dateText, migrated: true };
    });
}

async function uploadImageIfExists(year, grpFileName) {
  if (!grpFileName) return { imageUrl: "", imagePath: "" };
  const localPath = path.join(SOURCE_DIR, year, grpFileName);
  if (!fs.existsSync(localPath)) return { imageUrl: "", imagePath: "" };

  const destPath = `diary/${year}/${grpFileName}`;
  await bucket.upload(localPath, { destination: destPath, public: true });
  const file = bucket.file(destPath);
  const [url] = await file.getSignedUrl({ action: "read", expires: "2099-12-31" });
  return { imageUrl: url, imagePath: destPath };
}

async function run() {
  const years = fs.readdirSync(SOURCE_DIR).filter((d) => /^\d{4}$/.test(d)).sort();

  for (const year of years) {
    const yearDir = path.join(SOURCE_DIR, year);
    const files = fs.readdirSync(yearDir).filter((f) => f.endsWith(".nky")).sort();

    for (const file of files) {
      const fullPath = path.join(yearDir, file);
      const text = decodeEuc(fs.readFileSync(fullPath));
      const [dateLabel = "", title = "", message = "", grpFileName = "", layout = "0", commentRecv = "1", fitSize = "200"] = text.split("\x01");

      const base = file.replace(/\.nky$/, "");
      const mmdd = base.slice(0, 4);
      const sub = base.slice(4, 5) || "A";
      const docId = `${year}${mmdd}_${sub}`;

      const { imageUrl, imagePath } = await uploadImageIfExists(year, grpFileName);

      const entryData = {
        dateKey: `${year}${mmdd}_${sub}`,
        yearMonth: `${year}${mmdd.slice(0, 2)}`,
        dateLabel,
        title,
        bodyText: message.replace(/<br\s*\/?>/gi, "\n"),
        imageUrl,
        imagePath,
        layout: Number(layout) || 0,
        fitSize: Number(fitSize) || 200,
        commentEnabled: commentRecv !== "0",
        migratedFrom: file
      };

      await db.collection("entries").doc(docId).set(entryData, { merge: true });

      const comments = parseComments(path.join(yearDir, `${base}.cmnt`));
      for (let i = 0; i < comments.length; i++) {
        await db.collection("entries").doc(docId).collection("comments").doc(`legacy_${i}`).set(comments[i], { merge: true });
      }
      console.log(`Migrated: ${year}/${file} (comments: ${comments.length})`);
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});