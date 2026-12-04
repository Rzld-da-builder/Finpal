// Firebase glue (Authentication + Firestore). Everything the app needs from the
// cloud goes through window.FA_CLOUD so app.js stays free of Firebase details.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, setPersistence, browserLocalPersistence, browserSessionPersistence,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, getDoc, getDocs, setDoc, deleteDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const cfg = window.FIREBASE_CONFIG || {};
const configured = !!(cfg.apiKey && !String(cfg.apiKey).startsWith("PASTE") &&
                      cfg.projectId && !String(cfg.projectId).startsWith("PASTE"));

const ID_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I to avoid mix-ups
const EMAIL_DOMAIN = "example.com"; // never receives mail; Firebase just needs an email-shaped login name

function newCore() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => ID_CHARS[b % ID_CHARS.length]).join("");
}
function pretty(core) { return "FA-" + core.slice(0, 4) + "-" + core.slice(4); }
function toEmail(core) { return "fa-" + core.toLowerCase() + "@" + EMAIL_DOMAIN; }
// Accepts "FA-7K3Q-9XM2", "fa7k3q9xm2", "7K3Q 9XM2" ... returns the 8-char core or null
function parseId(input) {
  let s = String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (s.length === 10 && s.startsWith("FA")) s = s.slice(2);
  return /^[A-Z0-9]{8}$/.test(s) ? s : null;
}
function friendlyError(e) {
  const c = (e && e.code) || "";
  if (c === "auth/invalid-credential" || c === "auth/wrong-password" || c === "auth/user-not-found" || c === "auth/invalid-login-credentials")
    return "User ID or PIN is incorrect.";
  if (c === "auth/too-many-requests") return "Too many attempts. Please wait a few minutes and try again.";
  if (c === "auth/network-request-failed") return "No internet connection. Please try again.";
  if (c === "auth/operation-not-allowed") return "Sign-in is not enabled yet: in Firebase Console turn on Authentication → Email/Password.";
  if (c === "auth/api-key-not-valid" || c === "auth/invalid-api-key") return "Firebase config looks wrong. Re-check firebase-config.js.";
  if (c === "auth/weak-password") return "PIN must be exactly 6 digits.";
  return "Something went wrong (" + (c || (e && e.message) || "unknown") + ").";
}

const api = { configured, parseId, pretty, friendlyError };

if (configured) {
  const app = initializeApp(cfg);
  const auth = getAuth(app);
  let db;
  try {
    // Offline cache: edits made without internet are kept on the device and synced later.
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch (e) {
    db = getFirestore(app);
  }
  const uid = () => auth.currentUser && auth.currentUser.uid;

  api.onAuth = (cb) => onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, userId: userIdFromEmail(u.email) } : null));
  function userIdFromEmail(email) {
    const m = /^fa-([a-z0-9]{8})@/.exec(String(email || ""));
    return m ? pretty(m[1].toUpperCase()) : "";
  }
  async function setRemember(remember) {
    await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
  }
  api.register = async (pin, remember) => {
    await setRemember(remember);
    for (let i = 0; i < 5; i++) {
      const core = newCore();
      try {
        await createUserWithEmailAndPassword(auth, toEmail(core), pin);
        return pretty(core);
      } catch (e) {
        if (e && e.code === "auth/email-already-in-use") continue; // ID collision (practically impossible) → try another
        throw e;
      }
    }
    throw new Error("Could not generate a unique User ID. Please try again.");
  };
  api.login = async (idInput, pin, remember) => {
    const core = parseId(idInput);
    if (!core) { const e = new Error("bad id"); e.code = "auth/invalid-credential"; throw e; }
    await setRemember(remember);
    await signInWithEmailAndPassword(auth, toEmail(core), pin);
  };
  api.logout = () => signOut(auth);
  api.currentUser = () => { const u = auth.currentUser; return u ? { uid: u.uid, userId: userIdFromEmail(u.email) } : null; };

  // Data layout in Firestore (all private to the signed-in user):
  //   users/{uid}/meta/settings      → { json }   saving target, plans, category tags, categories
  //   users/{uid}/months/{YYYY-MM}   → { json }   all entries of that month
  api.loadAll = async () => {
    const u = uid();
    const settingsSnap = await getDoc(doc(db, "users", u, "meta", "settings"));
    const monthsSnap = await getDocs(collection(db, "users", u, "months"));
    const months = {};
    monthsSnap.forEach(d => { const j = d.data() && d.data().json; if (typeof j === "string") months[d.id] = j; });
    const settings = settingsSnap.exists() && typeof settingsSnap.data().json === "string" ? settingsSnap.data().json : null;
    return { settings, months };
  };
  api.saveMonth = (key, json) => setDoc(doc(db, "users", uid(), "months", key), { json, updatedAt: Date.now() });
  api.deleteMonth = (key) => deleteDoc(doc(db, "users", uid(), "months", key));
  api.saveSettings = (json) => setDoc(doc(db, "users", uid(), "meta", "settings"), { json, updatedAt: Date.now() });
}

window.FA_CLOUD = api;
window.dispatchEvent(new Event("fa-cloud-ready"));
