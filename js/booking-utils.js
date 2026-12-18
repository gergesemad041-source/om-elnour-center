import { normalizeDigits } from "./state.js";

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
  0: { open: false, from: '17:00', to: '21:00' },
  1: { open: false, from: '17:00', to: '21:00' },
  2: { open: false, from: '17:00', to: '21:00' },
  3: { open: false, from: '17:00', to: '21:00' },
  4: { open: true,  from: '17:00', to: '21:00' },
  5: { open: true,  from: '09:00', to: '17:00' },
  6: { open: true,  from: '17:00', to: '21:00' }
};

export const DEFAULT_BOOKING_RULES = {
  scheduleInternal: DEFAULT_WEEKLY_SCHEDULE,
  timeStepInternal: 30,
  maxBookingDaysInternal: 0,
  workingHoursNoteInternal: '',
  blockedDatesInternal: [],
  pauseInternal: false,
  noticeInternal: 'مرحباً بكم في مركز أم النور — حدد يوم ووقت الاستلام والإرجاع أولاً لتظهر لك الكميات المتاحة بدقة.',
  termsInternal: [
    'يرجى الالتزام بيوم وساعة الاستلام والإرجاع المحددين في الطلب.',
    'المحافظة على سلامة ونظافة العرايس والملابس والأدوات وإرجاعها كاملة.',
    'في حالة حدوث تلف أو فقدان لأي قطعة يرجى إبلاغ مسؤول المركز فوراً.',
    'الحجز لا يُعتبر نهائياً إلا بعد تأكيد مسؤول المركز.'
  ].join('\n'),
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
  ],

  scheduleExternal: DEFAULT_WEEKLY_SCHEDULE,
  timeStepExternal: 30,
  maxBookingDaysExternal: 0,
  workingHoursNoteExternal: '',
  blockedDatesExternal: [],
  pauseExternal: false,
  noticeExternal: 'مرحباً بكم في مركز أم النور — حدد يوم ووقت الاستلام والإرجاع أولاً لتظهر لك الكميات المتاحة بدقة.',
  termsExternal: [
    'يجب إرفاق صورة واضحة للبطاقة الشخصية (الوجه الأمامي) لمقدم الطلب.',
    'الالتزام التام بموعد الاستلام والإرجاع خلال أيام وساعات عمل المركز المحددة.',
    'المحافظة على جميع الأدوات والملابس والعرايس وإرجاعها بحالتها السليمة.',
    'يتحمل المستعير مسؤولية إصلاح أو تعويض أي قطعة تالفة أو مفقودة.'
  ].join('\n'),

  whatsappNumber: '',
  requireLeaderInternal: true,
  requireLeaderExternal: true,
  allowCustomItemsInternal: true,
  allowCustomItemsExternal: true,
  autoApproveCustomItems: false,
  showPricesInternal: true
};

