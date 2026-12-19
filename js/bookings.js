import {
  collection,
  doc,
  getDoc,
  setDoc,
  onSnapshot,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import {
  APP_STATE,
  hasPerm,
  escapeHtml,
  normalizeArabic,
  normalizeDigits,
  hashPhoneForTracking,
  getImagesList,
  getIdImagesList,
  openGalleryLightbox,
  requireOnline,
  showToast
} from "./state.js";
import {
  DEFAULT_BOOKING_RULES,
  WEEKDAYS_ORDER,
  BOOKING_STATUS_META,
  ACTIVE_BOOKING_STATUSES,
  mergeBookingRules,
  getTodayISO,
  addDaysISO,
  diffDaysInclusive,
  formatArabicDate,
  formatArabicTime,
  timeToMinutes,
  formatScheduleSummary,
  datesOverlap,
  isOverdueBooking,
  calcAvailableQty,
  getUnitPrice,
  generateBookingCode,
  buildWhatsAppUrl
} from "./booking-utils.js";

let unsubBookings = null;
let unsubItems = null;
let unsubRules = null;

const BK_STATE = {
  bookings: [],
  items: [],
  rules: mergeBookingRules(DEFAULT_BOOKING_RULES),
  activeTab: 'list', // list | weekly | reports
  statusFilter: 'all',
  typeFilter: 'all',
  searchQuery: '',
  weekStartISO: getWeekStartSaturday(getTodayISO()),
  reportFrom: addDaysISO(getTodayISO(), -30),
  reportTo: addDaysISO(getTodayISO(), 30)
};

function getWeekStartSaturday(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const dayOfWeek = dt.getDay();
  const diffToSat = (dayOfWeek + 1) % 7;
  dt.setDate(dt.getDate() - diffToSat);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function cleanupBookingsListeners() {
  if (unsubBookings) { unsubBookings(); unsubBookings = null; }
  if (unsubItems) { unsubItems(); unsubItems = null; }
  if (unsubRules) { unsubRules(); unsubRules = null; }
}

export function renderBookingsView(container) {
  const canAny =
    hasPerm('bookings', 'view') ||
    hasPerm('bookings', 'approve') ||
    hasPerm('bookings', 'editCancel') ||
    hasPerm('bookings', 'handover');

  if (!canAny) {
    container.innerHTML = `<div class="bg-amber-50 text-amber-800 p-6 rounded-2xl font-bold text-center">لا تملك صلاحية عرض قسم الحجوزات.</div>`;
    return;
  }

  const origin = window.location.origin;
  const internalUrl = `${origin}/book/internal`;
  const externalUrl = `${origin}/book/external`;

  const canManageRules = hasPerm('bookings', 'manageRules');
  const canManageServices = hasPerm('bookings', 'manageServices') || canManageRules;
  const canManagePolicies = hasPerm('bookings', 'manageBookingPolicies') || canManageRules;
  const canCreateManual = hasPerm('bookings', 'approve') || hasPerm('bookings', 'editCancel');

  container.innerHTML = `
    <div class="space-y-5">
      <div class="bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-[#C5D7F5]/70 space-y-4">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 class="text-xl font-black text-[#0B2A5B] flex items-center gap-2">
              <i data-lucide="calendar-check-2" class="w-6 h-6 text-teal-600"></i>
              إدارة الحجوزات والاستلام والتسليم
            </h2>
            <p class="text-xs text-slate-500 mt-0.5">متابعة طلبات كنيستنا والكنائس الخارجية لحظياً وضبط أيام وساعات عمل المركز.</p>
          </div>
          <div class="flex flex-wrap gap-2">
            ${canCreateManual ? `
              <button id="bk-btn-manual" class="px-4 py-2.5 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-extrabold shadow flex items-center gap-1.5">
                <i data-lucide="plus" class="w-4 h-4"></i>
                إضافة حجز يدوي
              </button>
            ` : ''}
            ${canManageServices ? `
              <button id="bk-btn-services" class="px-3.5 py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 text-xs font-extrabold flex items-center gap-1.5">
                <i data-lucide="users" class="w-4 h-4"></i>
                الاجتماعات والأسر
              </button>
            ` : ''}
            ${canManagePolicies ? `
              <button id="bk-btn-policies" class="px-3.5 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-extrabold flex items-center gap-1.5">
                <i data-lucide="shield-check" class="w-4 h-4"></i>
                سياسات الحجز
              </button>
            ` : ''}
            ${canManageRules ? `
              <button id="bk-btn-rules" class="px-3.5 py-2.5 rounded-xl bg-[#EBF3FF] hover:bg-[#C5D7F5] text-[#0B2A5B] text-xs font-extrabold flex items-center gap-1.5">
                <i data-lucide="sliders-horizontal" class="w-4 h-4"></i>
                المواعيد والشروط
              </button>
            ` : ''}
            <button id="bk-btn-export" class="px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-1.5">
              <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
              تصدير إكسيل
            </button>
          </div>
        </div>

        <!-- لينكات الحجز السريعة -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div class="bg-[#EBF3FF]/70 border border-[#C5D7F5] rounded-2xl p-3 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <p class="text-xs font-black text-[#0B2A5B]">لينك حجز خدام كنيستنا (داخلي)</p>
              <p class="text-[11px] text-slate-500 truncate dir-ltr text-right">${internalUrl}</p>
            </div>
            <div class="flex gap-1.5 shrink-0">
              <button data-copy-url="${internalUrl}" class="px-3 py-1.5 rounded-xl bg-[#0B2A5B] text-white text-[11px] font-extrabold hover:bg-[#133B7C]">نسخ</button>
              <a href="${internalUrl}" target="_blank" class="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-[#0B2A5B] text-[11px] font-bold hover:bg-slate-50">فتح</a>
            </div>
          </div>

          <div class="bg-teal-50/80 border border-teal-200 rounded-2xl p-3 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <p class="text-xs font-black text-teal-900">لينك حجز الكنائس التانية (خارجي + بطاقة)</p>
              <p class="text-[11px] text-teal-700/80 truncate dir-ltr text-right">${externalUrl}</p>
            </div>
            <div class="flex gap-1.5 shrink-0">
              <button data-copy-url="${externalUrl}" class="px-3 py-1.5 rounded-xl bg-teal-700 text-white text-[11px] font-extrabold hover:bg-teal-800">نسخ</button>
              <a href="${externalUrl}" target="_blank" class="px-2.5 py-1.5 rounded-xl bg-white border border-teal-200 text-teal-900 text-[11px] font-bold hover:bg-teal-50">فتح</a>
            </div>
          </div>
        </div>

        <div id="bk-kpis" class="grid grid-cols-2 sm:grid-cols-4 gap-2.5"></div>
      </div>

      <div class="grid grid-cols-3 bg-white p-1.5 rounded-2xl shadow-xs border border-slate-200">
        <button data-bk-tab="list" class="py-2.5 rounded-xl text-xs sm:text-sm font-black transition">الطلبات والحجوزات</button>
        <button data-bk-tab="weekly" class="py-2.5 rounded-xl text-xs sm:text-sm font-black transition">الجدول الأسبوعي</button>
        <button data-bk-tab="reports" class="py-2.5 rounded-xl text-xs sm:text-sm font-black transition">التقارير والماليات</button>
      </div>

      <div id="bk-tab-body"></div>
    </div>
  `;

  container.querySelectorAll('[data-copy-url]').forEach((btn) => {
    btn.onclick = () => {
      navigator.clipboard?.writeText(btn.dataset.copyUrl);
      showToast('تم نسخ اللينك بنجاح! يمكنك إرساله الآن على واتساب.', 'success');
    };
  });

  container.querySelectorAll('[data-bk-tab]').forEach((btn) => {
    btn.onclick = () => {
      BK_STATE.activeTab = btn.dataset.bkTab;
      renderActiveTab(container);
    };
  });

  container.querySelector('#bk-btn-services')?.addEventListener('click', () => openServicesManagerModal());
  container.querySelector('#bk-btn-policies')?.addEventListener('click', () => openBookingPoliciesModal());
  container.querySelector('#bk-btn-rules')?.addEventListener('click', () => openBookingRulesModal());
  container.querySelector('#bk-btn-manual')?.addEventListener('click', () => openManualBookingModal());
  container.querySelector('#bk-btn-export')?.addEventListener('click', () => exportBookingsExcel(BK_STATE.bookings));

  cleanupBookingsListeners();

  unsubRules = onSnapshot(doc(db, 'system', 'bookingRules'), (snap) => {
    BK_STATE.rules = mergeBookingRules(snap.exists() ? snap.data() : {});
  }, () => {});

  unsubItems = onSnapshot(collection(db, 'inventory'), (snap) => {
    BK_STATE.items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
  }, () => {});

  unsubBookings = onSnapshot(collection(db, 'bookings'), (snap) => {
    BK_STATE.bookings = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    renderKpis(container);
    renderActiveTab(container);
  }, () => { if (!APP_STATE.user) return; showToast('تعذر تحميل الحجوزات — تأكد من نشر قواعد Firestore.', 'error') });

  renderKpis(container);
  renderActiveTab(container);
  if (window.lucide) window.lucide.createIcons();
}

function renderKpis(container) {
  const el = container.querySelector('#bk-kpis');
  if (!el) return;

  const pending = BK_STATE.bookings.filter((b) => b.status === 'pending').length;
  const approved = BK_STATE.bookings.filter((b) => b.status === 'approved').length;
  const out = BK_STATE.bookings.filter((b) => b.status === 'handed_over').length;
  const overdue = BK_STATE.bookings.filter((b) => isOverdueBooking(b)).length;

  el.innerHTML = `
    <button data-kpi-filter="pending" class="text-right bg-amber-50 hover:bg-amber-100/80 border border-amber-200 rounded-2xl p-3 transition">
      <p class="text-[11px] font-bold text-amber-800">طلبات قيد المراجعة</p>
      <p class="text-xl font-black text-amber-900">${pending}</p>
    </button>
    <button data-kpi-filter="approved" class="text-right bg-blue-50 hover:bg-blue-100/80 border border-blue-200 rounded-2xl p-3 transition">
      <p class="text-[11px] font-bold text-blue-800">مقبول (بانتظار الاستلام)</p>
      <p class="text-xl font-black text-[#0B2A5B]">${approved}</p>
    </button>
    <button data-kpi-filter="handed_over" class="text-right bg-indigo-50 hover:bg-indigo-100/80 border border-indigo-200 rounded-2xl p-3 transition">
      <p class="text-[11px] font-bold text-indigo-800">قيد الاستعارة الآن</p>
      <p class="text-xl font-black text-indigo-900">${out}</p>
    </button>
    <button data-kpi-filter="overdue" class="text-right ${overdue > 0 ? 'bg-red-50 border-red-300 animate-pulse' : 'bg-slate-50 border-slate-200'} border rounded-2xl p-3 transition">
      <p class="text-[11px] font-bold ${overdue > 0 ? 'text-red-700' : 'text-slate-500'}">متأخر عن الإرجاع</p>
      <p class="text-xl font-black ${overdue > 0 ? 'text-red-700' : 'text-slate-700'}">${overdue}</p>
    </button>
  `;

  el.querySelectorAll('[data-kpi-filter]').forEach((btn) => {
    btn.onclick = () => {
      BK_STATE.activeTab = 'list';
      BK_STATE.statusFilter = btn.dataset.kpiFilter;
      renderActiveTab(container);
    };
  });
}

function renderActiveTab(container) {
  container.querySelectorAll('[data-bk-tab]').forEach((btn) => {
    const active = btn.dataset.bkTab === BK_STATE.activeTab;
    btn.className = `py-2.5 rounded-xl text-xs sm:text-sm font-black transition ${active ? 'bg-[#0B2A5B] text-white shadow' : 'text-slate-600 hover:text-[#0B2A5B]'}`;
  });

  const body = container.querySelector('#bk-tab-body');
  if (!body) return;

  if (BK_STATE.activeTab === 'list') renderListTab(body);
  else if (BK_STATE.activeTab === 'weekly') renderWeeklyTab(body);
  else renderReportsTab(body);

  if (window.lucide) window.lucide.createIcons();
}

function renderListTab(body) {
  body.innerHTML = `
    <div class="space-y-4">
      <div class="flex flex-col sm:flex-row gap-2.5">
        <div class="relative flex-1">
          <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2"></i>
          <input id="bk-search" type="search" value="${escapeHtml(BK_STATE.searchQuery)}"
            placeholder="ابحث بكود الحجز، اسم الخادم، الموبايل، الكنيسة، أو اسم العنصر..."
            class="w-full pr-10 pl-4 py-2.5 rounded-2xl bg-white border border-slate-200 text-xs sm:text-sm font-semibold outline-none focus:border-[#2563EB]" />
        </div>
        <select id="bk-status-filter" class="px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 text-xs font-bold text-[#0B2A5B]">
          <option value="all">كل الحالات</option>
          <option value="pending">قيد المراجعة</option>
          <option value="approved">مقبول (بانتظار الاستلام)</option>
          <option value="handed_over">تم التسليم للخادم</option>
          <option value="overdue">متأخر عن الإرجاع</option>
          <option value="returned">تم الإرجاع للمركز</option>
          <option value="rejected">مرفوض</option>
          <option value="cancelled">ملغي</option>
        </select>
        <select id="bk-type-filter" class="px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 text-xs font-bold text-[#0B2A5B]">
          <option value="all">الكل (داخلي + خارجي)</option>
          <option value="internal">كنيستنا فقط</option>
          <option value="external">الكنائس الخارجية فقط</option>
        </select>
      </div>

      <div id="bk-cards-list" class="space-y-3"></div>
    </div>
  `;

  const sInp = body.querySelector('#bk-search');
  const stSel = body.querySelector('#bk-status-filter');
  const tySel = body.querySelector('#bk-type-filter');
  stSel.value = BK_STATE.statusFilter;
  tySel.value = BK_STATE.typeFilter;

  const refresh = () => renderBookingCards(body.querySelector('#bk-cards-list'));
  sInp.oninput = () => { BK_STATE.searchQuery = sInp.value; refresh(); };
  stSel.onchange = () => { BK_STATE.statusFilter = stSel.value; refresh(); };
  tySel.onchange = () => { BK_STATE.typeFilter = tySel.value; refresh(); };

  refresh();
}

function renderBookingCards(listEl) {
  if (!listEl) return;
  const qNorm = normalizeArabic(BK_STATE.searchQuery);

  const filtered = BK_STATE.bookings.filter((b) => {
    if (BK_STATE.typeFilter !== 'all' && b.type !== BK_STATE.typeFilter) return false;
    if (BK_STATE.statusFilter === 'overdue') {
      if (!isOverdueBooking(b)) return false;
    } else if (BK_STATE.statusFilter !== 'all' && b.status !== BK_STATE.statusFilter) {
      return false;
    }
    if (qNorm) {
      const itemsTxt = (b.items || []).map((x) => `${x.name} ${x.code}`).join(' ');
      const customTxt = (b.customItems || []).map((x) => `${x.name} ${x.description}`).join(' ');
      const hay = normalizeArabic(`${b.code} ${b.requesterName} ${b.requesterPhone} ${b.leaderName || ''} ${b.leaderPhone || ''} ${b.churchName} ${b.serviceName} ${itemsTxt} ${customTxt}`);
      if (!qNorm.split(' ').every((w) => hay.includes(w))) return false;
    }
    return true;
  });

  if (!filtered.length) {
    listEl.innerHTML = `
      <div class="bg-white rounded-3xl p-10 text-center border border-slate-200">
        <p class="font-black text-[#0B2A5B]">لا توجد حجوزات مطابقة حالياً</p>
        <p class="text-xs text-slate-500 mt-1">شارك لينك الحجز مع الخدام أو أضف حجزاً يدوياً للبدء.</p>
      </div>
    `;
    return;
  }

  const canApprove = hasPerm('bookings', 'approve');
  const canHandover = hasPerm('bookings', 'handover');
  const canEdit = hasPerm('bookings', 'editCancel');

  listEl.innerHTML = filtered.map((b) => {
    const meta = BOOKING_STATUS_META[b.status] || BOOKING_STATUS_META.pending;
    const overdue = isOverdueBooking(b);
    const totalPieces = (b.items || []).reduce((s, x) => s + Number(x.qty || 0), 0);

    return `
      <div class="bg-white rounded-3xl p-4 sm:p-5 border ${overdue ? 'border-red-300 bg-red-50/20' : 'border-slate-200/90'} shadow-xs space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="px-2.5 py-1 rounded-xl bg-[#0B2A5B] text-white text-xs font-black">${escapeHtml(b.code || '—')}</span>
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${b.type === 'external' ? 'bg-teal-100 text-teal-800' : 'bg-[#EBF3FF] text-[#0B2A5B]'}">
              ${b.type === 'external' ? 'كنيسة خارجية' : 'كنيستنا'}
            </span>
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${meta.badgeClass}">${meta.label}</span>
            ${b.hasCustomItems || (b.customItems && b.customItems.length) ? '<span class="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-indigo-100 text-indigo-800 border border-indigo-200">🛠️ يحتوي على وسيلة للتجهيز</span>' : ''}
            ${overdue ? '<span class="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-red-600 text-white">متأخر عن الإرجاع!</span>' : ''}
          </div>
          <div class="text-xs font-extrabold text-[#0B2A5B] flex items-center gap-1.5 flex-wrap">
            <i data-lucide="calendar-clock" class="w-4 h-4 text-[#2563EB]"></i>
            <span>${formatArabicDate(b.pickupDate)} ${b.pickupTime ? `(${formatArabicTime(b.pickupTime)})` : ''}</span>
            <span class="text-slate-400">←</span>
            <span>${formatArabicDate(b.returnDate)} ${b.returnTime ? `(${formatArabicTime(b.returnTime)})` : ''}</span>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div class="space-y-1">
            <p class="font-black text-sm text-[#0B2A5B]">${escapeHtml(b.requesterName)}</p>
            <p class="text-slate-600 font-bold">موبايل الخادم: ${escapeHtml(b.requesterPhone)} ${b.type === 'external' ? `• ${escapeHtml(b.churchName)}` : `• ${escapeHtml(b.serviceName || '')}`}</p>
            ${b.leaderName || b.leaderPhone ? `<p class="text-indigo-700 font-bold">أمين الأسرة/أبونا: ${escapeHtml(b.leaderName || '—')} ${b.leaderPhone ? `(${escapeHtml(b.leaderPhone)})` : ''}</p>` : ''}
            ${b.notes ? `<p class="text-slate-500">ملاحظة: ${escapeHtml(b.notes)}</p>` : ''}
          </div>

          <div class="bg-slate-50 rounded-2xl p-3 border border-slate-200/70 space-y-1">
            <div class="flex items-center justify-between font-extrabold text-[#0B2A5B]">
              <span>الأصناف (${(b.items || []).length} / ${totalPieces} قطعة)</span>
              <span>${Number(b.paidAmount || 0) > 0 ? `مدفوع: ${b.paidAmount} ج` : (Number(b.estimatedTotal || 0) > 0 ? `تقديري: ${b.estimatedTotal} ج` : (b.type === 'external' ? 'حسب البركة' : '—'))}</span>
            </div>
            <p class="text-slate-600 line-clamp-2">
              ${(b.items || []).map((x) => `${escapeHtml(x.name)} (×${x.qty})`).join(' • ')}
              ${(b.customItems || []).length ? `${(b.items || []).length ? ' • ' : ''}<strong class="text-indigo-700">تجهيز جديد: ${(b.customItems || []).map((x) => `${escapeHtml(x.name)} (×${x.qty})`).join('، ')}</strong>` : ''}
            </p>
          </div>
        </div>

        <div class="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <button data-bk-det="${b.id}" class="text-xs font-black text-[#2563EB] hover:underline flex items-center gap-1">
            <i data-lucide="eye" class="w-3.5 h-3.5"></i>
            التفاصيل الكاملة ${b.hasIdImage && hasPerm('bookings', 'viewIds') ? 'والبطاقة' : ''}
          </button>

          <div class="flex flex-wrap items-center gap-1.5">
            ${canApprove && b.status === 'pending' ? `
              <button data-bk-approve="${b.id}" class="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold">قبول الحجز</button>
              <button data-bk-reject="${b.id}" class="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold">رفض</button>
            ` : ''}

            ${canHandover && b.status === 'approved' ? `
              <button data-bk-pickup="${b.id}" class="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold">تنفيذ التسليم للخادم</button>
            ` : ''}

            ${canHandover && b.status === 'handed_over' ? `
              <button data-bk-return="${b.id}" class="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold">استلام الإرجاع للمركز</button>
            ` : ''}

            ${canEdit && ACTIVE_BOOKING_STATUSES.has(b.status) ? `
              <button data-bk-edit="${b.id}" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">تعديل</button>
              <button data-bk-cancel="${b.id}" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-red-100 text-red-600 text-xs font-bold">إلغاء</button>
            ` : ''}

            ${buildQuickWhatsAppButton(b)}
          </div>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('[data-bk-det]').forEach((el) => { el.onclick = () => openBookingDetailsModal(BK_STATE.bookings.find((x) => x.id === el.dataset.bkDet)); });
  listEl.querySelectorAll('[data-bk-approve]').forEach((el) => { el.onclick = () => handleApproveBooking(BK_STATE.bookings.find((x) => x.id === el.dataset.bkApprove)); });
  listEl.querySelectorAll('[data-bk-reject]').forEach((el) => { el.onclick = () => handleStatusReasonAction(BK_STATE.bookings.find((x) => x.id === el.dataset.bkReject), 'rejected'); });
  listEl.querySelectorAll('[data-bk-cancel]').forEach((el) => { el.onclick = () => handleStatusReasonAction(BK_STATE.bookings.find((x) => x.id === el.dataset.bkCancel), 'cancelled'); });
  listEl.querySelectorAll('[data-bk-pickup]').forEach((el) => { el.onclick = () => openPickupHandoverModal(BK_STATE.bookings.find((x) => x.id === el.dataset.bkPickup)); });
  listEl.querySelectorAll('[data-bk-return]').forEach((el) => { el.onclick = () => openReturnHandoverModal(BK_STATE.bookings.find((x) => x.id === el.dataset.bkReturn)); });
  listEl.querySelectorAll('[data-bk-edit]').forEach((el) => { el.onclick = () => openEditBookingModal(BK_STATE.bookings.find((x) => x.id === el.dataset.bkEdit)); });

  if (window.lucide) window.lucide.createIcons();
}

function buildQuickWhatsAppButton(b) {
  let msg = '';
  const pTime = b.pickupTime ? ` الساعة ${formatArabicTime(b.pickupTime)}` : '';
  const rTime = b.returnTime ? ` الساعة ${formatArabicTime(b.returnTime)}` : '';
  if (isOverdueBooking(b)) {
    msg = `سلام ونعمة أ/ ${b.requesterName}، تذكير لطيف من مركز أم النور بخصوص حجز كود (${b.code})، كان موعد الإرجاع يوم ${b.returnDate}${rTime}. برجاء التنسيق لتسليم الأدوات في أقرب وقت.`;
  } else if (b.status === 'approved') {
    msg = `سلام ونعمة أ/ ${b.requesterName}، تم قبول وتأكيد حجزك في مركز أم النور بكود (${b.code}).\nموعد الاستلام: ${b.pickupDate}${pTime}\nموعد الإرجاع: ${b.returnDate}${rTime}\nمواعيد المركز: ${formatScheduleSummary(BK_STATE.rules, b.type || "internal")}`;
  } else if (b.status === 'rejected') {
    msg = `سلام ونعمة أ/ ${b.requesterName}، نعتذر عن عدم إمكانية تنفيذ طلب الحجز كود (${b.code}) في الوقت الحالي.${b.adminNote ? ' السبب: ' + b.adminNote : ''}`;
  } else {
    msg = `سلام ونعمة أ/ ${b.requesterName}، بخصوص طلب الحجز رقم (${b.code}) في مركز أم النور.`;
  }
  const url = buildWhatsAppUrl(b.requesterPhone, msg);
  if (!url) return '';
  return `<a href="${url}" target="_blank" rel="noopener" class="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-extrabold flex items-center gap-1" title="إرسال رسالة واتساب جاهزة"><i data-lucide="message-circle" class="w-3.5 h-3.5"></i>واتساب</a>`;
}

async function handleApproveBooking(b) {
  if (!b || !requireOnline()) return;

  const confirmedSlots = BK_STATE.bookings.filter((x) => x.id !== b.id && (x.status === 'approved' || x.status === 'handed_over'));
  const warnings = [];
  for (const reqItem of (b.items || [])) {
    const inv = BK_STATE.items.find((it) => it.id === reqItem.itemId);
    if (!inv) continue;
    const avail = calcAvailableQty(inv, b.pickupDate, b.returnDate, confirmedSlots, b.id);
    if (reqItem.qty > avail) {
      warnings.push(`• ${reqItem.name}: مطلوب ${reqItem.qty} والمتاح حالياً ${avail}`);
    }
  }
  if (warnings.length) {
    const proceed = confirm(`تنبيه تعارض كميات مع حجوزات مؤكدة أخرى:\n${warnings.join('\n')}\n\nهل تريد قبول الحجز رغم ذلك؟`);
    if (!proceed) return;
  }

  const note = prompt('ملاحظة اختيارية للخادم عند القبول (اتركها فارغة لو لا توجد):', b.adminNote || '');
  if (note === null) return;

  try {
    const batch = writeBatch(db);
    const customItems = Array.isArray(b.customItems) ? b.customItems : [];
    const shouldCreateProd = customItems.length > 0 && !b.productionCreated;
    const customProgress = [];

    if (shouldCreateProd) {
      for (let i = 0; i < customItems.length; i++) {
        const ci = customItems[i];
        const prodRef = doc(collection(db, 'productionOrders'));
        batch.set(prodRef, {
          name: ci.name,
          qty: ci.qty || 1,
          description: ci.description || '',
          image: getImagesList(ci)[0] || '',
          images: getImagesList(ci),
          bookingId: b.id,
          bookingCode: b.code || '',
          bookingType: b.type || 'internal',
          customIndex: ci.customIndex ?? i,
          pickupDate: b.pickupDate || '',
          returnDate: b.returnDate || '',
          requesterName: b.requesterName || '',
          requesterPhone: b.requesterPhone || '',
          leaderName: b.leaderName || '',
          leaderPhone: b.leaderPhone || '',
          serviceName: b.serviceName || '',
          churchName: b.churchName || 'كنيستنا',
          source: 'booking_approved',
          stages: ['buying_materials'],
          finalStatus: 'active',
          modificationNote: '',
          materialsCost: 0,
          familyPrice: 0,
          paidAmount: 0,
          history: [{
            action: 'created',
            detail: `تمت الموافقة على الحجز ${b.code} وتحويل الوسيلة لقسم تجهيز وسائل جديدة`,
            by: APP_STATE.profile?.name || '',
            at: new Date().toISOString()
          }],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        customProgress.push({
          orderId: prodRef.id,
          customIndex: ci.customIndex ?? i,
          name: ci.name,
          qty: ci.qty || 1,
          stages: ['buying_materials'],
          finalStatus: 'active',
          modificationNote: ''
        });
      }
    }

    batch.update(doc(db, 'bookings', b.id), {
      status: 'approved',
      adminNote: note.trim(),
      productionCreated: shouldCreateProd ? true : Boolean(b.productionCreated),
      approvedBy: APP_STATE.profile?.name || '',
      approvedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    const slotPatch = {
      status: 'approved',
      adminNote: note.trim(),
      updatedAt: serverTimestamp()
    };
    if (shouldCreateProd) slotPatch.customItemsProgress = customProgress;
    batch.set(doc(db, 'bookingSlots', b.id), slotPatch, { merge: true });

    await batch.commit();
    showToast(
      shouldCreateProd
        ? `تم قبول الحجز ${b.code} وتحويل ${customItems.length} وسيلة جديدة تلقائياً لقسم "تجهيز وسائل جديدة"!`
        : `تم قبول الحجز ${b.code} بنجاح.`,
      'success'
    );
  } catch (err) {
    console.error(err);
    showToast('فشل تحديث حالة الحجز.', 'error');
  }
}

async function handleStatusReasonAction(b, newStatus) {
  if (!b || !requireOnline()) return;
  const label = newStatus === 'rejected' ? 'رفض' : 'إلغاء';
  const reason = prompt(`اكتب سبب ${label} الحجز ${b.code} (اختياري):`, b.adminNote || '');
  if (reason === null) return;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'bookings', b.id), {
      status: newStatus,
      adminNote: reason.trim(),
      updatedAt: serverTimestamp()
    });
    batch.set(doc(db, 'bookingSlots', b.id), {
      status: newStatus,
      adminNote: reason.trim(),
      updatedAt: serverTimestamp()
    }, { merge: true });
    await batch.commit();
    showToast(`تم ${label} الحجز ${b.code} وتحرير الكميات المحجوزة.`, 'warning');
  } catch {
    showToast('فشل تحديث الحجز.', 'error');
  }
}

function openPickupHandoverModal(b) {
  if (!b) return;
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-indigo-700 text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">تنفيذ تسليم الأدوات للخادم</h3>
          <p class="text-[11px] text-indigo-100">${escapeHtml(b.code)} — ${escapeHtml(b.requesterName)}</p>
        </div>
        <button class="pk-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <form id="pk-form" class="p-5 space-y-4">
        <div class="bg-slate-50 rounded-2xl p-3.5 border border-slate-200 space-y-2">
          <p class="text-xs font-black text-[#0B2A5B]">تأكد من تسليم جميع الأصناف التالية:</p>
          ${(b.items || []).map((x) => `
            <label class="flex items-center justify-between text-xs font-bold text-slate-700 cursor-pointer">
              <span class="flex items-center gap-2"><input type="checkbox" checked class="w-4 h-4" /> ${escapeHtml(x.name)}</span>
              <span class="text-[#2563EB] font-black">× ${x.qty}</span>
            </label>
          `).join('')}
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">المبلغ المدفوع عند الاستلام (جنيه)</label>
            <input id="pk-paid" type="number" min="0" step="any" value="${b.paidAmount || b.estimatedTotal || 0}"
```[cite: 71]
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-black text-[#0B2A5B]" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">تأمين / ملاحظة استلام</label>
            <input id="pk-note" type="text" placeholder="مثال: تم تسليم البطاقة / سليم"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold" />
          </div>
        </div>

        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="pk-close px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">إلغاء</button>
          <button type="submit" class="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black">تأكيد التسليم</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.pk-close').forEach((x) => (x.onclick = () => modal.remove()));

  modal.querySelector('#pk-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    const paid = Math.max(0, Number(modal.querySelector('#pk-paid').value || 0));
    const handoverNote = modal.querySelector('#pk-note').value.trim();

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'bookings', b.id), {
        status: 'handed_over',
        paidAmount: paid,
        handoverNote,
        handedOverBy: APP_STATE.profile?.name || '',
        handedOverAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(db, 'bookingSlots', b.id), {
        status: 'handed_over',
        updatedAt: serverTimestamp()
      }, { merge: true });
      await batch.commit();
      showToast(`تم تسجيل تسليم الحجز ${b.code} للخادم.`, 'success');
      modal.remove();
    } catch {
      showToast('تعذر حفظ التسليم.', 'error');
    }
  };
}

function openReturnHandoverModal(b) {
  if (!b) return;
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-emerald-700 text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">استلام الإرجاع وفحص الأدوات</h3>
          <p class="text-[11px] text-emerald-100">${escapeHtml(b.code)} — ${escapeHtml(b.requesterName)}</p>
        </div>
        <button class="rt-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <form id="rt-form" class="p-5 overflow-y-auto space-y-4 flex-1">
        <p class="text-xs text-slate-600 bg-emerald-50 border border-emerald-200 rounded-xl p-3">
          افحص كل صنف عند الإرجاع. لو فيه أي قطع تالفة أو محتاجة صيانة اكتب عددها، وهتتحول تلقائياً لـ <strong>"تحت الصيانة"</strong> في المخزون!
        </p>

        <div class="space-y-2.5">
          ${(b.items || []).map((x, i) => `
            <div class="bg-slate-50 rounded-2xl p-3 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p class="text-xs font-black text-[#0B2A5B]">${escapeHtml(x.name)}</p>
                <p class="text-[11px] text-slate-500">الكمية المستعارة: ${x.qty}</p>
              </div>
              <div class="flex items-center gap-2">
                <label class="text-[11px] font-bold text-amber-800">عدد تالف/صيانة:</label>
                <input type="number" min="0" max="${x.qty}" value="0" data-dmg-idx="${i}"
                  class="w-20 px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-black text-center" />
              </div>
            </div>
          `).join('')}
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">إجمالي المبلغ المحصّل النهائي (جنيه)</label>
           <input id="rt-paid" type="number" min="0" step="any" value="${b.paidAmount || b.estimatedTotal || 0}"
```[cite: 71]
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-black text-[#0B2A5B]" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">ملاحظات الإرجاع / التلف</label>
            <input id="rt-note" type="text" placeholder="مثال: تم الاستلام بالكامل سليم"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm" />
          </div>
        </div>
      </form>
      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" class="rt-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
        <button type="submit" form="rt-form" class="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black">تأكيد الإرجاع وإغلاق الحجز</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.rt-close').forEach((x) => (x.onclick = () => modal.remove()));

  modal.querySelector('#rt-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;

    const finalPaid = Math.max(0, Number(modal.querySelector('#rt-paid').value || 0));
    const returnNote = modal.querySelector('#rt-note').value.trim();

    try {
      const batch = writeBatch(db);
      const damagedReport = [];

      modal.querySelectorAll('[data-dmg-idx]').forEach((inp) => {
        const idx = Number(inp.dataset.dmgIdx);
        const item = b.items[idx];
        const dmg = Math.max(0, Math.min(Number(item.qty || 0), Number(inp.value || 0)));
        if (dmg > 0) {
          damagedReport.push({ itemId: item.itemId, name: item.name, qty: dmg });
          const inv = BK_STATE.items.find((x) => x.id === item.itemId);
          if (inv) {
            const newMaint = Math.min(Number(inv.quantity || 0), Number(inv.maintenanceQty || 0) + dmg);
            const noteStr = [inv.maintenanceNote, `تلف من حجز ${b.code}${returnNote ? ': ' + returnNote : ''}`].filter(Boolean).join(' | ');
            batch.update(doc(db, 'inventory', inv.id), {
              maintenanceQty: newMaint,
              maintenanceNote: noteStr,
              updatedAt: serverTimestamp()
            });
            batch.set(doc(collection(db, 'maintenanceLogs')), {
              itemId: inv.id,
              itemCode: inv.code || '',
              itemName: inv.name || item.name || '',
              action: 'entered',
              qty: dmg,
              remainingQuantity: Number(inv.quantity || 0),
              remainingMaintQty: newMaint,
              performedBy: APP_STATE.profile?.name || '',
              recordedBy: APP_STATE.profile?.name || '',
              note: `تلف عند الإرجاع من حجز ${b.code}${returnNote ? ': ' + returnNote : ''}`,
              bookingCode: b.code || '',
              source: 'booking_return',
              createdAt: serverTimestamp()
            });
          }
        }
      });

      batch.update(doc(db, 'bookings', b.id), {
        status: 'returned',
        paidAmount: finalPaid,
        returnNote,
        damagedOnReturn: damagedReport,
        returnedBy: APP_STATE.profile?.name || '',
        returnedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      batch.set(doc(db, 'bookingSlots', b.id), {
        status: 'returned',
        updatedAt: serverTimestamp()
      }, { merge: true });

      await batch.commit();
      showToast(
        damagedReport.length
          ? `تم استلام الإرجاع وتحويل القطع التالفة للصيانة تلقائياً.`
          : `تم استلام الحجز ${b.code} بالكامل وإتاحة الأدوات للحجز.`,
        'success'
      );
      modal.remove();
    } catch {
      showToast('حدث خطأ أثناء تسجيل الإرجاع.', 'error');
    }
  };
}

function openBookingDetailsModal(b) {
  if (!b) return;
  const meta = BOOKING_STATUS_META[b.status] || BOOKING_STATUS_META.pending;
  const canViewId = hasPerm('bookings', 'viewIds');

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">تفاصيل الحجز ${escapeHtml(b.code || '')}</h3>
          <p class="text-[11px] text-[#C5D7F5]">${b.type === 'external' ? 'كنيسة خارجية' : 'كنيستنا'} • ${meta.label}</p>
        </div>
        <button class="bd-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <div class="p-5 overflow-y-auto space-y-4 text-xs sm:text-sm">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
          <div><span class="text-slate-500 block text-[11px]">مقدم الطلب</span><strong class="text-[#0B2A5B]">${escapeHtml(b.requesterName)}</strong></div>
          <div><span class="text-slate-500 block text-[11px]">الموبايل</span><strong class="text-[#0B2A5B]">${escapeHtml(b.requesterPhone)}</strong></div>
          <div><span class="text-slate-500 block text-[11px]">${b.type === 'external' ? 'الكنيسة' : 'الخدمة / الأسرة'}</span><strong class="text-[#0B2A5B]">${escapeHtml(b.type === 'external' ? b.churchName : b.serviceName)}</strong></div>
          <div><span class="text-slate-500 block text-[11px]">موعد الاستلام</span><strong class="text-[#0B2A5B]">${formatArabicDate(b.pickupDate)} ${b.pickupTime ? `— ${formatArabicTime(b.pickupTime)}` : ''}</strong></div>
          <div><span class="text-slate-500 block text-[11px]">موعد الإرجاع</span><strong class="text-[#0B2A5B]">${formatArabicDate(b.returnDate)} ${b.returnTime ? `— ${formatArabicTime(b.returnTime)}` : ''}</strong></div>
          ${b.leaderName || b.leaderPhone ? `
            <div><span class="text-slate-500 block text-[11px]">${b.type === 'external' ? 'أبونا الكاهن / أمين الخدمة' : 'أمين الأسرة / الاجتماع'}</span><strong class="text-indigo-800">${escapeHtml(b.leaderName || '—')}</strong></div>
            <div><span class="text-slate-500 block text-[11px]">موبايل الأمين / أبونا</span><strong class="text-indigo-800">${escapeHtml(b.leaderPhone || '—')}</strong></div>
          ` : (b.priestInfo ? `<div class="sm:col-span-2"><span class="text-slate-500 block text-[11px]">أبونا الكاهن / أمين الخدمة</span><strong>${escapeHtml(b.priestInfo)}</strong></div>` : '')}
          ${b.purpose ? `<div class="sm:col-span-2"><span class="text-slate-500 block text-[11px]">الدرس / المناسبة</span><strong>${escapeHtml(b.purpose)}</strong></div>` : ''}
          ${b.notes ? `<div class="sm:col-span-2"><span class="text-slate-500 block text-[11px]">ملاحظات مقدم الطلب</span><strong>${escapeHtml(b.notes)}</strong></div>` : ''}
        </div>

        ${(b.customItems || []).length ? `
          <div class="border border-indigo-200 rounded-2xl overflow-hidden">
            <div class="bg-indigo-100 px-4 py-2 font-black text-indigo-900 text-xs">🛠️ وسائل جديدة مطلوب تجهيزها (${b.customItems.length})</div>
            <div class="divide-y divide-indigo-100 bg-indigo-50/40">
              ${b.customItems.map((ci, ciIdx) => {
                const ciImgs = getImagesList(ci);
                return `
                  <div class="p-3.5 space-y-2 text-xs">
                    <div class="flex items-center justify-between gap-2">
                      <strong class="text-[#0B2A5B]">${escapeHtml(ci.name)}</strong>
                      <span class="font-black text-indigo-700">× ${ci.qty || 1}</span>
                    </div>
                    <p class="text-slate-600 leading-relaxed">${escapeHtml(ci.description || '')}</p>
                    ${ciImgs.length ? `
                      <div class="flex flex-wrap gap-2 pt-1">
                        ${ciImgs.map((src, ii) => `
                          <img src="${src}" data-bd-ci-img="${ciIdx}:${ii}" class="w-16 h-16 rounded-xl object-cover border border-indigo-200 cursor-pointer hover:opacity-90" title="اضغط للتكبير" />
                        `).join('')}
                      </div>
                    ` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        ` : ''}

        <div class="border border-slate-200 rounded-2xl overflow-hidden">
          <div class="bg-[#EBF3FF] px-4 py-2 font-black text-[#0B2A5B] text-xs">الأصناف المطلوبة من المخزون</div>
          <div class="divide-y divide-slate-100">
            ${(b.items || []).map((x) => `
              <div class="px-4 py-2.5 flex items-center justify-between text-xs">
                <span class="font-bold text-[#0B2A5B]">${escapeHtml(x.name)} <span class="text-slate-400">(${escapeHtml(x.code || '')})</span></span>
                <span class="font-black text-[#2563EB]">× ${x.qty}</span>
              </div>
            `).join('')}
          </div>
          <div class="bg-slate-50 px-4 py-2.5 border-t flex justify-between text-xs font-extrabold">
            <span>التقديري: ${Number(b.estimatedTotal || 0)} جنيه</span>
            <span class="text-emerald-700">المدفوع فعلياً: ${Number(b.paidAmount || 0)} جنيه</span>
          </div>
        </div>

        ${b.adminNote || b.handoverNote || b.returnNote ? `
          <div class="bg-amber-50/70 border border-amber-200 rounded-2xl p-3.5 text-xs space-y-1">
            ${b.adminNote ? `<p><strong>ملاحظة المراجعة:</strong> ${escapeHtml(b.adminNote)}</p>` : ''}
            ${b.handoverNote ? `<p><strong>ملاحظة التسليم:</strong> ${escapeHtml(b.handoverNote)} (${escapeHtml(b.handedOverBy || '')})</p>` : ''}
            ${b.returnNote ? `<p><strong>ملاحظة الإرجاع:</strong> ${escapeHtml(b.returnNote)} (${escapeHtml(b.returnedBy || '')})</p>` : ''}
          </div>
        ` : ''}

        ${b.hasIdImage ? `
          <div class="border border-teal-200 bg-teal-50/50 rounded-2xl p-4 space-y-2.5">
            <div class="flex items-center justify-between">
              <strong class="text-xs text-teal-900 flex items-center gap-1.5"><i data-lucide="shield-check" class="w-4 h-4"></i> البطاقة الشخصية المرفقة</strong>
              ${canViewId
                ? `<button id="bd-load-id" class="px-3 py-1.5 rounded-xl bg-teal-700 text-white text-xs font-extrabold">عرض صورة البطاقة</button>`
                : `<span class="text-[11px] font-bold text-slate-500">مخفية (لا تملك صلاحية الاطلاع على البطاقات)</span>`}
            </div>
            ${b.idAiSummary?.checked ? `
              <p class="text-[11px] font-bold ${b.idAiSummary.isValidId && b.idAiSummary.isClear ? 'text-emerald-700' : 'text-amber-700'}">
                فحص الذكاء الاصطناعي: ${escapeHtml(b.idAiSummary.note || '')} ${b.idAiSummary.extractedName ? `(الاسم بالبطاقة: ${escapeHtml(b.idAiSummary.extractedName)})` : ''}
              </p>
            ` : ''}
            <div id="bd-id-container"></div>
          </div>
        ` : ''}
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  if (window.lucide) window.lucide.createIcons();

  modal.querySelectorAll('[data-bd-ci-img]').forEach((img) => {
    img.onclick = () => {
      const [ciIdx, ii] = img.dataset.bdCiImg.split(':').map(Number);
      const ci = (b.customItems || [])[ciIdx];
      const ciImgs = getImagesList(ci);
      if (ciImgs.length) openGalleryLightbox(ciImgs, ci.name, ii);
    };
  });
  modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('.bd-close')) modal.remove(); });

  const loadIdBtn = modal.querySelector('#bd-load-id');
  if (loadIdBtn) {
    loadIdBtn.onclick = async () => {
      loadIdBtn.disabled = true;
      loadIdBtn.textContent = 'جاري التحميل...';
      try {
        const snap = await getDoc(doc(db, 'bookingIds', b.id));
        const box = modal.querySelector('#bd-id-container');
        const idImgs = snap.exists() ? getIdImagesList(snap.data()) : [];
        if (idImgs.length) {
          box.innerHTML = `
            <p class="text-[11px] font-bold text-teal-800 mt-1">تم إرفاق ${idImgs.length} صورة (اضغط على أي صورة للتكبير والتنقل):</p>
            <div class="grid grid-cols-1 ${idImgs.length > 1 ? 'sm:grid-cols-2' : ''} gap-2 mt-2">
              ${idImgs.map((src, i) => `<img src="${src}" data-bd-id-idx="${i}" alt="صورة البطاقة ${i + 1}" class="w-full rounded-2xl border border-teal-200 shadow-sm cursor-pointer hover:opacity-95" />`).join('')}
            </div>
          `;
          box.querySelectorAll('[data-bd-id-idx]').forEach((img) => {
            img.onclick = () => openGalleryLightbox(idImgs, `بطاقة حجز ${b.code}`, Number(img.dataset.bdIdIdx));
          });
          loadIdBtn.remove();
        } else {
          box.innerHTML = `<p class="text-xs text-red-600 font-bold">لم يتم العثور على صورة البطاقة.</p>`;
        }
      } catch {
        showToast('تعذر تحميل صورة البطاقة — تأكد من صلاحية viewIds.', 'error');
        loadIdBtn.disabled = false;
        loadIdBtn.textContent = 'عرض صورة البطاقة';
      }
    };
  }
}

function openEditBookingModal(b) {
  if (!b) return;
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <h3 class="font-black text-base">تعديل الحجز ${escapeHtml(b.code)}</h3>
        <button class="eb-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <form id="eb-form" class="p-5 space-y-4">
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">تاريخ الاستلام</label>
            <input id="eb-pickup" type="date" required value="${b.pickupDate}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">وقت الاستلام</label>
            <input id="eb-pickup-time" type="time" value="${b.pickupTime || '17:00'}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">تاريخ الإرجاع</label>
            <input id="eb-return" type="date" required value="${b.returnDate}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">وقت الإرجاع</label>
            <input id="eb-return-time" type="time" value="${b.returnTime || '19:00'}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
        </div>
        <div class="space-y-2">
          <p class="text-xs font-black text-[#0B2A5B]">تعديل الكميات (اكتب 0 لإزالة الصنف):</p>
          ${(b.items || []).map((x, i) => `
            <div class="flex items-center justify-between bg-slate-50 px-3 py-2 rounded-xl border border-slate-200">
              <span class="text-xs font-bold text-[#0B2A5B]">${escapeHtml(x.name)}</span>
              <input type="number" min="0" value="${x.qty}" data-eb-qty="${i}" class="w-20 px-2 py-1 rounded-lg border border-slate-300 text-xs font-black text-center" />
            </div>
          `).join('')}
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">ملاحظة الإدارة</label>
          <input id="eb-note" type="text" value="${escapeHtml(b.adminNote || '')}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
        </div>
        <div class="flex justify-end gap-2">
          <button type="button" class="eb-close px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">إلغاء</button>
          <button type="submit" class="px-6 py-2 rounded-xl bg-[#0B2A5B] text-white text-xs font-black">حفظ التعديلات</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.eb-close').forEach((x) => (x.onclick = () => modal.remove()));

  modal.querySelector('#eb-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    const pickupDate = modal.querySelector('#eb-pickup').value;
    const pickupTime = modal.querySelector('#eb-pickup-time').value;
    const returnDate = modal.querySelector('#eb-return').value;
    const returnTime = modal.querySelector('#eb-return-time').value;
    if (returnDate < pickupDate) {
      showToast('تاريخ الإرجاع يجب أن يكون بعد أو نفس تاريخ الاستلام.', 'error');
      return;
    }

    const updatedItems = [];
    modal.querySelectorAll('[data-eb-qty]').forEach((inp) => {
      const qty = Math.max(0, Number(inp.value || 0));
      if (qty > 0) updatedItems.push({ ...b.items[Number(inp.dataset.ebQty)], qty });
    });
    if (!updatedItems.length) {
      showToast('لا يمكن حفظ حجز بدون أصناف — يمكنك إلغاؤه بدلاً من ذلك.', 'error');
      return;
    }

    const days = diffDaysInclusive(pickupDate, returnDate);
    const adminNote = modal.querySelector('#eb-note').value.trim();

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'bookings', b.id), {
        pickupDate, pickupTime, returnDate, returnTime, days, items: updatedItems, adminNote, updatedAt: serverTimestamp()
      });
      batch.set(doc(db, 'bookingSlots', b.id), {
        pickupDate, pickupTime, returnDate, returnTime,
        items: updatedItems.map((x) => ({ itemId: x.itemId, name: x.name, qty: x.qty })),
        adminNote, updatedAt: serverTimestamp()
      }, { merge: true });
      await batch.commit();
      showToast('تم تعديل الحجز بنجاح.', 'success');
      modal.remove();
    } catch {
      showToast('تعذر حفظ التعديلات.', 'error');
    }
  };
}

