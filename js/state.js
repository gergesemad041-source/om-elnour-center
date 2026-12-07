export const APP_STATE = {
  user: null,          // Firebase Auth User
  profile: null,       // Firestore User Profile
  systemConfig: {
    maintenanceMode: false,
    autoApproveBookings: false,
    pricingMode: 'per_booking', // 'per_booking' | 'per_day'
    aiEnabled: true,
    modules: {
      inventory: true,
      bookings: true,
      maintenance: true,
      production: true,
      tracking: true,
      quiz: true,
      treasury: true
    }
  },
  pendingUsersCount: 0,
  pendingBookingsCount: 0,
  pendingGradingCount: 0,
  maintenancePiecesCount: 0,
  activeProductionCount: 0,
  isOnline: navigator.onLine
};

// خريطة كل الصلاحيات التفصيلية القابلة للفتح والقفل الهرمي (أدمن -> مسؤول -> خادم)
export const PERM_GROUPS = [
  {
    key: 'inventory',
    title: 'المحتويات',
    icon: 'boxes',
    perms: [
      { key: 'view', label: 'عرض المحتويات' },
      { key: 'addEdit', label: 'إضافة وتعديل الأقسام والعناصر' },
      { key: 'delete', label: 'حذف عناصر' },
      { key: 'excelImport', label: 'الاستيراد من شيت إكسيل' },
      { key: 'aiTag', label: 'تشغيل التصنيف الذكي' },
      { key: 'maintenance', label: 'إدخال قطع تحت الصيانة من المحتويات' }
    ]
  },
  {
    key: 'maintenance',
    title: 'الصيانة',
    icon: 'wrench',
    perms: [
      { key: 'view', label: 'عرض قطع الصيانة وسجل الصيانة' },
      { key: 'resolve', label: 'فك الصيانة (إصلاح وإرجاع للمخزون)' },
      { key: 'writeOff', label: 'تسجيل تلف نهائي (خصم نهائي من العدد)' },
      { key: 'export', label: 'تصدير سجل الصيانة (Excel و PDF)' }
    ]
  },
  {
    key: 'production',
    title: 'تجهيز وسائل جديدة',
    icon: 'hammer',
    perms: [
      { key: 'view', label: 'عرض طلبات تجهيز الوسائل الجديدة' },
      { key: 'create', label: 'إضافة عمل / وسيلة جديدة يدوياً' },
      { key: 'updateStages', label: 'تحديث المراحل وإضافة التعديلات والتكاليف' },
      { key: 'finalize', label: 'القرار النهائي (إدراج للمحتوى أو تسليم نهائي)' },
      { key: 'export', label: 'تصدير سجل تجهيز الوسائل (Excel و PDF)' }
    ]
  },
  {
    key: 'bookings',
    title: 'الحجوزات',
    icon: 'calendar-check-2',
    perms: [
      { key: 'view', label: 'عرض جدول الحجوزات والأرشيف والتقارير' },
      { key: 'approve', label: 'قبول ورفض طلبات الحجز' },
      { key: 'editCancel', label: 'تعديل وإلغاء الحجوزات' },
      { key: 'handover', label: 'تنفيذ الاستلام والتسليم والمبالغ' },
      { key: 'viewIds', label: 'الاطلاع على صور البطاقات الشخصية' },
      { key: 'manageRules', label: 'تعديل المواعيد والشروط والتنبيهات' },
      { key: 'manageServices', label: 'إدارة أسماء الاجتماعات والأسر' },
      { key: 'manageBookingPolicies', label: 'التحكم في سياسات الحجز (أمين الأسرة، وسيلة جديدة، والتأكيد التلقائي)' }
    ]
  },
  {
    key: 'tracking',
    title: 'متابعة الخدام',
    icon: 'clipboard-check',
    perms: [
      { key: 'view', label: 'عرض سجل المتابعة' },
      { key: 'edit', label: 'تسجيل وتعديل متابعة الخدام' },
      { key: 'export', label: 'تنزيل تقارير Excel و PDF' }
    ]
  },
  {
    key: 'quiz',
    title: 'المسابقة',
    icon: 'trophy',
    perms: [
      { key: 'participate', label: 'دخول وحل المسابقات' },
      { key: 'manage', label: 'إنشاء وتعديل المسابقات وإعداداتها' },
      { key: 'grade', label: 'تصحيح الأسئلة المقالية وأكمل' }
    ]
  },
  {
    key: 'treasury',
    title: 'الصندوق (الماليات)',
    icon: 'wallet',
    perms: [
      { key: 'view', label: 'إظهار قسم الصندوق' }
    ]
  },
  {
    key: 'users',
    title: 'إدارة الخدام والصلاحيات',
    icon: 'users-round',
    perms: [
      { key: 'approve', label: 'قبول ورفض الحسابات الجديدة وإيقافها' },
      { key: 'managePermissions', label: 'توزيع صلاحيات الخدام' }
    ]
  }
];

