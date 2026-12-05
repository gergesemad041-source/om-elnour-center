import { normalizeDigits } from "./state.js";

export const DEFAULT_BOOKING_RULES = {
  workingHours: 'الخميس والجمعة من 5:00 مساءً حتى 9:00 مساءً (أو بالتنسيق مع مسؤول المركز).',
  terms: [
    'يرجى الالتزام بموعد الاستلام وموعد الإرجاع المحددين في الطلب.',
    'المحافظة على سلامة ونظافة العرايس والملابس والأدوات وإرجاعها كاملة.',
    'في حالة حدوث تلف أو فقدان لأي قطعة يرجى إبلاغ مسؤول المركز فوراً.',
    'الحجز لا يُعتبر نهائياً إلا بعد تأكيد مسؤول المركز (ما لم يكن التأكيد التلقائي مفعلاً).'
  ].join('\n'),
  noticeBanner: 'مرحباً بكم في مركز أم النور لوسائل الإيضاح — اختر تاريخ الاستلام والتسليم أولاً لتظهر لك الكميات المتاحة بدقة.',
  maxBookingDays: 7,
  pauseInternal: false,
  pauseExternal: false,
  whatsappNumber: '',
  internalServices: [
    'حضانة',
    'أولى وتانية ابتدائي',
    'تالتة ورابعة ابتدائي',
    'خامسة وسادسة ابتدائي',
    'إعدادي',
    'ثانوي',
    'جامعة',
    'خريجين وشباب',
    'فريق المسرح / الكورال',
    'اجتماع عام / خدمة أخرى'
  ]
};

export const BOOKING_STATUS_META = {
  pending: {
    label: 'قيد المراجعة',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
    dot: '#D97706'
  },
  approved: {
    label: 'مقبول (بانتظار الاستلام)',
    badgeClass: 'bg-blue-100 text-blue-800 border-blue-200',
    dot: '#2563EB'
  },
  handed_over: {
    label: 'تم التسليم للخادم',
    badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    dot: '#4F46E5'
  },
  returned: {
    label: 'تم الإرجاع للمركز',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    dot: '#059669'
  },
  rejected: {
    label: 'مرفوض',
    badgeClass: 'bg-red-100 text-red-700 border-red-200',
    dot: '#DC2626'
  },
  cancelled: {
    label: 'ملغي',
    badgeClass: 'bg-slate-200 text-slate-700 border-slate-300',
    dot: '#64748B'
  }
};

export const ACTIVE_BOOKING_STATUSES = new Set(['pending', 'approved', 'handed_over']);

export function getTodayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysISO(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function diffDaysInclusive(startISO, endISO) {
  if (!startISO || !endISO) return 1;
  const [sy, sm, sd] = startISO.split('-').map(Number);
  const [ey, em, ed] = endISO.split('-').map(Number);
  const a = new Date(sy, sm - 1, sd);
  const b = new Date(ey, em - 1, ed);
  const diff = Math.round((b - a) / (1000 * 60 * 60 * 24));
  return Math.max(1, diff + 1);
}

export function formatArabicDate(isoDate) {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  try {
    return dt.toLocaleDateString('ar-EG', { weekday: 'short', day: 'numeric', month: 'short' });
  } catch {
    return isoDate;
  }
}

export function datesOverlap(startA, endA, startB, endB) {
  if (!startA || !endA || !startB || !endB) return false;
  return startA <= endB && startB <= endA;
}

export function isOverdueBooking(booking) {
  if (!booking || booking.status !== 'handed_over') return false;
  return booking.returnDate && booking.returnDate < getTodayISO();
}

/**
 * حساب الكمية المتاحة بدقة لأي عنصر خلال فترة محددة
 * يخصم تلقائياً القطع تحت الصيانة + القطع المحجوزة في أي طلب نشط متداخل في التواريخ
 */
export function calcAvailableQty(item, pickupDate, returnDate, slots = [], excludeBookingId = null) {
  const total = Math.max(0, Number(item.quantity || 0));
  const maint = Math.max(0, Number(item.maintenanceQty || 0));
  const usable = Math.max(0, total - maint);

  if (!pickupDate || !returnDate) return usable;

  let reserved = 0;
  for (const s of slots) {
    if (!s || s.id === excludeBookingId || s.bookingId === excludeBookingId) continue;
    if (!ACTIVE_BOOKING_STATUSES.has(s.status)) continue;
    if (!datesOverlap(pickupDate, returnDate, s.pickupDate, s.returnDate)) continue;
    const found = (s.items || []).find((x) => x.itemId === item.id);
    if (found) reserved += Number(found.qty || 0);
  }
  return Math.max(0, usable - reserved);
}

export function getUnitPrice(item, mode, pricingMode = 'per_booking', days = 1) {
  const base = mode === 'external'
    ? Number(item.externalPrice || 0)
    : Number(item.price || 0);
  if (base <= 0) return 0;
  if (mode === 'internal' && pricingMode === 'per_day') {
    return base * Math.max(1, days);
  }
  return base;
}

export function calcCartTotal(cartItems, mode, pricingMode = 'per_booking', days = 1) {
  return cartItems.reduce((sum, ci) => {
    const unit = getUnitPrice(ci, mode, pricingMode, days);
    return sum + unit * Number(ci.qty || 0);
  }, 0);
}

export function generateBookingCode() {
  const rnd = Math.floor(1000 + Math.random() * 9000);
  return `ON-${rnd}`;
}

export function buildWhatsAppUrl(rawPhone, message = '') {
  const clean = normalizeDigits(String(rawPhone || '')).replace(/[^0-9]/g, '');
  if (!clean) return '';
  let intl = clean;
  if (clean.startsWith('01') && clean.length === 11) {
    intl = '2' + clean;
  } else if (clean.startsWith('00')) {
    intl = clean.slice(2);
  }
  return `https://wa.me/${intl}?text=${encodeURIComponent(message)}`;
}
