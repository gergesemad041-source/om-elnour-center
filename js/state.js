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
  openNotesCount: 0,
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

// تنظيف وتوحيد بادئة القسم (حرفين إنجليزيين كحد أدنى وحتى 5 أحرف/أرقام)
export function normalizeCodePrefix(raw = '') {
  return normalizeDigits(String(raw || ''))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 5);
}

export function isValidCodePrefix(raw = '') {
  const p = normalizeCodePrefix(raw);
  return /^[A-Z]{2}[A-Z0-9]{0,3}$/.test(p);
}

export function findDuplicatePrefixCategory(prefix, categories = [], excludeId = null) {
  const target = normalizeCodePrefix(prefix);
  if (!target) return null;
  return categories.find(
    (c) => c && c.id !== excludeId && normalizeCodePrefix(c.codePrefix || '') === target
  ) || null;
}

// اقتراح بادئة تلقائية من حرفين إنجليزيين لأسماء الأقسام الشائعة (مع ضمان عدم التكرار)
export function suggestCategoryPrefix(catName = '', usedPrefixes = new Set()) {
  const normUsed = new Set(Array.from(usedPrefixes || []).map((x) => normalizeCodePrefix(x)).filter(Boolean));
  normUsed.add('IT'); // نحتفظ بـ IT للعام/بدون قسم
  const n = normalizeArabic(catName);

  const dictionary = [
    [/مسرح اسود|الاسود|black/, 'BS'],
    [/مسرح/, 'TH'],
    [/عرايس يد|عرائس يد|يد/, 'HP'],
    [/عرايس|عرائس|دميه|دمى|puppet/, 'PP'],
    [/ملابس|لبس|ازياء|جلباب|جلابيه|clothes/, 'CL'],
    [/العاب|لعبه|تحدي|game/, 'GM'],
    [/لوح وبري|لوح|وبري|flannel/, 'FB'],
    [/ماسكات|ماسك|اقنعه|قناع|mask/, 'MK'],
    [/مجلد مركب|مركب/, 'CF'],
    [/مجلدات|مجلد|فولدر|folder/, 'FL'],
    [/بوب اب|بوباب|pop/, 'PU'],
    [/صور|بوستر|لوحات|photo|pic/, 'PH'],
    [/كتب|كتاب|قصص|قصه|book/, 'BK'],
    [/ماكيت|مجسم|نموذج|model/, 'MD'],
    [/صوت|ميديا|فيديو|سماعه|audio|video/, 'AV'],
    [/ديكور|خامات|decor/, 'DC'],
    [/ادوات|وسائل|tool/, 'TL'],
    [/هدايا|جوائز|gift/, 'GF'],
    [/اطفال|حضانه|kids/, 'KD'],
    [/كشافه|معسكر|camp/, 'CP']
  ];

  // لو الاسم فيه حرفين إنجليزيين مباشرين
  const eng = String(catName || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (eng.length >= 2) {
    const candidate = eng.slice(0, 2);
    if (!normUsed.has(candidate)) return candidate;
  }

  for (const [rx, code] of dictionary) {
    if (rx.test(n) && !normUsed.has(code)) return code;
  }

  // اقتراح حرفين متتاليين غير مستخدمين (بدءاً من رمز الكلمة أو A..Z)
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let i = 0; i < letters.length; i++) {
    for (let j = 0; j < letters.length; j++) {
      const c = letters[i] + letters[j];
      if (!normUsed.has(c)) return c;
    }
  }
  return 'CT';
}

export function findDuplicateCodeItem(code, items = [], excludeId = null) {
  const target = normalizeCode(code);
  if (!target) return null;
  return items.find((it) => it && it.id !== excludeId && normalizeCode(it.code) === target) || null;
}

export function generateNextUniqueCode(items = [], prefix = 'IT') {
  const p = normalizeCodePrefix(prefix) || 'IT';
  const used = new Set(items.map((it) => normalizeCode(it.code)).filter(Boolean));
  const rx = new RegExp(`^${p}-?(\\d+)$`, 'i');
  let maxNum = 0;
  for (const it of items) {
    const m = normalizeCode(it.code).match(rx);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  }
  let candidateNum = Math.max(maxNum + 1, 1);
  let code = `${p}-${String(candidateNum).padStart(3, '0')}`;
  while (used.has(normalizeCode(code))) {
    candidateNum++;
    code = `${p}-${String(candidateNum).padStart(3, '0')}`;
  }
  return code;
}