function openManualBookingModal() {
  if (!BK_STATE.items.length) {
    showToast('أضف عناصر في قسم المحتويات أولاً قبل عمل حجز يدوي.', 'warning');
    return;
  }

  const today = getTodayISO();
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <h3 class="font-black text-base">إضافة حجز يدوي (حضور مباشر / تليفون)</h3>
        <button class="mb-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <form id="mb-form" class="p-5 overflow-y-auto space-y-3.5 flex-1">
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">النوع</label>
            <select id="mb-type" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold">
              <option value="internal">كنيستنا (داخلي)</option>
              <option value="external">كنيسة خارجية</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">الحالة الابتدائية</label>
            <select id="mb-status" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold">
              <option value="approved">مقبول ومؤكد</option>
              <option value="pending">قيد المراجعة</option>
            </select>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">الاسم *</label>
            <input id="mb-name" type="text" required placeholder="اسم الخادم" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">الموبايل *</label>
            <input id="mb-phone" type="tel" required placeholder="01xxxxxxxxx" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">اسم أمين الأسرة / أبونا</label>
            <input id="mb-leader-name" type="text" placeholder="اختياري" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">رقم موبايل الأمين / أبونا</label>
            <input id="mb-leader-phone" type="tel" placeholder="01xxxxxxxxx" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">الخدمة / اسم الكنيسة</label>
            <input id="mb-org" type="text" placeholder="ابتدائي / كنيسة ..." class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">ملاحظة</label>
            <input id="mb-note" type="text" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" />
          </div>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">تاريخ الاستلام</label>
            <input id="mb-pickup" type="date" required value="${today}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">وقت الاستلام</label>
            <input id="mb-pickup-time" type="time" value="17:00" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">تاريخ الإرجاع</label>
            <input id="mb-return" type="date" required value="${addDaysISO(today, 2)}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">وقت الإرجاع</label>
            <input id="mb-return-time" type="time" value="19:00" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
        </div>

        <div class="border border-slate-200 rounded-2xl p-3 space-y-2 max-h-52 overflow-y-auto">
          <p class="text-xs font-black text-[#0B2A5B]">اختر الأصناف والكميات:</p>
          ${BK_STATE.items.map((it) => `
            <div class="flex items-center justify-between gap-2 text-xs py-1 border-b border-slate-100 last:border-0">
              <span class="font-bold text-slate-700 truncate">${escapeHtml(it.name)} <span class="text-slate-400">(${escapeHtml(it.code || '')})</span></span>
              <input type="number" min="0" max="${it.quantity || 0}" value="0" data-mb-item="${it.id}"
                class="w-16 px-2 py-1 rounded-lg border border-slate-300 text-center font-black" />
            </div>
          `).join('')}
        </div>
      </form>
      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" class="mb-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
        <button type="submit" form="mb-form" class="px-6 py-2 rounded-xl bg-[#0B2A5B] text-white text-xs font-black">حفظ الحجز</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.mb-close').forEach((x) => (x.onclick = () => modal.remove()));

  modal.querySelector('#mb-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;

    const type = modal.querySelector('#mb-type').value;
    const status = modal.querySelector('#mb-status').value;
    const pickupDate = modal.querySelector('#mb-pickup').value;
    const pickupTime = modal.querySelector('#mb-pickup-time').value;
    const returnDate = modal.querySelector('#mb-return').value;
    const returnTime = modal.querySelector('#mb-return-time').value;
    if (returnDate < pickupDate) { showToast('تاريخ الإرجاع غير صحيح.', 'error'); return; }

    const days = diffDaysInclusive(pickupDate, returnDate);
    const chosen = [];
    modal.querySelectorAll('[data-mb-item]').forEach((inp) => {
      const qty = Math.max(0, Number(inp.value || 0));
      if (qty > 0) {
        const it = BK_STATE.items.find((x) => x.id === inp.dataset.mbItem);
        if (it) chosen.push({ itemId: it.id, code: it.code || '', name: it.name, qty, unitPrice: getUnitPrice(it, type, APP_STATE.systemConfig.pricingMode, days) });
      }
    });
    if (!chosen.length) { showToast('اختر صنفاً واحداً على الأقل.', 'error'); return; }

    const code = generateBookingCode();
    const org = modal.querySelector('#mb-org').value.trim();
    const reqPhone = normalizeDigits(modal.querySelector('#mb-phone').value);
    const leaderName = modal.querySelector('#mb-leader-name').value.trim();
    const leaderPhone = normalizeDigits(modal.querySelector('#mb-leader-phone').value);
    const estimatedTotal = chosen.reduce((s, x) => s + x.unitPrice * x.qty, 0);

    const phoneHashes = [];
    const h1 = await hashPhoneForTracking(reqPhone);
    if (h1) phoneHashes.push(h1);
    if (leaderPhone) {
      const h2 = await hashPhoneForTracking(leaderPhone);
      if (h2 && !phoneHashes.includes(h2)) phoneHashes.push(h2);
    }

    try {
      const ref = doc(collection(db, 'bookings'));
      const batch = writeBatch(db);
      batch.set(ref, {
        code, type, status, pickupDate, pickupTime, returnDate, returnTime, days,
        requesterName: modal.querySelector('#mb-name').value.trim(),
        requesterPhone: reqPhone,
        leaderName,
        leaderPhone,
        serviceName: type === 'internal' ? org : '',
        churchName: type === 'external' ? (org || 'كنيسة خارجية') : 'كنيستنا',
        notes: modal.querySelector('#mb-note').value.trim(),
        hasIdImage: false,
        items: chosen,
        customItems: [],
        hasCustomItems: false,
        estimatedTotal,
        paidAmount: 0,
        adminNote: 'حجز يدوي من لوحة المركز',
        createdBy: APP_STATE.profile?.name || '',
        createdAtMs: Date.now(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(db, 'bookingSlots', ref.id), {
        bookingId: ref.id, code, type, status, pickupDate, pickupTime, returnDate, returnTime,
        items: chosen.map((x) => ({ itemId: x.itemId, name: x.name, qty: x.qty })),
        customItemsProgress: [],
        phoneHashes,
        adminNote: '',
        createdAtMs: Date.now(),
        updatedAt: serverTimestamp()
      });
      await batch.commit();
      showToast(`تم تسجيل الحجز اليدوي بنجاح (${code}).`, 'success');
      modal.remove();
    } catch {
      showToast('فشل حفظ الحجز اليدوي.', 'error');
    }
  };
}

function renderWeeklyTab(body) {
  const daysArr = Array.from({ length: 7 }, (_, i) => addDaysISO(BK_STATE.weekStartISO, i));
  const weekEndISO = daysArr[6];
  const today = getTodayISO();

  body.innerHTML = `
    <div class="space-y-4">
      <div class="bg-white rounded-3xl p-4 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <button id="wk-prev" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-extrabold">‹ الأسبوع السابق</button>
          <button id="wk-today" class="px-3 py-2 rounded-xl bg-[#EBF3FF] text-[#0B2A5B] text-xs font-extrabold">هذا الأسبوع</button>
          <button id="wk-next" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-extrabold">الأسبوع القادم ›</button>
        </div>
        <p class="text-xs sm:text-sm font-black text-[#0B2A5B]">${formatArabicDate(BK_STATE.weekStartISO)} — ${formatArabicDate(weekEndISO)}</p>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-7 gap-3">
        ${daysArr.map((iso) => {
          const isToday = iso === today;
          const pickups = BK_STATE.bookings.filter((b) => ACTIVE_BOOKING_STATUSES.has(b.status) && b.pickupDate === iso);
          const returns = BK_STATE.bookings.filter((b) => (b.status === 'approved' || b.status === 'handed_over') && b.returnDate === iso);

          return `
            <div class="bg-white rounded-2xl border ${isToday ? 'border-[#2563EB] ring-2 ring-[#C5D7F5]' : 'border-slate-200'} p-3 flex flex-col gap-2 min-h-[170px]">
              <div class="pb-2 border-b border-slate-100 flex items-center justify-between">
                <span class="text-xs font-black ${isToday ? 'text-[#2563EB]' : 'text-[#0B2A5B]'}">${formatArabicDate(iso)}</span>
                ${isToday ? '<span class="text-[10px] font-black bg-[#2563EB] text-white px-2 py-0.5 rounded-full">اليوم</span>' : ''}
              </div>

              <div class="space-y-1.5 flex-1">
                ${pickups.map((b) => `
                  <button data-wk-open="${b.id}" class="w-full text-right p-2 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 transition">
                    <span class="block text-[10px] font-black text-blue-700">⬆ تسليم ${b.pickupTime ? formatArabicTime(b.pickupTime) : ''} (${escapeHtml(b.code)})</span>
                    <span class="block text-[11px] font-bold text-[#0B2A5B] truncate">${escapeHtml(b.requesterName)}</span>
                  </button>
                `).join('')}

                ${returns.map((b) => `
                  <button data-wk-open="${b.id}" class="w-full text-right p-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 transition">
                    <span class="block text-[10px] font-black text-amber-800">⬇ إرجاع ${b.returnTime ? formatArabicTime(b.returnTime) : ''} (${escapeHtml(b.code)})</span>
                    <span class="block text-[11px] font-bold text-[#0B2A5B] truncate">${escapeHtml(b.requesterName)}</span>
                  </button>
                `).join('')}

                ${!pickups.length && !returns.length ? `<p class="text-[11px] text-slate-400 text-center py-6">لا توجد مواعيد</p>` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;

  body.querySelector('#wk-prev').onclick = () => { BK_STATE.weekStartISO = addDaysISO(BK_STATE.weekStartISO, -7); renderWeeklyTab(body); };
  body.querySelector('#wk-today').onclick = () => { BK_STATE.weekStartISO = getWeekStartSaturday(getTodayISO()); renderWeeklyTab(body); };
  body.querySelector('#wk-next').onclick = () => { BK_STATE.weekStartISO = addDaysISO(BK_STATE.weekStartISO, 7); renderWeeklyTab(body); };
  body.querySelectorAll('[data-wk-open]').forEach((btn) => {
    btn.onclick = () => openBookingDetailsModal(BK_STATE.bookings.find((x) => x.id === btn.dataset.wkOpen));
  });
}

function renderReportsTab(body) {
  const inRange = BK_STATE.bookings.filter((b) =>
    datesOverlap(b.pickupDate, b.returnDate, BK_STATE.reportFrom, BK_STATE.reportTo)
  );
  const internalCnt = inRange.filter((b) => b.type === 'internal').length;
  const externalCnt = inRange.filter((b) => b.type === 'external').length;
  const totalCollected = inRange.reduce((s, b) => s + Number(b.paidAmount || 0), 0);
  const totalEstimated = inRange
    .filter((b) => b.status !== 'rejected' && b.status !== 'cancelled')
    .reduce((s, b) => s + Number(b.estimatedTotal || 0), 0);

  const itemFreq = {};
  for (const b of inRange) {
    if (b.status === 'rejected' || b.status === 'cancelled') continue;
    for (const it of (b.items || [])) {
      itemFreq[it.name] = (itemFreq[it.name] || 0) + Number(it.qty || 0);
    }
  }
  const topItems = Object.entries(itemFreq).sort((a, b) => b[1] - a[1]).slice(0, 8);

  body.innerHTML = `
    <div class="space-y-4">
      <div class="bg-white rounded-3xl p-4 border border-slate-200 flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-wrap gap-3">
          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">من تاريخ</label>
            <input id="rep-from" type="date" value="${BK_STATE.reportFrom}" class="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">إلى تاريخ</label>
            <input id="rep-to" type="date" value="${BK_STATE.reportTo}" class="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
        </div>
        <button id="rep-export-btn" class="px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">تصدير تقرير الفترة لإكسيل</button>
      </div>

      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="bg-white rounded-2xl p-4 border border-slate-200">
          <p class="text-xs text-slate-500 font-bold">إجمالي الحجوزات</p>
          <p class="text-2xl font-black text-[#0B2A5B] mt-1">${inRange.length}</p>
        </div>
        <div class="bg-white rounded-2xl p-4 border border-slate-200">
          <p class="text-xs text-slate-500 font-bold">داخلي / خارجي</p>
          <p class="text-2xl font-black text-teal-700 mt-1">${internalCnt} / ${externalCnt}</p>
        </div>
        <div class="bg-white rounded-2xl p-4 border border-slate-200">
          <p class="text-xs text-slate-500 font-bold">المبلغ المحصّل فعلياً</p>
          <p class="text-2xl font-black text-emerald-700 mt-1">${totalCollected} ج</p>
        </div>
        <div class="bg-white rounded-2xl p-4 border border-slate-200">
          <p class="text-xs text-slate-500 font-bold">الإجمالي التقديري للطلبات</p>
          <p class="text-2xl font-black text-[#2563EB] mt-1">${totalEstimated} ج</p>
        </div>
      </div>

      <div class="bg-white rounded-3xl p-5 border border-slate-200 space-y-3">
        <h3 class="font-black text-[#0B2A5B] text-sm">أكثر الوسائل طلباً في هذه الفترة</h3>
        ${topItems.length ? `
          <div class="space-y-2">
            ${topItems.map(([name, cnt], idx) => `
              <div class="flex items-center justify-between bg-slate-50 px-3.5 py-2.5 rounded-xl text-xs">
                <span class="font-extrabold text-[#0B2A5B]">${idx + 1}. ${escapeHtml(name)}</span>
                <span class="px-2.5 py-0.5 rounded-full bg-[#EBF3FF] text-[#2563EB] font-black">${cnt} قطعة</span>
              </div>
            `).join('')}
          </div>
        ` : `<p class="text-xs text-slate-400 text-center py-4">لا توجد بيانات كافية في هذه الفترة.</p>`}
      </div>
    </div>
  `;

  body.querySelector('#rep-from').onchange = (e) => { BK_STATE.reportFrom = e.target.value; renderReportsTab(body); };
  body.querySelector('#rep-to').onchange = (e) => { BK_STATE.reportTo = e.target.value; renderReportsTab(body); };
  body.querySelector('#rep-export-btn').onclick = () => exportBookingsExcel(inRange);
}

// ===================== نافذة إعدادات ومواعيد وشروط منفصلة لكنيستنا والكنائس التانية =====================
function renderDayScheduleList(prefix, scheduleObj) {
  return WEEKDAYS_ORDER.map((w) => {
    const cfg = scheduleObj[w.day];
    return `
      <div data-day-row="${prefix}-${w.day}" class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-2xl border ${cfg.open ? 'border-[#2563EB]/40 bg-[#EBF3FF]/35' : 'border-slate-200 bg-slate-50/70'}">
        <label class="flex items-center gap-2.5 cursor-pointer min-w-[130px]">
          <span class="toggle-switch">
            <input type="checkbox" data-day-open="${prefix}-${w.day}" data-prefix="${prefix}" data-dow="${w.day}" ${cfg.open ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </span>
          <span class="text-xs sm:text-sm font-black text-[#0B2A5B]">${w.name}</span>
          <span data-day-badge="${prefix}-${w.day}" class="text-[10px] font-extrabold px-2 py-0.5 rounded-full ${cfg.open ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-500'}">
            ${cfg.open ? 'مفتوح' : 'مغلق'}
          </span>
        </label>

        <div class="flex items-center gap-2 text-xs font-bold ${cfg.open ? '' : 'opacity-40 pointer-events-none'}" data-day-times="${prefix}-${w.day}">
          <span class="text-slate-500">من</span>
          <input type="time" data-day-from="${prefix}-${w.day}" value="${cfg.from}" class="px-2 py-1.5 rounded-xl border border-slate-300 bg-white font-black text-[#0B2A5B]" />
          <span class="text-slate-500">حتى</span>
          <input type="time" data-day-to="${prefix}-${w.day}" value="${cfg.to}" class="px-2 py-1.5 rounded-xl border border-slate-300 bg-white font-black text-[#0B2A5B]" />
        </div>
      </div>
    `;
  }).join('');
}

function openBookingRulesModal() {
  const r = mergeBookingRules(BK_STATE.rules);
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-3xl w-full max-h-[93vh] flex flex-col overflow-hidden shadow-2xl border border-[#C5D7F5]">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">إعدادات المواعيد والشروط (منفصلة لكل بوابة)</h3>
          <p class="text-[11px] text-[#C5D7F5]">حدد أيام وساعات وشروط كنيستنا لوحدها، والكنائس التانية لوحدها عشان الأوردرات متتلغبطش</p>
        </div>
        <button type="button" class="br-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <div class="px-5 pt-3 bg-slate-50 border-b border-slate-200">
        <div class="grid grid-cols-2 gap-2 pb-3">
          <button type="button" data-br-tab="internal" class="py-2.5 rounded-xl text-xs sm:text-sm font-black bg-[#0B2A5B] text-white shadow">1. مواعيد وشروط كنيستنا (داخلي)</button>
          <button type="button" data-br-tab="external" class="py-2.5 rounded-xl text-xs sm:text-sm font-black bg-white border border-slate-200 text-slate-700">2. مواعيد وشروط الكنائس التانية (خارجي)</button>
        </div>
      </div>

      <form id="br-form" class="p-5 overflow-y-auto space-y-5 flex-1">
        <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <p class="text-xs font-black text-[#0B2A5B]">رقم واتساب المركز للتواصل (اختياري)</p>
            <p class="text-[11px] text-slate-500">لو سبته فاضي مش هيظهر زرار إرسال الكود على واتساب للخادم.</p>
          </div>
          <input id="br-wa" type="tel" value="${escapeHtml(r.whatsappNumber || '')}" placeholder="01xxxxxxxxx"
            class="sm:w-52 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold" />
        </div>

        <div data-br-panel="internal" class="space-y-4">
          <label class="flex items-center justify-between bg-[#EBF3FF]/60 px-4 py-3 rounded-2xl border border-[#C5D7F5] cursor-pointer">
            <div>
              <span class="text-xs font-black text-[#0B2A5B] block">إيقاف لينك حجز كنيستنا مؤقتاً</span>
              <span class="text-[11px] text-slate-500">يغلق الحجز الداخلي فقط مع استمرار الخارجي.</span>
            </div>
            <span class="toggle-switch"><input id="br-pause-in" type="checkbox" ${r.pauseInternal ? 'checked' : ''} /><span class="toggle-slider"></span></span>
          </label>

          <div class="space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="text-xs font-black text-[#0B2A5B]">أيام وساعات الاستلام والإرجاع لـ (كنيستنا)</p>
              <button type="button" data-unify="in" class="px-3 py-1.5 rounded-xl bg-[#EBF3FF] text-[#0B2A5B] text-[11px] font-extrabold hover:bg-[#0B2A5B] hover:text-white transition">
                توحيد التوقيت للأيام المفتوحة
              </button>
            </div>
            <div class="space-y-2">${renderDayScheduleList('in', r.scheduleInternal)}</div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">فاصل الساعة (كنيستنا)</label>
              <select id="br-step-in" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-[#0B2A5B]">
                <option value="30" ${r.timeStepInternal === 30 ? 'selected' : ''}>كل نصف ساعة</option>
                <option value="60" ${r.timeStepInternal === 60 ? 'selected' : ''}>كل ساعة كاملة</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">حد أقصى للأيام (0 = مفتوح)</label>
              <input id="br-max-in" type="number" min="0" max="90" value="${r.maxBookingDaysInternal || 0}"
                class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-black" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">ملاحظة مواعيد كنيستنا</label>
              <input id="br-hnote-in" type="text" value="${escapeHtml(r.workingHoursNoteInternal || '')}" placeholder="اختياري"
                class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" />
            </div>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">رسالة التنبيه الترحيبية (لينك كنيستنا)</label>
            <textarea id="br-notice-in" rows="2" class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm">${escapeHtml(r.noticeInternal || '')}</textarea>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">شروط وتعليمات حجز كنيستنا (كل شرط في سطر)</label>
            <textarea id="br-terms-in" rows="4" class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm">${escapeHtml(r.termsInternal || '')}</textarea>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">قائمة الخدمات والأسر (كل خدمة في سطر)</label>
            <textarea id="br-services" rows="4" class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm">${escapeHtml((r.internalServices || []).join('\n'))}</textarea>
          </div>
        </div>

        <div data-br-panel="external" class="hidden space-y-4">
          <label class="flex items-center justify-between bg-teal-50 px-4 py-3 rounded-2xl border border-teal-200 cursor-pointer">
            <div>
              <span class="text-xs font-black text-teal-950 block">إيقاف لينك حجز الكنائس التانية مؤقتاً</span>
              <span class="text-[11px] text-teal-700">يغلق الحجز الخارجي فقط مع استمرار حجز كنيستنا عادي.</span>
            </div>
            <span class="toggle-switch"><input id="br-pause-ext" type="checkbox" ${r.pauseExternal ? 'checked' : ''} /><span class="toggle-slider"></span></span>
          </label>

          <div class="space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="text-xs font-black text-teal-900">أيام وساعات الاستلام والإرجاع لـ (الكنائس التانية)</p>
              <div class="flex gap-1.5">
                <button type="button" id="br-copy-in-to-ext" class="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-[11px] font-extrabold hover:bg-slate-200 transition">
                  نسخ مواعيد كنيستنا
                </button>
                <button type="button" data-unify="ext" class="px-3 py-1.5 rounded-xl bg-teal-100 text-teal-900 text-[11px] font-extrabold hover:bg-teal-700 hover:text-white transition">
                  توحيد التوقيت للأيام المفتوحة
                </button>
              </div>
            </div>
            <div class="space-y-2">${renderDayScheduleList('ext', r.scheduleExternal)}</div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">فاصل الساعة (خارجي)</label>
              <select id="br-step-ext" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-teal-900">
                <option value="30" ${r.timeStepExternal === 30 ? 'selected' : ''}>كل نصف ساعة</option>
                <option value="60" ${r.timeStepExternal === 60 ? 'selected' : ''}>كل ساعة كاملة</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">حد أقصى للأيام (0 = مفتوح)</label>
              <input id="br-max-ext" type="number" min="0" max="90" value="${r.maxBookingDaysExternal || 0}"
                class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-black" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">ملاحظة مواعيد الكنائس التانية</label>
              <input id="br-hnote-ext" type="text" value="${escapeHtml(r.workingHoursNoteExternal || '')}" placeholder="اختياري"
                class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" />
            </div>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">رسالة التنبيه الترحيبية (لينك الكنائس التانية)</label>
            <textarea id="br-notice-ext" rows="2" class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm">${escapeHtml(r.noticeExternal || '')}</textarea>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">شروط وتعليمات حجز الكنائس التانية (كل شرط في سطر)</label>
            <textarea id="br-terms-ext" rows="5" class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm">${escapeHtml(r.termsExternal || '')}</textarea>
          </div>
        </div>
      </form>

      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" class="br-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
        <button type="submit" form="br-form" class="px-6 py-2.5 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-black shadow">حفظ الإعدادات والقواعد</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.br-close').forEach((x) => (x.onclick = () => modal.remove()));

  const switchTab = (tab) => {
    modal.querySelectorAll('[data-br-tab]').forEach((b) => {
      const active = b.dataset.brTab === tab;
      b.className = `py-2.5 rounded-xl text-xs sm:text-sm font-black transition ${
        active
          ? (tab === 'external' ? 'bg-teal-700 text-white shadow' : 'bg-[#0B2A5B] text-white shadow')
          : 'bg-white border border-slate-200 text-slate-700 hover:border-[#2563EB]'
      }`;
    });
    modal.querySelectorAll('[data-br-panel]').forEach((p) => {
      p.classList.toggle('hidden', p.dataset.brPanel !== tab);
    });
  };
  modal.querySelectorAll('[data-br-tab]').forEach((b) => { b.onclick = () => switchTab(b.dataset.brTab); });

  const syncDayRowVisual = (prefix, d) => {
    const chk = modal.querySelector(`[data-day-open="${prefix}-${d}"]`);
    const row = modal.querySelector(`[data-day-row="${prefix}-${d}"]`);
    const badge = modal.querySelector(`[data-day-badge="${prefix}-${d}"]`);
    const times = modal.querySelector(`[data-day-times="${prefix}-${d}"]`);
    const open = chk.checked;
    row.className = `flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-2xl border ${open ? 'border-[#2563EB]/40 bg-[#EBF3FF]/35' : 'border-slate-200 bg-slate-50/70'}`;
    badge.className = `text-[10px] font-extrabold px-2 py-0.5 rounded-full ${open ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-500'}`;
    badge.textContent = open ? 'مفتوح' : 'مغلق';
    times.classList.toggle('opacity-40', !open);
    times.classList.toggle('pointer-events-none', !open);
  };

  modal.querySelectorAll('[data-day-open]').forEach((chk) => {
    chk.onchange = () => syncDayRowVisual(chk.dataset.prefix, chk.dataset.dow);
  });

  modal.querySelectorAll('[data-unify]').forEach((btn) => {
    btn.onclick = () => {
      const prefix = btn.dataset.unify;
      const firstOpen = WEEKDAYS_ORDER.find((w) => modal.querySelector(`[data-day-open="${prefix}-${w.day}"]`).checked);
      if (!firstOpen) { showToast('فعّل يوماً واحداً على الأقل أولاً.', 'warning'); return; }
      const baseFrom = modal.querySelector(`[data-day-from="${prefix}-${firstOpen.day}"]`).value;
      const baseTo = modal.querySelector(`[data-day-to="${prefix}-${firstOpen.day}"]`).value;
      WEEKDAYS_ORDER.forEach((w) => {
        if (modal.querySelector(`[data-day-open="${prefix}-${w.day}"]`).checked) {
          modal.querySelector(`[data-day-from="${prefix}-${w.day}"]`).value = baseFrom;
          modal.querySelector(`[data-day-to="${prefix}-${w.day}"]`).value = baseTo;
        }
      });
      showToast(`تم توحيد التوقيت (${formatArabicTime(baseFrom)} — ${formatArabicTime(baseTo)}).`, 'success');
    };
  });

  modal.querySelector('#br-copy-in-to-ext').onclick = () => {
    WEEKDAYS_ORDER.forEach((w) => {
      modal.querySelector(`[data-day-open="ext-${w.day}"]`).checked = modal.querySelector(`[data-day-open="in-${w.day}"]`).checked;
      modal.querySelector(`[data-day-from="ext-${w.day}"]`).value = modal.querySelector(`[data-day-from="in-${w.day}"]`).value;
      modal.querySelector(`[data-day-to="ext-${w.day}"]`).value = modal.querySelector(`[data-day-to="in-${w.day}"]`).value;
      syncDayRowVisual('ext', w.day);
    });
    modal.querySelector('#br-step-ext').value = modal.querySelector('#br-step-in').value;
    showToast('تم نسخ أيام وساعات كنيستنا إلى الكنائس التانية.', 'info');
  };

  const readSchedule = (prefix, tabName, labelAr, isPaused) => {
    const sched = {};
    let openCnt = 0;
    for (const w of WEEKDAYS_ORDER) {
      const open = modal.querySelector(`[data-day-open="${prefix}-${w.day}"]`).checked;
      const from = modal.querySelector(`[data-day-from="${prefix}-${w.day}"]`).value || '17:00';
      const to = modal.querySelector(`[data-day-to="${prefix}-${w.day}"]`).value || '21:00';
      if (open) {
        openCnt++;
        if (timeToMinutes(to) <= timeToMinutes(from)) {
          switchTab(tabName);
          showToast(`(${labelAr}) توقيت يوم ${w.name} غير صحيح: وقت الإغلاق يجب أن يكون بعد وقت الفتح.`, 'error');
          return null;
        }
      }
      sched[w.day] = { open, from, to };
    }
    if (openCnt === 0 && !isPaused) {
      switchTab(tabName);
      showToast(`(${labelAr}) إجباري تحديد يوم عمل مفتوح واحد على الأقل (أو إيقاف اللينك مؤقتاً).`, 'error');
      return null;
    }
    return sched;
  };

  modal.querySelector('#br-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;

    const pauseInternal = modal.querySelector('#br-pause-in').checked;
    const pauseExternal = modal.querySelector('#br-pause-ext').checked;

    const scheduleInternal = readSchedule('in', 'internal', 'كنيستنا', pauseInternal);
    if (!scheduleInternal) return;
    const scheduleExternal = readSchedule('ext', 'external', 'الكنائس التانية', pauseExternal);
    if (!scheduleExternal) return;

    const services = modal.querySelector('#br-services').value
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      await setDoc(doc(db, 'system', 'bookingRules'), {
        whatsappNumber: normalizeDigits(modal.querySelector('#br-wa').value),
        scheduleInternal,
        timeStepInternal: Number(modal.querySelector('#br-step-in').value) === 60 ? 60 : 30,
        maxBookingDaysInternal: Math.max(0, Number(modal.querySelector('#br-max-in').value || 0)),
        workingHoursNoteInternal: modal.querySelector('#br-hnote-in').value.trim(),
        pauseInternal,
        noticeInternal: modal.querySelector('#br-notice-in').value.trim(),
        termsInternal: modal.querySelector('#br-terms-in').value.trim(),
        internalServices: services.length ? services : DEFAULT_BOOKING_RULES.internalServices,

        scheduleExternal,
        timeStepExternal: Number(modal.querySelector('#br-step-ext').value) === 60 ? 60 : 30,
        maxBookingDaysExternal: Math.max(0, Number(modal.querySelector('#br-max-ext').value || 0)),
        workingHoursNoteExternal: modal.querySelector('#br-hnote-ext').value.trim(),
        pauseExternal,
        noticeExternal: modal.querySelector('#br-notice-ext').value.trim(),
        termsExternal: modal.querySelector('#br-terms-ext').value.trim(),
        updatedAt: serverTimestamp()
      }, { merge: true });
      showToast('تم حفظ مواعيد وشروط كنيستنا والكنائس التانية بشكل منفصل وتطبيقها لحظياً!', 'success');
      modal.remove();
    } catch {
      showToast('فشل حفظ الإعدادات.', 'error');
    }
  };
}

function exportBookingsExcel(list) {
  if (!window.XLSX) {
    showToast('مكتبة الإكسيل غير محملة حالياً.', 'error');
    return;
  }
  const rows = list.map((b) => ({
    'كود الحجز': b.code || '',
    'النوع': b.type === 'external' ? 'كنيسة خارجية' : 'كنيستنا',
    'الحالة': BOOKING_STATUS_META[b.status]?.label || b.status,
    'اسم الخادم': b.requesterName || '',
    'موبايل الخادم': b.requesterPhone || '',
    'أمين الأسرة / أبونا': b.leaderName || '',
    'موبايل الأمين': b.leaderPhone || '',
    'الكنيسة / الخدمة': b.type === 'external' ? (b.churchName || '') : (b.serviceName || ''),
    'تاريخ الاستلام': b.pickupDate || '',
    'وقت الاستلام': b.pickupTime ? formatArabicTime(b.pickupTime) : '',
    'تاريخ الإرجاع': b.returnDate || '',
    'وقت الإرجاع': b.returnTime ? formatArabicTime(b.returnTime) : '',
    'الأصناف': (b.items || []).map((x) => `${x.name} (×${x.qty})`).join(' | '),
    'وسائل جديدة للتجهيز': (b.customItems || []).map((x) => `${x.name} (×${x.qty})`).join(' | '),
    'التقديري': b.estimatedTotal ?? 0,
    'المدفوع': b.paidAmount ?? 0,
    'ملاحظات': [b.notes, b.adminNote, b.handoverNote, b.returnNote].filter(Boolean).join(' / ')
  }));

  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  window.XLSX.utils.book_append_sheet(wb, ws, 'الحجوزات');
  window.XLSX.writeFile(wb, `حجوزات_مركز_ام_النور_${getTodayISO()}.xlsx`);
  showToast(`تم تصدير ${rows.length} حجز إلى إكسيل.`, 'success');
}


// ===================== نافذة مستقلة لإدارة أسماء الاجتماعات والأسر (مع منع التكرار + ترتيب) =====================
function openServicesManagerModal() {
  const r = mergeBookingRules(BK_STATE.rules);
  const services = Array.isArray(r.internalServices) ? [...r.internalServices] : [...DEFAULT_BOOKING_RULES.internalServices];

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4';

  function paint() {
    modal.innerHTML = `
      <div class="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-indigo-200">
        <div class="px-5 py-4 bg-indigo-700 text-white flex items-center justify-between">
          <div>
            <h3 class="font-black text-base">إدارة أسماء الاجتماعات والأسر</h3>
            <p class="text-[11px] text-indigo-100">تظهر هذه القائمة فوراً في لينك حجز كنيستنا</p>
          </div>
          <button type="button" class="sm-close p-1 rounded-lg hover:bg-white/15">✕</button>
        </div>

        <div class="p-5 overflow-y-auto space-y-4 flex-1">
          <div class="flex gap-2">
            <input id="sm-new-inp" type="text" placeholder="اكتب اسم الاجتماع أو الأسرة الجديدة..."
              class="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold outline-none focus:border-indigo-600" />
            <button type="button" id="sm-add-btn" class="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shrink-0">+ إضافة</button>
          </div>

          <div class="space-y-2">
            ${services.length ? services.map((s, idx) => `
              <div class="flex items-center justify-between gap-2 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200">
                <span class="text-xs sm:text-sm font-black text-[#0B2A5B] truncate flex-1">${idx + 1}. ${escapeHtml(s)}</span>
                <div class="flex items-center gap-1 shrink-0">
                  <button type="button" data-sm-up="${idx}" ${idx === 0 ? 'disabled' : ''} class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold disabled:opacity-30">▲</button>
                  <button type="button" data-sm-dn="${idx}" ${idx === services.length - 1 ? 'disabled' : ''} class="px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold disabled:opacity-30">▼</button>
                  <button type="button" data-sm-edit="${idx}" class="px-2.5 py-1 rounded-lg bg-[#EBF3FF] text-[#0B2A5B] text-xs font-bold">تعديل</button>
                  <button type="button" data-sm-del="${idx}" class="px-2.5 py-1 rounded-lg bg-red-50 text-red-600 text-xs font-bold">حذف</button>
                </div>
              </div>
            `).join('') : `<p class="text-center text-xs text-slate-400 py-6">لا توجد اجتماعات مسجلة.</p>`}
          </div>
        </div>

        <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
          <button type="button" class="sm-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
          <button type="button" id="sm-save-btn" class="px-6 py-2.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-black shadow">حفظ القائمة</button>
        </div>
      </div>
    `;

    modal.querySelectorAll('.sm-close').forEach((x) => (x.onclick = () => modal.remove()));

    const addService = () => {
      const inp = modal.querySelector('#sm-new-inp');
      const val = inp.value.trim();
      if (!val) return;
      if (services.some((x) => normalizeArabic(x) === normalizeArabic(val))) {
        showToast(`اسم الاجتماع "${val}" موجود بالفعل!`, 'error');
        return;
      }
      services.push(val);
      paint();
    };
    modal.querySelector('#sm-add-btn').onclick = addService;
    modal.querySelector('#sm-new-inp').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addService(); }
    });

    modal.querySelectorAll('[data-sm-up]').forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.smUp);
        if (i > 0) { [services[i - 1], services[i]] = [services[i], services[i - 1]]; paint(); }
      };
    });
    modal.querySelectorAll('[data-sm-dn]').forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.smDn);
        if (i < services.length - 1) { [services[i + 1], services[i]] = [services[i], services[i + 1]]; paint(); }
      };
    });
    modal.querySelectorAll('[data-sm-edit]').forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.smEdit);
        const nv = prompt('تعديل اسم الاجتماع / الأسرة:', services[i]);
        if (nv === null || !nv.trim()) return;
        const clean = nv.trim();
        if (services.some((x, idx) => idx !== i && normalizeArabic(x) === normalizeArabic(clean))) {
          showToast('هذا الاسم مكرر بالفعل في القائمة!', 'error');
          return;
        }
        services[i] = clean;
        paint();
      };
    });
    modal.querySelectorAll('[data-sm-del]').forEach((b) => {
      b.onclick = () => {
        services.splice(Number(b.dataset.smDel), 1);
        paint();
      };
    });
    modal.querySelector('#sm-save-btn').onclick = async () => {
      if (!requireOnline()) return;
      if (!services.length) { showToast('أضف اجتماعاً واحداً على الأقل.', 'error'); return; }
      try {
        await setDoc(doc(db, 'system', 'bookingRules'), {
          internalServices: services,
          updatedAt: serverTimestamp()
        }, { merge: true });
        showToast('تم حفظ قائمة الاجتماعات والأسر وتحديثها لحظياً في لينك الحجز!', 'success');
        modal.remove();
      } catch {
        showToast('تعذر الحفظ — تأكد من نشر قواعد Firestore وصلاحيتك.', 'error');
      }
    };
  }

  document.body.appendChild(modal);
  paint();
}