export function buildPermissionsObject(defaultValue = false) {
  const obj = {};
  for (const g of PERM_GROUPS) {
    obj[g.key] = {};
    for (const p of g.perms) obj[g.key][p.key] = defaultValue;
  }
  return obj;
}

export const DEFAULT_SERVANT_PERMS = (() => {
  const p = buildPermissionsObject(false);
  p.inventory.view = true;
  p.bookings.view = true;
  p.quiz.participate = true;
  return p;
})();

export const ALL_PERMS_TRUE = buildPermissionsObject(true);

export function isSuperAdmin() {
  return APP_STATE.profile?.role === 'super_admin';
}

export function isManager() {
  return APP_STATE.profile?.role === 'manager';
}

export function hasPerm(group, perm) {
  if (isSuperAdmin()) return true;
  if (APP_STATE.systemConfig.modules[group] === false) return false;
  return Boolean(APP_STATE.profile?.permissions?.[group]?.[perm]);
}

export function canSeeSection(group) {
  if (isSuperAdmin()) return true;
  if (APP_STATE.systemConfig.modules[group] === false) return false;
  const g = APP_STATE.profile?.permissions?.[group];
  if (!g) return false;
  return Object.values(g).some(Boolean);
}

// تحويل الأرقام الهندية لعربية وتنظيف رقم الموبايل
export function normalizeDigits(str = '') {
  return String(str).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).trim();
}

export function isValidEgyptianPhone(phone) {
  return /^01[0125][0-9]{8}$/.test(normalizeDigits(phone));
}

export function isValidArabicTripleName(name) {
  const clean = name.trim().replace(/\s+/g, ' ');
  const arabicOnly = /^[؀-ۿ\s]+$/.test(clean);
  const words = clean.split(' ').filter((w) => w.length >= 2);
  return arabicOnly && words.length >= 3;
}

// تحويل رقم الموبايل لإيميل داخلي للدخول السهل بدون تعقيد
export function normalizeLoginIdentifier(input) {
  const clean = normalizeDigits(input).toLowerCase();
  if (clean.includes('@')) return clean;
  return `${clean}@omelnour.app`;
}

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function requireOnline() {
  if (!navigator.onLine) {
    showToast('لا يوجد اتصال بالإنترنت حالياً — تم إيقاف الحفظ لحماية بياناتك.', 'error');
    return false;
  }
  return true;
}

export function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const colors = {
    success: 'bg-emerald-600 text-white',
    error: 'bg-red-600 text-white',
    warning: 'bg-amber-500 text-white',
    info: 'bg-[#0B2A5B] text-white'
  };
  const el = document.createElement('div');
  el.className = `${colors[type] || colors.info} px-4 py-3 rounded-2xl shadow-xl text-xs sm:text-sm font-bold text-center pointer-events-auto transition-all duration-300`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.classList.add('opacity-0', '-translate-y-2');
    setTimeout(() => el.remove(), 300);
  }, 3600);
}

