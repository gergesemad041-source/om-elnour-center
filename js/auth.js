import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db, SUPER_ADMIN_EMAIL } from "./firebase-config.js";
import {
  APP_STATE,
  ALL_PERMS_TRUE,
  DEFAULT_SERVANT_PERMS,
  normalizeDigits,
  normalizeLoginIdentifier,
  isValidArabicTripleName,
  isValidEgyptianPhone,
  requireOnline,
  showToast
} from "./state.js";

let unsubscribeProfile = null;
let unsubscribeConfig = null;

export function initSystemConfigListener(onChange) {
  if (unsubscribeConfig) unsubscribeConfig();
  const cfgRef = doc(db, 'system', 'config');
  unsubscribeConfig = onSnapshot(cfgRef, (snap) => {
    if (snap.exists()) {
      APP_STATE.systemConfig = {
        ...APP_STATE.systemConfig,
        ...snap.data(),
        modules: {
          ...APP_STATE.systemConfig.modules,
          ...(snap.data().modules || {})
        }
      };
    }
    onChange();
  }, () => {});
}

export function initAuthListener(onAuthReady) {
  onAuthStateChanged(auth, async (user) => {
    if (unsubscribeProfile) {
      unsubscribeProfile();
      unsubscribeProfile = null;
    }

    APP_STATE.user = user;
    if (!user) {
      APP_STATE.profile = null;
      onAuthReady();
      return;
    }

    const userRef = doc(db, 'users', user.uid);
    const isDesignatedSuperAdmin = (user.email || '').toLowerCase() === SUPER_ADMIN_EMAIL;

    // إنشاء وثيقة السوبر أدمن تلقائياً في أول دخول له
    if (isDesignatedSuperAdmin) {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        await setDoc(userRef, {
          uid: user.uid,
          name: 'أدمن النظام',
          email: user.email.toLowerCase(),
          phone: '',
          role: 'super_admin',
          status: 'active',
          hiddenFromLists: true,
          permissions: ALL_PERMS_TRUE,
          createdAt: serverTimestamp()
        }, { merge: true });
      }
    }

    // متابعة لحظية لحالة الحساب والصلاحيات (لو اتعدلت من الأدمن تسمّع فوراً)
    unsubscribeProfile = onSnapshot(userRef, (snap) => {
      if (snap.exists()) {
        APP_STATE.profile = snap.data();
      } else {
        APP_STATE.profile = null;
      }
      onAuthReady();
    }, () => {
      if (!auth.currentUser) return;
      showToast('تعذر تحميل بيانات الحساب، تأكد من الاتصال بالإنترنت.', 'error');
      onAuthReady();
    });
  });
}

export async function loginUser(identifier, password) {
  if (!requireOnline()) return;
  const email = normalizeLoginIdentifier(identifier);
  try {
    await signInWithEmailAndPassword(auth, email, password);
    showToast('أهلاً بك في مركز أم النور', 'success');
  } catch (err) {
    const map = {
      'auth/invalid-credential': 'رقم الموبايل/الإيميل أو كلمة المرور غير صحيحة.',
      'auth/user-not-found': 'هذا الحساب غير مسجل.',
      'auth/wrong-password': 'كلمة المرور غير صحيحة.',
      'auth/too-many-requests': 'محاولات كثيرة خاطئة، حاول مرة أخرى بعد قليل.'
    };
    showToast(map[err.code] || 'حدث خطأ أثناء تسجيل الدخول.', 'error');
    throw err;
  }
}

export async function registerUser({ name, phone, password }) {
  if (!requireOnline()) return;

  if (!isValidArabicTripleName(name)) {
    showToast('برجاء كتابة الاسم ثلاثي باللغة العربية فقط بدون أرقام أو حروف إنجليزية.', 'error');
    return;
  }
  const cleanPhone = normalizeDigits(phone);
  if (!isValidEgyptianPhone(cleanPhone)) {
    showToast('رقم الموبايل غير صحيح، يجب أن يتكون من 11 رقماً ويبدأ بـ 010 أو 011 أو 012 أو 015.', 'error');
    return;
  }

  const email = normalizeLoginIdentifier(cleanPhone);
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await setDoc(doc(db, 'users', cred.user.uid), {
      uid: cred.user.uid,
      name: name.trim().replace(/\s+/g, ' '),
      phone: cleanPhone,
      email,
      role: 'servant',
      status: 'pending',
      hiddenFromLists: false,
      permissions: DEFAULT_SERVANT_PERMS,
      createdAt: serverTimestamp()
    });
    showToast('تم إرسال طلبك بنجاح! في انتظار موافقة مسؤول المركز.', 'success');
  } catch (err) {
    if (err.code === 'auth/email-already-in-use') {
      showToast('رقم الموبايل هذا مسجل بالفعل، جرّب تسجيل الدخول.', 'error');
    } else {
      showToast('حدث خطأ أثناء إنشاء الحساب، حاول مرة أخرى.', 'error');
    }
    throw err;
  }
}

export async function logoutUser(beforeSignOut) {
  if (typeof beforeSignOut === 'function') beforeSignOut();
  if (unsubscribeProfile) { unsubscribeProfile(); unsubscribeProfile = null; }
  APP_STATE.user = null;
  APP_STATE.profile = null;
  await signOut(auth);
  showToast('تم تسجيل الخروج.', 'info');
}