// ===================== نافذة سياسات الحجز (أمين الأسرة + طلب وسيلة غير موجودة + التأكيد التلقائي/بالمراجعة) =====================
function openBookingPoliciesModal() {
  const r = mergeBookingRules(BK_STATE.rules);
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-amber-200">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">سياسات وخيارات بوابات الحجز</h3>
          <p class="text-[11px] text-[#C5D7F5]">التحكم في بيانات أمين الأسرة وطلب الوسائل الجديدة والموافقة عليها</p>
        </div>
        <button type="button" class="bp-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <form id="bp-form" class="p-5 overflow-y-auto space-y-3 flex-1">
        <label class="flex items-center justify-between gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200 cursor-pointer">
          <div>
            <p class="text-xs font-black text-[#0B2A5B]">إجبارية اسم ورقم أمين الأسرة (لينك كنيستنا)</p>
            <p class="text-[11px] text-slate-500">الافتراضي: مفعّل (إجباري). عند القفل يصبح اختيارياً.</p>
          </div>
          <span class="toggle-switch"><input id="bp-req-lin" type="checkbox" ${r.requireLeaderInternal ? 'checked' : ''} /><span class="toggle-slider"></span></span>
        </label>

        <label class="flex items-center justify-between gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200 cursor-pointer">
          <div>
            <p class="text-xs font-black text-[#0B2A5B]">إجبارية اسم ورقم أبونا / أمين الخدمة (الكنائس التانية)</p>
            <p class="text-[11px] text-slate-500">الافتراضي: مفعّل (إجباري). عند القفل يصبح اختيارياً.</p>
          </div>
          <span class="toggle-switch"><input id="bp-req-lext" type="checkbox" ${r.requireLeaderExternal ? 'checked' : ''} /><span class="toggle-slider"></span></span>
        </label>

        <label class="flex items-center justify-between gap-3 bg-indigo-50/70 p-3.5 rounded-2xl border border-indigo-200 cursor-pointer">
          <div>
            <p class="text-xs font-black text-indigo-950">إتاحة خانة "طلب وسيلة غير موجودة" (لينك كنيستنا)</p>
            <p class="text-[11px] text-slate-600">تسمح للأسر بطلب تجهيز وسائل جديدة غير موجودة بالمخزون.</p>
          </div>
          <span class="toggle-switch"><input id="bp-cust-in" type="checkbox" ${r.allowCustomItemsInternal ? 'checked' : ''} /><span class="toggle-slider"></span></span>
        </label>

        <label class="flex items-center justify-between gap-3 bg-indigo-50/70 p-3.5 rounded-2xl border border-indigo-200 cursor-pointer">
          <div>
            <p class="text-xs font-black text-indigo-950">إتاحة خانة "طلب وسيلة غير موجودة" (الكنائس التانية)</p>
            <p class="text-[11px] text-slate-600">تسمح للكنائس الأخرى بطلب تجهيز وسائل جديدة.</p>
          </div>
          <span class="toggle-switch"><input id="bp-cust-ext" type="checkbox" ${r.allowCustomItemsExternal ? 'checked' : ''} /><span class="toggle-slider"></span></span>
        </label>

        <label class="flex items-center justify-between gap-3 bg-[#EBF3FF]/60 p-3.5 rounded-2xl border border-[#C5D7F5] cursor-pointer">
          <div>
            <p class="text-xs font-black text-[#0B2A5B]">إظهار الأسعار في لينك كنيستنا</p>
            <p class="text-[11px] text-slate-600">عند الفتح: يظهر السعر فقط للعناصر المسعّرة (بدون عبارة مجاني/بركة). عند القفل: تُخفى الأسعار تماماً في لينك كنيستنا.</p>
          </div>
          <span class="toggle-switch"><input id="bp-show-prices-in" type="checkbox" ${r.showPricesInternal !== false ? 'checked' : ''} /><span class="toggle-slider"></span></span>
        </label>

        <label class="flex items-center justify-between gap-3 bg-amber-50 p-3.5 rounded-2xl border border-amber-200 cursor-pointer">
          <div>
            <p class="text-xs font-black text-amber-950">تأكيد طلبات الوسائل غير الموجودة تلقائياً</p>
            <p class="text-[11px] text-amber-800">الافتراضي: مغلق (لازم المسؤول يراجعها ويأكدها). عند الفتح تتحول تلقائياً لقسم "تجهيز وسائل جديدة".</p>
          </div>
          <span class="toggle-switch"><input id="bp-cust-auto" type="checkbox" ${r.autoApproveCustomItems ? 'checked' : ''} /><span class="toggle-slider"></span></span>
        </label>
      </form>

      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" class="bp-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
        <button type="submit" form="bp-form" class="px-6 py-2.5 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-black shadow">حفظ السياسات</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.bp-close').forEach((x) => (x.onclick = () => modal.remove()));

  modal.querySelector('#bp-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    try {
      await setDoc(doc(db, 'system', 'bookingRules'), {
        requireLeaderInternal: modal.querySelector('#bp-req-lin').checked,
        requireLeaderExternal: modal.querySelector('#bp-req-lext').checked,
        allowCustomItemsInternal: modal.querySelector('#bp-cust-in').checked,
        allowCustomItemsExternal: modal.querySelector('#bp-cust-ext').checked,
        autoApproveCustomItems: modal.querySelector('#bp-cust-auto').checked,
        showPricesInternal: modal.querySelector('#bp-show-prices-in').checked,
        updatedAt: serverTimestamp()
      }, { merge: true });
      showToast('تم حفظ سياسات الحجز وتطبيقها لحظياً على اللينكين!', 'success');
      modal.remove();
    } catch {
      showToast('تعذر الحفظ — تأكد من نشر قواعد Firestore وصلاحيتك.', 'error');
    }
  };
}
