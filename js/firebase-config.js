import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, setPersistence, browserLocalPersistence } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js";

const firebaseConfig = {
  apiKey: "AIzaSyAFXFaAYHZMKpJnrmB68BcB_CmHCsL_QV4",
  authDomain: "om-elnour-center.firebaseapp.com",
  projectId: "om-elnour-center",
  storageBucket: "om-elnour-center.firebasestorage.app",
  messagingSenderId: "611890794695",
  appId: "1:611890794695:web:fc33d2adbb59aa86806ee2"
};

export const SUPER_ADMIN_EMAIL = "gergesemad041@gmail.com".toLowerCase();

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);

// حفظ تسجيل الدخول تلقائياً على الجهاز
setPersistence(auth, browserLocalPersistence).catch(() => {});
