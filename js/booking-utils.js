import { normalizeDigits } from "./state.js";

// ترتيب أيام الأسبوع للعرض بالعربي (بدءاً من السبت)
export const WEEKDAYS_ORDER = [
  { day: 6, name: 'السبت', short: 'سبت' },
  { day: 0, name: 'الأحد', short: 'أحد' },
  { day: 1, name: 'الاثنين', short: 'اثنين' },
  { day: 2, name: 'الثلاثاء', short: 'ثلاثاء' },
  { day: 3, name: 'الأربعاء', short: 'أربعاء' },
  { day: 4, name: 'الخميس', short: 'خميس' },
  { day: 5, name: 'الجمعة', short: 'جمعة' }
];

export const DEFAULT_WEEKLY_SCHEDULE = {
  0: { open: false, from: '17:00', to: '21:00' }, // الأحد
  1: { open: false, from: '17:00', to: '21:00' }, // الاثنين
  2: { open: false, from: '17:00', to: '21:00' }, // الثلاثاء
  3: { open: false, from: '17:00', to: '21:00' }, // الأربعاء
  4: { open: true,  from: '17:00', to: '21:00' }, // الخميس
  5: { open: true,  from: '17:00', to: '21:00' }, // الجمعة
  6: { open: true,  from: '17:00', to: '21:00' }  // السبت
};