export const PRODUCTION_STAGES = [
  { key: 'buying_materials', label: 'شراء خامات', icon: 'shopping-cart', badgeClass: 'bg-sky-100 text-sky-800 border-sky-200' },
  { key: 'making', label: 'عمل الوسيلة', icon: 'hammer', badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200' },
  { key: 'inspection', label: 'المعاينة', icon: 'eye', badgeClass: 'bg-amber-100 text-amber-800 border-amber-200' },
  { key: 'modification', label: 'تعديل / إضافة', icon: 'edit-3', badgeClass: 'bg-rose-100 text-rose-800 border-rose-200' },
  { key: 'ready_for_delivery', label: 'جاهز للتسليم', icon: 'package-check', badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200' }
];

export const PRODUCTION_FINAL_META = {
  active: { label: 'قيد التجهيز', badgeClass: 'bg-blue-100 text-blue-800 border-blue-200' },
  added_to_inventory: { label: 'تم إضافته للمحتوى (متاح للحجز)', badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  added_to_inventory_handed: { label: 'تم إضافته للمحتوى وتم التسليم للأسرة', badgeClass: 'bg-teal-100 text-teal-800 border-teal-200' },
  delivered_permanently: { label: 'تم التسليم بشكل نهائي للأسرة', badgeClass: 'bg-violet-100 text-violet-800 border-violet-200' },
  cancelled: { label: 'ملغي', badgeClass: 'bg-slate-200 text-slate-700 border-slate-300' }
};

export const BOOKING_STATUS_META = {
  pending: { label: 'قيد المراجعة', badgeClass: 'bg-amber-100 text-amber-800 border-amber-200', dot: '#D97706' },
  approved: { label: 'مقبول (بانتظار الاستلام)', badgeClass: 'bg-blue-100 text-blue-800 border-blue-200', dot: '#2563EB' },
  handed_over: { label: 'تم التسليم للخادم', badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200', dot: '#4F46E5' },
  returned: { label: 'تم الإرجاع للمركز', badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200', dot: '#059669' },
  rejected: { label: 'مرفوض', badgeClass: 'bg-red-100 text-red-700 border-red-200', dot: '#DC2626' },
  cancelled: { label: 'ملغي', badgeClass: 'bg-slate-200 text-slate-700 border-slate-300', dot: '#64748B' }
};

export const ACTIVE_BOOKING_STATUSES = new Set(['pending', 'approved', 'handed_over']);

function normalizeSchedule(rawSched) {
  const out = {};
  for (const w of WEEKDAYS_ORDER) {
    const def = DEFAULT_WEEKLY_SCHEDULE[w.day];
    const saved = rawSched?.[w.day] || rawSched?.[String(w.day)];
    out[w.day] = saved
      ? { open: Boolean(saved.open), from: saved.from || def.from, to: saved.to || def.to }
      : { ...def };
  }
  return out;
}

export function mergeBookingRules(raw = {}) {
  const legacySched = raw.weeklySchedule || DEFAULT_WEEKLY_SCHEDULE;
  const legacyStep = Number(raw.timeStepMinutes) === 60 ? 60 : 30;
  const legacyMax = Number.isFinite(Number(raw.maxBookingDays)) ? Number(raw.maxBookingDays) : 0;
  const legacyNote = raw.workingHoursNote || '';

  return {
    ...DEFAULT_BOOKING_RULES,
    ...raw,
    scheduleInternal: normalizeSchedule(raw.scheduleInternal || legacySched),
    timeStepInternal: Number(raw.timeStepInternal ?? legacyStep) === 60 ? 60 : 30,
    maxBookingDaysInternal: Number.isFinite(Number(raw.maxBookingDaysInternal ?? legacyMax)) ? Number(raw.maxBookingDaysInternal ?? legacyMax) : 0,
    workingHoursNoteInternal: raw.workingHoursNoteInternal ?? legacyNote,
    blockedDatesInternal: Array.isArray(raw.blockedDatesInternal) ? raw.blockedDatesInternal : (Array.isArray(raw.blockedDates) ? raw.blockedDates : []),
    noticeInternal: raw.noticeInternal ?? raw.noticeBanner ?? DEFAULT_BOOKING_RULES.noticeInternal,
    termsInternal: raw.termsInternal ?? raw.terms ?? DEFAULT_BOOKING_RULES.termsInternal,

    scheduleExternal: normalizeSchedule(raw.scheduleExternal || legacySched),
    timeStepExternal: Number(raw.timeStepExternal ?? legacyStep) === 60 ? 60 : 30,
    maxBookingDaysExternal: Number.isFinite(Number(raw.maxBookingDaysExternal ?? legacyMax)) ? Number(raw.maxBookingDaysExternal ?? legacyMax) : 0,
    workingHoursNoteExternal: raw.workingHoursNoteExternal ?? legacyNote,
    blockedDatesExternal: Array.isArray(raw.blockedDatesExternal) ? raw.blockedDatesExternal : (Array.isArray(raw.blockedDates) ? raw.blockedDates : []),
    noticeExternal: raw.noticeExternal ?? raw.noticeBanner ?? DEFAULT_BOOKING_RULES.noticeExternal,
    termsExternal: raw.termsExternal ?? raw.terms ?? DEFAULT_BOOKING_RULES.termsExternal,
    requireLeaderInternal: raw.requireLeaderInternal !== undefined ? Boolean(raw.requireLeaderInternal) : true,
    requireLeaderExternal: raw.requireLeaderExternal !== undefined ? Boolean(raw.requireLeaderExternal) : true,
    allowCustomItemsInternal: raw.allowCustomItemsInternal !== undefined ? Boolean(raw.allowCustomItemsInternal) : true,
    allowCustomItemsExternal: raw.allowCustomItemsExternal !== undefined ? Boolean(raw.allowCustomItemsExternal) : true,
    autoApproveCustomItems: Boolean(raw.autoApproveCustomItems),
    showPricesInternal: raw.showPricesInternal !== undefined ? Boolean(raw.showPricesInternal) : true
  };
}

export function getModeRuleSet(rules, mode = 'internal') {
  const r = mergeBookingRules(rules);
  if (mode === 'external') {
    return {
      schedule: r.scheduleExternal,
      timeStepMinutes: r.timeStepExternal,
      maxBookingDays: r.maxBookingDaysExternal,
      workingHoursNote: r.workingHoursNoteExternal,
      blockedDates: r.blockedDatesExternal,
      paused: Boolean(r.pauseExternal),
      notice: r.noticeExternal,
      terms: r.termsExternal
    };
  }
  return {
    schedule: r.scheduleInternal,
    timeStepMinutes: r.timeStepInternal,
    maxBookingDays: r.maxBookingDaysInternal,
    workingHoursNote: r.workingHoursNoteInternal,
    blockedDates: r.blockedDatesInternal,
    paused: Boolean(r.pauseInternal),
    notice: r.noticeInternal,
    terms: r.termsInternal
  };
}

export function getTodayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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
  const diff = Math.round((new Date(ey, em - 1, ed) - new Date(sy, sm - 1, sd)) / (1000 * 60 * 60 * 24));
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

export function isDateOpen(isoDate, rules, mode = 'internal') {
  if (!isoDate) return false;
  const ms = getModeRuleSet(rules, mode);
  if (ms.blockedDates.includes(isoDate)) return false;
  const dow = getDayOfWeekFromISO(isoDate);
  return Boolean(ms.schedule[dow]?.open);
}

export function getDayHoursConfig(isoDate, rules, mode = 'internal') {
  const ms = getModeRuleSet(rules, mode);
  const dow = getDayOfWeekFromISO(isoDate);
  return ms.schedule[dow] || { open: false, from: '17:00', to: '21:00' };
}

export function getTimeSlotsForDate(isoDate, rules, mode = 'internal', minTime = null) {
  if (!isoDate || !isDateOpen(isoDate, rules, mode)) return [];
  const ms = getModeRuleSet(rules, mode);
  const cfg = getDayHoursConfig(isoDate, rules, mode);
  const startMins = timeToMinutes(cfg.from);
  const endMins = timeToMinutes(cfg.to);
  const step = ms.timeStepMinutes === 60 ? 60 : 30;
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

export function findNextOpenDate(startISO, rules, mode = 'internal', maxSearchDays = 120) {
  let cursor = startISO || getTodayISO();
  for (let i = 0; i <= maxSearchDays; i++) {
    if (isDateOpen(cursor, rules, mode)) return cursor;
    cursor = addDaysISO(cursor, 1);
  }
  return '';
}

export function formatScheduleSummary(rules, mode = 'internal') {
  const ms = getModeRuleSet(rules, mode);
  const openDays = WEEKDAYS_ORDER.filter((w) => ms.schedule[w.day]?.open);
  if (!openDays.length) return 'لم يتم تحديد أيام عمل مفتوحة حالياً.';

  const groups = new Map();
  for (const w of openDays) {
    const cfg = ms.schedule[w.day];
    const key = `${cfg.from}-${cfg.to}`;
    if (!groups.has(key)) groups.set(key, { from: cfg.from, to: cfg.to, names: [] });
    groups.get(key).names.push(w.name);
  }

  const parts = [];
  for (const g of groups.values()) {
    parts.push(`${g.names.join(' و')}: من ${formatArabicTime(g.from)} حتى ${formatArabicTime(g.to)}`);
  }
  const baseText = parts.join(' • ');
  return ms.workingHoursNote ? `${baseText} (${ms.workingHoursNote})` : baseText;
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
  const base = mode === 'external' ? Number(item.externalPrice || 0) : Number(item.price || 0);
  if (base <= 0) return 0;
  if (mode === 'internal' && pricingMode === 'per_day') return base * Math.max(1, days);
  return base;
}

export function calcCartTotal(cartItems, mode, pricingMode = 'per_booking', days = 1) {
  return cartItems.reduce((sum, ci) => sum + getUnitPrice(ci, mode, pricingMode, days) * Number(ci.qty || 0), 0);
}

export function generateBookingCode() {
  return `ON-${Math.floor(1000 + Math.random() * 9000)}`;
}

export function buildWhatsAppUrl(rawPhone, message = '') {
  const clean = normalizeDigits(String(rawPhone || '')).replace(/[^0-9]/g, '');
  if (!clean) return '';
  let intl = clean;
  if (clean.startsWith('01') && clean.length === 11) intl = '2' + clean;
  else if (clean.startsWith('00')) intl = clean.slice(2);
  return `https://wa.me/${intl}?text=${encodeURIComponent(message)}`;
}
