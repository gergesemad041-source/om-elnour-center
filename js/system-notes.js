import {
  collection,
  addDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";

const THROTTLE_PREFIX = 'om_elnour_note_sent_';
const THROTTLE_MS = 6 * 60 * 60 * 1000; // 6 ساعات لمنع تكرار نفس الملاحظة من نفس الجهاز

export const NOTE_SOURCE_LABELS = {
  book_internal: 'لينك حجز كنيستنا',
  book_external: 'لينك حجز الكنائس التانية',
  ai_assistant: 'الذكاء الاصطناعي',
  internal_app: 'التطبيق الداخلي',
  manual: 'ملاحظة يدوية'
};

export const NOTE_SEVERITY_META = {
  error: { label: 'خطأ تقني', badgeClass: 'bg-red-100 text-red-700 border-red-200' },
  warning: { label: 'تحذير', badgeClass: 'bg-amber-100 text-amber-800 border-amber-200' },
  info: { label: 'ملاحظة', badgeClass: 'bg-[#EBF3FF] text-[#0B2A5B] border-[#C5D7F5]' }
};

function sanitizeStr(val, maxLen) {
  return String(val ?? '').trim().slice(0, maxLen);
}

// تسجيل الملاحظة أو الخطأ التقني في الخلفية بدون أي إظهار أو إزعاج لزوار لينكات الحجز
export async function reportSystemNote({
  source = 'internal_app',
  severity = 'warning',
  category = 'general',
  title = '',
  details = '',
  fingerprint = '',
  bypassThrottle = false
} = {}) {
  try {
    const cleanTitle = sanitizeStr(title, 160);
    const cleanDetails = sanitizeStr(details, 1500);
    if (!cleanTitle) return false;

    const allowedSources = new Set(['book_internal', 'book_external', 'internal_app', 'ai_assistant', 'manual']);
    const allowedSeverity = new Set(['error', 'warning', 'info']);
    const finalSource = allowedSources.has(source) ? source : 'internal_app';
    const finalSeverity = allowedSeverity.has(severity) ? severity : 'warning';
    const fp = sanitizeStr(fingerprint || `${finalSource}:${category}:${cleanTitle}`, 120);

    if (!bypassThrottle) {
      try {
        const key = THROTTLE_PREFIX + fp;
        const last = Number(localStorage.getItem(key) || 0);
        if (last && Date.now() - last < THROTTLE_MS) return false;
        localStorage.setItem(key, String(Date.now()));
      } catch {}
    }

    await addDoc(collection(db, 'systemNotes'), {
      title: cleanTitle,
      details: cleanDetails,
      source: finalSource,
      severity: finalSeverity,
      category: sanitizeStr(category, 40) || 'general',
      status: 'open',
      fingerprint: fp,
      pageUrl: sanitizeStr(window.location?.pathname || '', 300),
      userAgent: sanitizeStr(navigator?.userAgent || '', 240),
      createdAtMs: Date.now(),
      createdAt: serverTimestamp()
    });
    return true;
  } catch {
    // لا نظهر أي خطأ للزائر أبداً
    return false;
  }
}

let globalReporterAttached = false;
export function attachGlobalErrorReporter(source = 'book_internal') {
  if (globalReporterAttached) return;
  globalReporterAttached = true;

  window.addEventListener('error', (event) => {
    const msg = String(event?.message || '');
    if (!msg || msg === 'Script error.' || msg.includes('ResizeObserver')) return;
    reportSystemNote({
      source,
      severity: 'error',
      category: 'runtime',
      title: 'خطأ برمجي غير متوقع في الصفحة',
      details: `${msg}${event?.filename ? `\nالملف: ${event.filename}:${event.lineno || 0}` : ''}`,
      fingerprint: `${source}:js:${msg.slice(0, 60)}`
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason;
    const msg = String(reason?.message || reason?.code || reason || '').trim();
    if (!msg || msg.includes('ResizeObserver')) return;
    reportSystemNote({
      source,
      severity: 'error',
      category: 'runtime',
      title: 'عملية غير مكتملة في الخلفية',
      details: msg,
      fingerprint: `${source}:rej:${msg.slice(0, 60)}`
    });
  });
}