export const DEFAULT_BOOKING_RULES = {
  weeklySchedule: DEFAULT_WEEKLY_SCHEDULE,
  timeStepMinutes: 30,
  blockedDates: [],
  workingHoursNote: '',
  // إعدادات وشروط كنيستنا (داخلي)
  noticeInternal: 'مرحباً بخدام كنيستنا في مركز أم النور — حدد يوم ووقت الاستلام والإرجاع أولاً لتظهر لك الكميات المتاحة بدقة.',
  termsInternal: [
    'يرجى الالتزام بيوم وساعة الاستلام والإرجاع المحددين في الطلب.',
    'المحافظة على سلامة ونظافة العرايس والملابس والأدوات وإرجاعها كاملة.',
    'في حالة حدوث تلف أو فقدان لأي قطعة يرجى إبلاغ مسؤول المركز فوراً.',
    'الحجز لا يُعتبر نهائياً إلا بعد تأكيد مسؤول المركز.'
  ].join('\n'),
  // إعدادات وشروط الكنائس التانية (خارجي)
  noticeExternal: 'مرحباً بخدام الكنائس الشقيقة في مركز أم النور — يُرجى تحديد يوم ووقت الاستلام والإرجاع مع تجهيز صورة البطاقة الشخصية.',
  termsExternal: [
    'يجب إرفاق صورة واضحة للبطاقة الشخصية (الوجه الأمامي) لمقدم الطلب.',
    'الالتزام التام بموعد الاستلام والإرجاع خلال أيام وساعات عمل المركز فقط.',
    'المحافظة على جميع الأدوات والملابس والعرايس وإرجاعها بحالتها السليمة.',
    'يتحمل المستعير مسؤولية إصلاح أو تعويض أي قطعة تالفة أو مفقودة.'
  ].join('\n'),
  maxBookingDays: 0, // 0 = بدون حد أقصى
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

export function mergeBookingRules(raw = {}) {
  const mergedSchedule = {};
  for (const w of WEEKDAYS_ORDER) {
    const def = DEFAULT_WEEKLY_SCHEDULE[w.day];
    const saved = raw.weeklySchedule?.[w.day] || raw.weeklySchedule?.[String(w.day)];
    mergedSchedule[w.day] = saved
      ? { open: Boolean(saved.open), from: saved.from || def.from, to: saved.to || def.to }
      : { ...def };
  }

  return {
    ...DEFAULT_BOOKING_RULES,
    ...raw,
    weeklySchedule: mergedSchedule,
    timeStepMinutes: Number(raw.timeStepMinutes) === 60 ? 60 : 30,
    blockedDates: Array.isArray(raw.blockedDates) ? raw.blockedDates : [],
    noticeInternal: raw.noticeInternal ?? raw.noticeBanner ?? DEFAULT_BOOKING_RULES.noticeInternal,
    termsInternal: raw.termsInternal ?? raw.terms ?? DEFAULT_BOOKING_RULES.termsInternal,
    noticeExternal: raw.noticeExternal ?? raw.noticeBanner ?? DEFAULT_BOOKING_RULES.noticeExternal,
    termsExternal: raw.termsExternal ?? raw.terms ?? DEFAULT_BOOKING_RULES.termsExternal,
    maxBookingDays: Number.isFinite(Number(raw.maxBookingDays)) ? Number(raw.maxBookingDays) : 0
  };
}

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

export function getDayOfWeekFromISO(isoDate) {
  if (!isoDate) return 0;
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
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

export function formatArabicTime(hhmm = '') {
  if (!hhmm || !hhmm.includes(':')) return '';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const period = h >= 12 ? 'م' : 'ص';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

export function timeToMinutes(hhmm = '00:00') {
  const [h, m] = String(hhmm).split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function minutesToTime(mins) {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function isDateOpen(isoDate, rules) {
  if (!isoDate) return false;
  const r = mergeBookingRules(rules);
  if (r.blockedDates.includes(isoDate)) return false;
  const dow = getDayOfWeekFromISO(isoDate);
  return Boolean(r.weeklySchedule[dow]?.open);
}

export function getDayHoursConfig(isoDate, rules) {
  const r = mergeBookingRules(rules);
  const dow = getDayOfWeekFromISO(isoDate);
  return r.weeklySchedule[dow] || { open: false, from: '17:00', to: '21:00' };
}

export function getTimeSlotsForDate(isoDate, rules, minTime = null) {
  if (!isoDate || !isDateOpen(isoDate, rules)) return [];
  const r = mergeBookingRules(rules);
  const cfg = getDayHoursConfig(isoDate, r);
  const startMins = timeToMinutes(cfg.from);
  const endMins = timeToMinutes(cfg.to);
  const step = r.timeStepMinutes === 60 ? 60 : 30;
  const minMins = minTime ? timeToMinutes(minTime) : -1;

  if (endMins < startMins) return [];
  const slots = [];
  for (let m = startMins; m <= endMins; m += step) {
    if (m >= minMins) {
      const val = minutesToTime(m);
      slots.push({ value: val, label: formatArabicTime(val) });
    }
  }
  return slots;
}

export function findNextOpenDate(startISO, rules, maxSearchDays = 120) {
  let cursor = startISO || getTodayISO();
  for (let i = 0; i <= maxSearchDays; i++) {
    if (isDateOpen(cursor, rules)) return cursor;
    cursor = addDaysISO(cursor, 1);
  }
  return '';
}

export function formatScheduleSummary(rules) {
  const r = mergeBookingRules(rules);
  const openDays = WEEKDAYS_ORDER.filter((w) => r.weeklySchedule[w.day]?.open);
  if (!openDays.length) return 'لم يتم تحديد أيام عمل مفتوحة حالياً.';

  // تجميع الأيام التي لها نفس التوقيت في صياغة عربية مرتبة
  const groups = new Map();
  for (const w of openDays) {
    const cfg = r.weeklySchedule[w.day];
    const key = `${cfg.from}-${cfg.to}`;
    if (!groups.has(key)) groups.set(key, { from: cfg.from, to: cfg.to, names: [] });
    groups.get(key).names.push(w.name);
  }

  const parts = [];
  for (const g of groups.values()) {
    parts.push(`${g.names.join(' و')}: من ${formatArabicTime(g.from)} حتى ${formatArabicTime(g.to)}`);
  }
  const baseText = parts.join(' • ');
  return r.workingHoursNote ? `${baseText} (${r.workingHoursNote})` : baseText;
}

export function datesOverlap(startA, endA, startB, endB) {
  if (!startA || !endA || !startB || !endB) return false;
  return startA <= endB && startB <= endA;
}

export function isOverdueBooking(booking) {
  if (!booking || booking.status !== 'handed_over') return false;
  return booking.returnDate && booking.returnDate < getTodayISO();
}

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