// توحيد الحروف العربية لبحث ذكي سريع ومنع التكرار
export function normalizeArabic(str = '') {
  return String(str)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

// توحيد الأكواد لمنع التكرار تماماً (توحيد الأرقام + إزالة المسافات الزائدة + حروف كبيرة)
export function normalizeCode(code = '') {
  return normalizeDigits(String(code || ''))
    .replace(/\s+/g, '')
    .toUpperCase();
}

export function findDuplicateCodeItem(code, items = [], excludeId = null) {
  const target = normalizeCode(code);
  if (!target) return null;
  return items.find((it) => it && it.id !== excludeId && normalizeCode(it.code) === target) || null;
}

export function generateNextUniqueCode(items = [], prefix = 'IT') {
  const used = new Set(items.map((it) => normalizeCode(it.code)).filter(Boolean));
  const rx = new RegExp(`^${prefix}-?(\\d+)$`, 'i');
  let maxNum = 0;
  for (const it of items) {
    const m = normalizeCode(it.code).match(rx);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  }
  let candidateNum = Math.max(maxNum + 1, 1);
  let code = `${prefix}-${String(candidateNum).padStart(3, '0')}`;
  while (used.has(normalizeCode(code))) {
    candidateNum++;
    code = `${prefix}-${String(candidateNum).padStart(3, '0')}`;
  }
  return code;
}

// تشفير رقم الموبايل بـ SHA-256 للمتابعة الآمنة بدون كشف الأرقام في قاعدة البيانات العامة
export async function hashPhoneForTracking(phone = '') {
  const clean = normalizeDigits(phone).replace(/[^0-9]/g, '');
  if (!clean) return '';
  try {
    if (window.crypto?.subtle) {
      const data = new TextEncoder().encode(`omelnour:${clean}`);
      const buf = await window.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
    }
  } catch { /* fallback below */ }
  let h = 2166136261;
  const s = `omelnour:${clean}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'fb_' + (h >>> 0).toString(16);
}

export function formatDateTimeAr(tsOrIso) {
  if (!tsOrIso) return '—';
  let dt = null;
  if (typeof tsOrIso === 'string') dt = new Date(tsOrIso);
  else if (typeof tsOrIso === 'number') dt = new Date(tsOrIso);
  else if (tsOrIso?.toDate) dt = tsOrIso.toDate();
  else if (tsOrIso?.seconds) dt = new Date(tsOrIso.seconds * 1000);
  if (!dt || Number.isNaN(dt.getTime())) return '—';
  try {
    return dt.toLocaleString('ar-EG', {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit'
    });
  } catch {
    return dt.toISOString().slice(0, 16).replace('T', ' ');
  }
}

// ضغط الصور تلقائياً على المتصفح قبل الحفظ (مجاني 100% بدون الحاجة لباقة Blaze)
export function compressImageFile(file, maxDim = 540, quality = 0.72) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('الملف المختار ليس صورة.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة.'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('الصورة غير صالحة.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let dataUrl = canvas.toDataURL('image/webp', quality);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        if (dataUrl.length > 140000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.55);
        }
        const finalBytes = Math.round((dataUrl.length * 3) / 4);
        resolve({
          dataUrl,
          originalBytes: file.size,
          finalBytes,
          width,
          height
        });
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

export function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// طباعة / تنزيل تقرير PDF عربي منسق بلوجو مركز أم النور بدون أي تكسير للحروف العربية
export function openArabicPrintReport({ title, subtitle = '', kpis = [], headers = [], rows = [], footerNote = '' }) {
  const win = window.open('', '_blank', 'width=1024,height=780');
  if (!win) {
    showToast('المتصفح منع فتح نافذة الطباعة — اسمح بالنوافذ المنبثقة (Pop-ups) وجرّب تاني.', 'warning');
    return;
  }
  const todayStr = new Date().toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' });
  const logoUrl = `${window.location.origin}/assets/logo.png`;

  win.document.write(`<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)} — مركز أم النور</title>
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&display=swap" rel="stylesheet" />
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Cairo', sans-serif; color: #0B2A5B; margin: 0; padding: 24px; background: #fff; }
    .header { display: flex; align-items: center; justify-content: space-between; border-bottom: 3px solid #0B2A5B; padding-bottom: 14px; margin-bottom: 18px; }
    .brand { display: flex; align-items: center; gap: 14px; }
    .brand img { width: 58px; height: 68px; object-fit: cover; border-radius: 50%; border: 2px solid #C5D7F5; background: #C5D7F5; }
    .brand h1 { margin: 0; font-size: 22px; font-weight: 900; }
    .brand p { margin: 2px 0 0; font-size: 12px; color: #475569; }
    .meta { text-align: left; font-size: 12px; color: #475569; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-bottom: 18px; }
    .kpi { background: #EBF3FF; border: 1px solid #C5D7F5; border-radius: 12px; padding: 10px 14px; }
    .kpi span { display: block; font-size: 11px; color: #475569; font-weight: 700; }
    .kpi strong { font-size: 18px; font-weight: 900; color: #0B2A5B; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { background: #0B2A5B; color: #fff; padding: 9px 8px; text-align: right; font-weight: 800; border: 1px solid #0B2A5B; }
    td { padding: 7px 8px; border: 1px solid #cbd5e1; color: #1e293b; font-weight: 600; }
    tr:nth-child(even) td { background: #f8fafc; }
    .footer { margin-top: 20px; padding-top: 10px; border-top: 1px dashed #cbd5e1; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; }
    .actions { margin-bottom: 16px; display: flex; gap: 8px; }
    .btn { background: #0B2A5B; color: #fff; border: none; padding: 10px 18px; border-radius: 10px; font-family: 'Cairo', sans-serif; font-weight: 800; cursor: pointer; font-size: 13px; }
    .btn-sec { background: #e2e8f0; color: #0B2A5B; }
    @media print { .no-print { display: none !important; } body { padding: 10px; } }
  </style>
</head>
<body>
  <div class="actions no-print">
    <button class="btn" onclick="window.print()">طباعة / حفظ بصيغة PDF</button>
    <button class="btn btn-sec" onclick="window.close()">إغلاق</button>
  </div>
  <div class="header">
    <div class="brand">
      <img src="${logoUrl}" alt="مركز أم النور" />
      <div>
        <h1>${escapeHtml(title)}</h1>
        ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}
      </div>
    </div>
    <div class="meta">
      <div><strong>مركز أم النور</strong></div>
      <div>تاريخ التقرير: ${todayStr}</div>
    </div>
  </div>
  ${kpis.length ? `<div class="kpis">${kpis.map((k) => `<div class="kpi"><span>${escapeHtml(k.label)}</span><strong>${escapeHtml(k.value)}</strong></div>`).join('')}</div>` : ''}
  <table>
    <thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
    <tbody>
      ${rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}
    </tbody>
  </table>
  <div class="footer">
    <span>${escapeHtml(footerNote || 'تم إصدار هذا التقرير من نظام مركز أم النور')}</span>
    <span>إجمالي السجلات: ${rows.length}</span>
  </div>
</body>
</html>`);
  win.document.close();
}
