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
      tracking: true,
      quiz: true,
      treasury: true
    }
  },
  pendingUsersCount: 0,
  isOnline: navigator.onLine
};

// خريطة كل الصلاحيات التفصيلية القابلة للفتح والقفل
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
      { key: 'maintenance', label: 'إدارة قطع تحت الصيانة' }
    ]
  },
  {
    key: 'bookings',
    title: 'الحجوزات',
    icon: 'calendar-check-2',
    perms: [
      { key: 'view', label: 'عرض جدول الحجوزات والتقارير' },
      { key: 'approve', label: 'قبول ورفض طلبات الحجز' },
      { key: 'editCancel', label: 'تعديل وإلغاء الحجوزات' },
      { key: 'handover', label: 'تنفيذ الاستلام والتسليم والمبالغ' },
      { key: 'viewIds', label: 'الاطلاع على صور البطاقات الشخصية' },
      { key: 'manageRules', label: 'تعديل المواعيد والشروط والتنبيهات' }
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
  }, 3500);
}