// تحويل كود الشيت لبادئة القسم تلقائياً (مثلاً "1" مع بادئة "CL" يصبح "CL-001")
export function buildPrefixedCode(rawCode = '', prefix = 'IT', existingItems = []) {
  const p = normalizeCodePrefix(prefix) || 'IT';
  const clean = normalizeCode(rawCode);
  if (!clean) return generateNextUniqueCode(existingItems, p);
  // لو القيمة أرقام فقط (مثل 1..100 في الإكسيل) نضيف بادئة القسم تلقائياً
  if (/^\d+$/.test(clean)) {
    const n = parseInt(clean, 10);
    return `${p}-${String(Math.max(0, n)).padStart(3, '0')}`;
  }
  // لو مكتوب بالفعل بالبادئة بدون شرطة مثل CL1 -> CL-001
  const mNoDash = clean.match(new RegExp(`^${p}(\\d+)$`, 'i'));
  if (mNoDash) {
    return `${p}-${String(parseInt(mNoDash[1], 10)).padStart(3, '0')}`;
  }
  return clean;
}

// استخراج الرقم التسلسلي من الكود للترتيب الذكي عند إعادة الترقيم
export function extractNumericSuffix(code = '') {
  const norm = normalizeCode(code);
  const m = norm.match(/(\d+)$/);
  return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER;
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
// يضبط الجودة والأبعاد تلقائياً لضمان بقاء المستند داخل حد Firestore (1MB) حتى عند رفع عدة صور أو صفحات مجلد
export function compressImageFile(file, maxDim = 560, quality = 0.72, targetMaxChars = 120000) {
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
        const renderAt = (dim, q, forceJpeg = false) => {
          let { width, height } = img;
          if (width > dim || height > dim) {
            if (width >= height) {
              height = Math.round((height * dim) / width);
              width = dim;
            } else {
              width = Math.round((width * dim) / height);
              height = dim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          let out = '';
          if (!forceJpeg) {
            out = canvas.toDataURL('image/webp', q);
            if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', q);
          } else {
            out = canvas.toDataURL('image/jpeg', q);
          }
          return { dataUrl: out, width: canvas.width, height: canvas.height };
        };

        let attempt = renderAt(maxDim, quality);
        const fallbacks = [
          [maxDim, Math.min(quality, 0.58), false],
          [Math.min(maxDim, 480), 0.55, false],
          [Math.min(maxDim, 420), 0.5, true],
          [Math.min(maxDim, 360), 0.45, true]
        ];
        for (const [d, q, fj] of fallbacks) {
          if (attempt.dataUrl.length <= targetMaxChars) break;
          attempt = renderAt(d, q, fj);
        }

        const finalBytes = Math.round((attempt.dataUrl.length * 3) / 4);
        resolve({
          dataUrl: attempt.dataUrl,
          originalBytes: file.size,
          finalBytes,
          width: attempt.width,
          height: attempt.height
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

// استخراج قائمة كل الصور بتوافق كامل مع البيانات القديمة (image) والجديدة (images[])
export function getImagesList(obj) {
  if (!obj) return [];
  const out = [];
  if (Array.isArray(obj.images)) {
    for (const s of obj.images) {
      if (typeof s === 'string' && s.trim() && !out.includes(s)) out.push(s);
    }
  }
  if (typeof obj.image === 'string' && obj.image.trim() && !out.includes(obj.image)) {
    out.unshift(obj.image);
  }
  return out;
}

export function getIdImagesList(obj) {
  if (!obj) return [];
  const out = [];
  if (Array.isArray(obj.idImages)) {
    for (const s of obj.idImages) {
      if (typeof s === 'string' && s.trim() && !out.includes(s)) out.push(s);
    }
  }
  if (typeof obj.idImage === 'string' && obj.idImage.trim() && !out.includes(obj.idImage)) {
    out.unshift(obj.idImage);
  }
  return out;
}

export function calcImagesChars(images = []) {
  return (images || []).reduce((sum, s) => sum + (typeof s === 'string' ? s.length : 0), 0);
}

// عارض صور كامل (Lightbox) مع أسهم تنقل وصور مصغرة لمتابعة عدة اتجاهات أو صفحات مجلد
export function openGalleryLightbox(images = [], title = '', startIdx = 0) {
  const list = (images || []).filter(Boolean);
  if (!list.length) return;
  let idx = Math.max(0, Math.min(list.length - 1, Number(startIdx) || 0));

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-[70] bg-slate-950/90 backdrop-blur-sm flex flex-col justify-between p-3 sm:p-5';

  const onKey = (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft') { idx = (idx + 1) % list.length; render(); }
    else if (e.key === 'ArrowRight') { idx = (idx - 1 + list.length) % list.length; render(); }
  };

  const close = () => {
    document.removeEventListener('keydown', onKey);
    modal.remove();
  };

  function render() {
    modal.innerHTML = `
      <div class="flex items-center justify-between text-white gap-3 pb-2">
        <div class="min-w-0">
          <p class="font-black text-sm sm:text-base truncate">${escapeHtml(title || 'عرض الصور')}</p>
          ${list.length > 1 ? `<p class="text-[11px] text-[#C5D7F5] font-bold">صورة ${idx + 1} من ${list.length}</p>` : ''}
        </div>
        <button type="button" class="glb-close w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white font-black text-base flex items-center justify-center shrink-0">✕</button>
      </div>

      <div class="relative flex-1 flex items-center justify-center min-h-0 my-2">
        ${list.length > 1 ? `
          <button type="button" id="glb-prev" class="absolute right-1 sm:right-3 z-10 w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-black/50 hover:bg-black/75 text-white text-xl font-black flex items-center justify-center shadow">›</button>
        ` : ''}
        <img src="${list[idx]}" alt="${escapeHtml(title)}" class="max-w-full max-h-[72vh] rounded-2xl object-contain shadow-2xl bg-black/20" />
        ${list.length > 1 ? `
          <button type="button" id="glb-next" class="absolute left-1 sm:left-3 z-10 w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-black/50 hover:bg-black/75 text-white text-xl font-black flex items-center justify-center shadow">‹</button>
        ` : ''}
      </div>

      ${list.length > 1 ? `
        <div class="flex items-center justify-center gap-2 overflow-x-auto py-2 px-1">
          ${list.map((src, i) => `
            <button type="button" data-glb-idx="${i}" class="w-14 h-14 rounded-xl overflow-hidden shrink-0 border-2 transition ${i === idx ? 'border-white ring-2 ring-[#2563EB] scale-105' : 'border-white/25 opacity-65 hover:opacity-100'}">
              <img src="${src}" class="w-full h-full object-cover" />
            </button>
          `).join('')}
        </div>
      ` : '<div class="h-4"></div>'}
    `;

    modal.querySelector('.glb-close').onclick = close;
    modal.querySelector('#glb-prev')?.addEventListener('click', () => { idx = (idx - 1 + list.length) % list.length; render(); });
    modal.querySelector('#glb-next')?.addEventListener('click', () => { idx = (idx + 1) % list.length; render(); });
    modal.querySelectorAll('[data-glb-idx]').forEach((b) => {
      b.onclick = () => { idx = Number(b.dataset.glbIdx); render(); };
    });
  }

  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(modal);
  render();
}

// مكوّن موحد لرفع وتصوير أكثر من صورة (مع ضغط ذكي + تعيين صورة رئيسية + حذف + معاينة + حماية حجم المستند)
export function mountMultiImageUploader(container, opts = {}) {
  const {
    initialImages = [],
    maxImages = 12,
    maxTotalChars = 780000,
    maxDim = 560,
    quality = 0.70,
    targetMaxChars = 68000,
    title = 'الصور (يمكنك رفع أكثر من صورة للاتجاهات أو صفحات مجلد)',
    camLabel = 'تصوير بالكاميرا',
    galLabel = 'اختيار من المعرض (متعدد)',
    theme = 'navy',
    getExternalUsedChars = () => 0,
    onChange = () => {}
  } = opts;

  let images = [...(initialImages || []).filter(Boolean)];
  let statusMsg = '';
  let statusTone = 'text-emerald-700';

  const themeBox = theme === 'amber'
    ? 'bg-amber-50/70 border-amber-200'
    : theme === 'indigo'
    ? 'bg-white border-indigo-200/80'
    : 'bg-slate-50 border-slate-200';

  const uid = 'miu_' + Math.random().toString(36).slice(2, 8);

  function notify() {
    onChange([...images]);
  }

  function render() {
    const totalChars = calcImagesChars(images);
    const totalBytes = Math.round((totalChars * 3) / 4);
    const extChars = Number(getExternalUsedChars() || 0);
    const remainingChars = Math.max(0, maxTotalChars - totalChars - extChars);
    const nearLimit = remainingChars < 100000 && images.length > 0;

    container.innerHTML = `
      <div class="rounded-2xl p-3.5 border ${themeBox} space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p class="text-xs font-extrabold text-[#0B2A5B] leading-snug">${escapeHtml(title)}</p>
          <span class="text-[11px] font-black shrink-0 ${nearLimit ? 'text-amber-700' : 'text-slate-500'}">
            ${images.length} / ${maxImages} صورة ${images.length ? `• ${formatBytes(totalBytes)}` : ''}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <label class="px-3.5 py-2 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-extrabold cursor-pointer inline-flex items-center gap-1.5 shadow-xs ${images.length >= maxImages ? 'opacity-50 pointer-events-none' : ''}">
            <i data-lucide="camera" class="w-4 h-4"></i>
            <span>${escapeHtml(camLabel)}</span>
            <input id="${uid}_cam" type="file" accept="image/*" capture="environment" class="hidden" ${images.length >= maxImages ? 'disabled' : ''} />
          </label>
          <label class="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-extrabold cursor-pointer inline-flex items-center gap-1.5 shadow-xs ${images.length >= maxImages ? 'opacity-50 pointer-events-none' : ''}">
            <i data-lucide="images" class="w-4 h-4"></i>
            <span>${escapeHtml(galLabel)}</span>
            <input id="${uid}_gal" type="file" accept="image/*" multiple class="hidden" ${images.length >= maxImages ? 'disabled' : ''} />
          </label>
          ${images.length > 1 ? `
            <button type="button" id="${uid}_clear" class="px-3 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 text-[11px] font-bold">
              مسح الكل
            </button>
          ` : ''}
        </div>

        ${statusMsg ? `<p class="text-[11px] font-bold ${statusTone}">${escapeHtml(statusMsg)}</p>` : ''}

        ${images.length ? `
          <div class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
            ${images.map((src, i) => `
              <div class="relative group rounded-xl overflow-hidden bg-white border ${i === 0 ? 'border-[#0B2A5B] ring-2 ring-[#C5D7F5]' : 'border-slate-200'} aspect-square">
                <img src="${src}" data-miu-view="${i}" class="w-full h-full object-cover cursor-pointer" title="اضغط للتكبير" />
                <button type="button" data-miu-del="${i}" title="حذف الصورة"
                  class="absolute top-1 left-1 w-6 h-6 rounded-full bg-red-600/90 hover:bg-red-700 text-white text-[11px] font-black flex items-center justify-center shadow">✕</button>
                ${i === 0
                  ? `<span class="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md bg-[#0B2A5B]/90 text-white text-[9px] font-extrabold">رئيسية</span>`
                  : `<button type="button" data-miu-cover="${i}" title="تعيين كصورة رئيسية"
                      class="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md bg-white/90 hover:bg-[#0B2A5B] hover:text-white text-[#0B2A5B] text-[9px] font-extrabold shadow">★ رئيسية</button>`
                }
              </div>
            `).join('')}
          </div>
          <p class="text-[10px] text-slate-500 font-semibold">يمكنك الضغط على أي صورة لتكبيرها، أو الضغط على "★ رئيسية" لاختيار صورة الغلاف.</p>
        ` : `
          <div class="rounded-xl border border-dashed border-slate-300 bg-white/70 py-4 px-3 text-center text-[11px] text-slate-400 font-bold">
            لم تتم إضافة صور بعد — اضغط "تصوير بالكاميرا" لالتقاط صورة تلو الأخرى، أو اختر عدة صور معاً من المعرض.
          </div>
        `}
      </div>
    `;

    if (window.lucide) window.lucide.createIcons();

    const handleFiles = async (fileList) => {
      const files = Array.from(fileList || []).filter((f) => f && f.type.startsWith('image/'));
      if (!files.length) return;

      const slotsLeft = Math.max(0, maxImages - images.length);
      if (slotsLeft <= 0) {
        statusMsg = `وصلت للحد الأقصى (${maxImages} صورة).`;
        statusTone = 'text-amber-700';
        render();
        return;
      }

      const toProcess = files.slice(0, slotsLeft);
      let added = 0;
      let skippedBudget = false;
      let origSum = 0;
      let finalSum = 0;

      statusMsg = `جاري ضغط وتجهيز ${toProcess.length} صورة...`;
      statusTone = 'text-[#2563EB]';
      const camEl = container.querySelector(`#${uid}_cam`);
      const galEl = container.querySelector(`#${uid}_gal`);
      if (camEl) camEl.disabled = true;
      if (galEl) galEl.disabled = true;

      for (const file of toProcess) {
        try {
          const res = await compressImageFile(file, maxDim, quality, targetMaxChars);
          const curUsed = calcImagesChars(images) + Number(getExternalUsedChars() || 0);
          if (curUsed + res.dataUrl.length > maxTotalChars) {
            skippedBudget = true;
            break;
          }
          images.push(res.dataUrl);
          origSum += res.originalBytes;
          finalSum += res.finalBytes;
          added++;
        } catch (err) {
          console.warn(err);
        }
      }

      if (added > 0) {
        statusMsg = `تمت إضافة ${added} صورة وضغطها بنجاح (${formatBytes(origSum)} ← ${formatBytes(finalSum)})`;
        statusTone = 'text-emerald-700';
        if (skippedBudget) {
          statusMsg += ' — تم التوقف عند الحد الآمن لحجم الحفظ في قاعدة البيانات.';
          statusTone = 'text-amber-700';
        } else if (files.length > slotsLeft) {
          statusMsg += ` — تم قبول أول ${slotsLeft} صور فقط (الحد الأقصى ${maxImages}).`;
        }
        notify();
      } else if (skippedBudget) {
        statusMsg = 'وصلت للحد الآمن لحجم الصور داخل هذا الطلب/العنصر — يمكنك حذف صورة أو استخدام عدد صور أقل.';
        statusTone = 'text-red-600';
      } else {
        statusMsg = 'تعذر قراءة الصور المختارة.';
        statusTone = 'text-red-600';
      }
      render();
    };

    container.querySelector(`#${uid}_cam`)?.addEventListener('change', (e) => {
      handleFiles(e.target.files);
      e.target.value = '';
    });
    container.querySelector(`#${uid}_gal`)?.addEventListener('change', (e) => {
      handleFiles(e.target.files);
      e.target.value = '';
    });
    container.querySelector(`#${uid}_clear`)?.addEventListener('click', () => {
      images = [];
      statusMsg = '';
      notify();
      render();
    });
    container.querySelectorAll('[data-miu-del]').forEach((b) => {
      b.onclick = () => {
        images.splice(Number(b.dataset.miuDel), 1);
        statusMsg = '';
        notify();
        render();
      };
    });
    container.querySelectorAll('[data-miu-cover]').forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.miuCover);
        const [picked] = images.splice(i, 1);
        images.unshift(picked);
        statusMsg = 'تم تعيين الصورة كغلاف رئيسي.';
        statusTone = 'text-[#0B2A5B]';
        notify();
        render();
      };
    });
    container.querySelectorAll('[data-miu-view]').forEach((img) => {
      img.onclick = () => openGalleryLightbox(images, title, Number(img.dataset.miuView));
    });
  }

  render();

  return {
    getImages: () => [...images],
    setImages: (next) => { images = [...(next || []).filter(Boolean)]; statusMsg = ''; render(); },
    clear: () => { images = []; statusMsg = ''; render(); notify(); }
  };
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
