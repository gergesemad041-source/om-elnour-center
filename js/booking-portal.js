import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import {
  escapeHtml,
  normalizeArabic,
  normalizeDigits,
  isValidArabicTripleName,
  isValidEgyptianPhone,
  compressImageFile,
  formatBytes,
  requireOnline,
  showToast
} from "./state.js";
import {
  DEFAULT_BOOKING_RULES,
  WEEKDAYS_ORDER,
  BOOKING_STATUS_META,
  mergeBookingRules,
  getTodayISO,
  addDaysISO,
  diffDaysInclusive,
  formatArabicDate,
  formatArabicTime,
  isDateOpen,
  getTimeSlotsForDate,
  findNextOpenDate,
  formatScheduleSummary,
  calcAvailableQty,
  getUnitPrice,
  calcCartTotal,
  generateBookingCode,
  buildWhatsAppUrl
} from "./booking-utils.js";
import { askPrepAssistant, verifyNationalIdImage } from "./ai-helper.js";

const MODE = window.BOOKING_PORTAL_MODE === 'external' ? 'external' : 'internal';

const PORTAL = {
  config: {
    maintenanceMode: false,
    autoApproveBookings: false,
    pricingMode: 'per_booking',
    aiEnabled: true,
    modules: { bookings: true }
  },
  rules: mergeBookingRules(DEFAULT_BOOKING_RULES),
  customFields: [],
  categories: [],
  items: [],
  slots: [],
  pickupDate: '',
  pickupTime: '',
  returnDate: '',
  returnTime: '',
  selectedCatId: 'all',
  searchQuery: '',
  cart: {}, // itemId -> qty
  loaded: { cfg: false, rules: false, items: false, slots: false }
};

function ensureValidSelectedDatesAndTimes() {
  const today = getTodayISO();

  // ضمان أن تاريخ الاستلام يوم مفتوح >= اليوم
  if (!PORTAL.pickupDate || PORTAL.pickupDate < today || !isDateOpen(PORTAL.pickupDate, PORTAL.rules)) {
    PORTAL.pickupDate = findNextOpenDate(today, PORTAL.rules);
  }

  // ضمان أن تاريخ الإرجاع يوم مفتوح >= تاريخ الاستلام
  const maxDays = Number(PORTAL.rules.maxBookingDays || 0);
  const maxReturnISO = maxDays > 0 && PORTAL.pickupDate ? addDaysISO(PORTAL.pickupDate, maxDays - 1) : '';

  if (
    !PORTAL.returnDate ||
    PORTAL.returnDate < PORTAL.pickupDate ||
    !isDateOpen(PORTAL.returnDate, PORTAL.rules) ||
    (maxReturnISO && PORTAL.returnDate > maxReturnISO)
  ) {
    // نختار أقرب يوم مفتوح بعد تاريخ الاستلام (أو نفس اليوم لو مفيش غيره)
    const nextAfterPickup = PORTAL.pickupDate ? findNextOpenDate(addDaysISO(PORTAL.pickupDate, 1), PORTAL.rules) : '';
    if (nextAfterPickup && (!maxReturnISO || nextAfterPickup <= maxReturnISO)) {
      PORTAL.returnDate = nextAfterPickup;
    } else {
      PORTAL.returnDate = PORTAL.pickupDate;
    }
  }

  // ضبط ساعات الاستلام المتاحة لليوم المختار
  const pickupSlots = getTimeSlotsForDate(PORTAL.pickupDate, PORTAL.rules);
  if (!pickupSlots.some((s) => s.value === PORTAL.pickupTime)) {
    PORTAL.pickupTime = pickupSlots[0]?.value || '';
  }

  // ضبط ساعات الإرجاع المتاحة لليوم المختار
  const minRetTime = PORTAL.returnDate === PORTAL.pickupDate ? PORTAL.pickupTime : null;
  const returnSlots = getTimeSlotsForDate(PORTAL.returnDate, PORTAL.rules, minRetTime);
  if (!returnSlots.some((s) => s.value === PORTAL.returnTime)) {
    PORTAL.returnTime = returnSlots[returnSlots.length > 1 ? 1 : 0]?.value || returnSlots[0]?.value || '';
  }
}

function initPortal() {
  document.getElementById('portal-btn-track')?.addEventListener('click', openTrackModal);
  document.getElementById('portal-btn-ai')?.addEventListener('click', openPortalPrepModal);
  document.getElementById('portal-btn-checkout')?.addEventListener('click', openCheckoutModal);

  onSnapshot(doc(db, 'system', 'config'), (snap) => {
    if (snap.exists()) {
      PORTAL.config = {
        ...PORTAL.config,
        ...snap.data(),
        modules: { ...PORTAL.config.modules, ...(snap.data().modules || {}) }
      };
    }
    PORTAL.loaded.cfg = true;
    const aiBtn = document.getElementById('portal-btn-ai');
    if (aiBtn) {
      const showAi = MODE === 'internal' && PORTAL.config.aiEnabled !== false;
      aiBtn.classList.toggle('hidden', !showAi);
      aiBtn.classList.toggle('flex', showAi);
    }
    renderPortal();
  }, () => { PORTAL.loaded.cfg = true; renderPortal(); });

  onSnapshot(doc(db, 'system', 'bookingRules'), (snap) => {
    PORTAL.rules = mergeBookingRules(snap.exists() ? snap.data() : {});
    PORTAL.loaded.rules = true;
    ensureValidSelectedDatesAndTimes();
    renderPortal();
  }, () => {
    PORTAL.loaded.rules = true;
    ensureValidSelectedDatesAndTimes();
    renderPortal();
  });

  onSnapshot(doc(db, 'system', 'inventorySchema'), (snap) => {
    PORTAL.customFields = snap.exists()
      ? (snap.data().customFields || []).filter((cf) => cf.showInBooking !== false)
      : [];
    renderCatalog();
  }, () => {});

  onSnapshot(collection(db, 'categories'), (snap) => {
    PORTAL.categories = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
    renderCategoriesBar();
    renderCatalog();
  }, () => {});

  onSnapshot(collection(db, 'inventory'), (snap) => {
    PORTAL.items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((it) => (MODE === 'external' ? it.visibleInExternal !== false : it.visibleInInternal !== false))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
    PORTAL.loaded.items = true;
    renderPortal();
  }, () => { PORTAL.loaded.items = true; renderPortal(); });

  onSnapshot(collection(db, 'bookingSlots'), (snap) => {
    PORTAL.slots = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    PORTAL.loaded.slots = true;
    reconcileCartWithAvailability();
    renderCatalog();
    updateCartBar();
  }, () => { PORTAL.loaded.slots = true; renderPortal(); });
}

function renderPortal() {
  const root = document.getElementById('portal-root');
  if (!PORTAL.loaded.cfg || !PORTAL.loaded.items || !PORTAL.loaded.rules) return;

  if (PORTAL.config.maintenanceMode || PORTAL.config.modules?.bookings === false) {
    root.innerHTML = renderStatusBox('wrench', 'الحجز غير متاح مؤقتاً', 'يجري حالياً تحديث نظام مركز أم النور، برجاء المحاولة لاحقاً.');
    document.getElementById('portal-cart-bar').classList.add('hidden');
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  const isPaused = MODE === 'external' ? PORTAL.rules.pauseExternal : PORTAL.rules.pauseInternal;
  if (isPaused) {
    root.innerHTML = renderStatusBox(
      'pause-circle',
      'تم إيقاف استقبال الحجوزات مؤقتاً',
      `تم إغلاق بوابة حجز ${MODE === 'external' ? 'الكنائس الخارجية' : 'كنيستنا'} مؤقتاً بواسطة إدارة المركز. يمكنك متابعة حالة حجوزاتك السابقة من الزر بالأعلى.`
    );
    document.getElementById('portal-cart-bar').classList.add('hidden');
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  ensureValidSelectedDatesAndTimes();

  if (!PORTAL.pickupDate) {
    root.innerHTML = renderStatusBox('calendar-x', 'لا توجد أيام عمل مفتوحة حالياً', 'برجاء مراجعة مسؤول المركز لتحديد أيام وساعات العمل المتاحة للحجز.');
    document.getElementById('portal-cart-bar').classList.add('hidden');
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  const noticeText = MODE === 'external' ? PORTAL.rules.noticeExternal : PORTAL.rules.noticeInternal;
  const hoursSummary = formatScheduleSummary(PORTAL.rules);

  if (!document.getElementById('portal-dates-card')) {
    root.innerHTML = `
      <!-- شريط خطوات الحجز السريعة -->
      <div class="grid grid-cols-3 gap-2 text-center text-[11px] sm:text-xs font-extrabold">
        <div class="bg-white rounded-2xl py-2.5 px-2 border border-[#C5D7F5] text-[#0B2A5B] shadow-xs">
          <span class="inline-flex w-5 h-5 rounded-full bg-[#0B2A5B] text-white items-center justify-center text-[10px] ml-1">1</span>
          حدد الميعاد
        </div>
        <div class="bg-white rounded-2xl py-2.5 px-2 border border-[#C5D7F5] text-[#0B2A5B] shadow-xs">
          <span class="inline-flex w-5 h-5 rounded-full bg-[#2563EB] text-white items-center justify-center text-[10px] ml-1">2</span>
          اختر الوسائل
        </div>
        <div class="bg-white rounded-2xl py-2.5 px-2 border border-[#C5D7F5] text-[#0B2A5B] shadow-xs">
          <span class="inline-flex w-5 h-5 rounded-full bg-emerald-600 text-white items-center justify-center text-[10px] ml-1">3</span>
          سجّل بياناتك وأكّد
        </div>
      </div>

      <!-- شريط التنبيه والمواعيد -->
      <div class="bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-[#C5D7F5] space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold ${MODE === 'external' ? 'bg-teal-100 text-teal-800' : 'bg-[#EBF3FF] text-[#0B2A5B]'} w-fit">
            <i data-lucide="${MODE === 'external' ? 'church' : 'sparkles'}" class="w-3.5 h-3.5"></i>
            ${MODE === 'external' ? 'حجز الكنائس الخارجية (يتطلب صورة البطاقة الشخصية)' : 'حجز خدام كنيستنا'}
          </span>
          <button id="portal-btn-rules" class="text-xs font-extrabold text-[#2563EB] hover:underline flex items-center gap-1 w-fit">
            <i data-lucide="info" class="w-3.5 h-3.5"></i>
            مواعيد العمل وشروط حجز ${MODE === 'external' ? 'الكنائس الخارجية' : 'كنيستنا'}
          </button>
        </div>
        <p id="portal-notice-text" class="text-xs sm:text-sm text-slate-700 leading-relaxed font-semibold"></p>
        <div class="bg-slate-50 rounded-2xl px-3.5 py-2.5 text-xs text-slate-600 flex items-start gap-2 border border-slate-200/70">
          <i data-lucide="clock" class="w-4 h-4 text-[#0B2A5B] shrink-0 mt-0.5"></i>
          <div><strong class="text-[#0B2A5B]">أيام وساعات عمل المركز:</strong> <span id="portal-hours-text"></span></div>
        </div>
      </div>

      <!-- الخطوة 1: اختيار تاريخ ووقت الاستلام والإرجاع (الأيام المغلقة مقفولة تلقائياً) -->
      <div id="portal-dates-card" class="bg-gradient-to-l from-[#0B2A5B] to-[#174082] text-white rounded-3xl p-4 sm:p-5 shadow-lg space-y-3.5">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <h2 class="text-sm sm:text-base font-black flex items-center gap-2">
            <i data-lucide="calendar-clock" class="w-5 h-5 text-[#C5D7F5]"></i>
            1. حدد يوم ووقت الاستلام والإرجاع
          </h2>
          <span class="text-[11px] text-[#C5D7F5] font-bold">الأيام التي يكون فيها المركز مغلقاً مقفولة تلقائياً</span>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <!-- الاستلام -->
          <div class="bg-white/10 rounded-2xl p-3.5 border border-white/15 space-y-2.5">
            <p class="text-xs font-black text-[#C5D7F5] flex items-center gap-1.5">
              <i data-lucide="arrow-up-right" class="w-4 h-4"></i>
              موعد الاستلام من المركز
            </p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label class="block text-[10px] text-white/80 font-bold mb-1">يوم الاستلام</label>
                <button type="button" id="portal-pickup-date-btn"
                  class="w-full px-3 py-2.5 rounded-xl bg-white text-[#0B2A5B] text-xs sm:text-sm font-black flex items-center justify-between gap-2 hover:bg-[#EBF3FF] transition">
                  <span id="portal-pickup-date-label">—</span>
                  <i data-lucide="calendar" class="w-4 h-4 text-[#2563EB] shrink-0"></i>
                </button>
              </div>
              <div>
                <label class="block text-[10px] text-white/80 font-bold mb-1">ساعة الاستلام</label>
                <select id="portal-pickup-time"
                  class="w-full px-3 py-2.5 rounded-xl bg-white text-[#0B2A5B] text-xs sm:text-sm font-black outline-none"></select>
              </div>
            </div>
          </div>

          <!-- الإرجاع -->
          <div class="bg-white/10 rounded-2xl p-3.5 border border-white/15 space-y-2.5">
            <p class="text-xs font-black text-[#C5D7F5] flex items-center gap-1.5">
              <i data-lucide="arrow-down-left" class="w-4 h-4"></i>
              موعد الإرجاع للمركز
            </p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label class="block text-[10px] text-white/80 font-bold mb-1">يوم الإرجاع</label>
                <button type="button" id="portal-return-date-btn"
                  class="w-full px-3 py-2.5 rounded-xl bg-white text-[#0B2A5B] text-xs sm:text-sm font-black flex items-center justify-between gap-2 hover:bg-[#EBF3FF] transition">
                  <span id="portal-return-date-label">—</span>
                  <i data-lucide="calendar" class="w-4 h-4 text-[#2563EB] shrink-0"></i>
                </button>
              </div>
              <div>
                <label class="block text-[10px] text-white/80 font-bold mb-1">ساعة الإرجاع</label>
                <select id="portal-return-time"
                  class="w-full px-3 py-2.5 rounded-xl bg-white text-[#0B2A5B] text-xs sm:text-sm font-black outline-none"></select>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- الخطوة 2: الأقسام والبحث -->
      <div class="space-y-3">
        <div id="portal-cats-bar" class="flex flex-wrap gap-2"></div>
        <div class="relative">
          <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2"></i>
          <input id="portal-search" type="search" value="${escapeHtml(PORTAL.searchQuery)}"
            placeholder="ابحث عن عروسة، لبس، أداة، قصة، أو كود..."
            class="w-full pr-10 pl-4 py-3 rounded-2xl bg-white border border-slate-200 focus:border-[#2563EB] focus:ring-2 focus:ring-[#C5D7F5] outline-none text-sm font-semibold shadow-xs" />
        </div>
      </div>

      <!-- الكتالوج -->
      <div id="portal-catalog" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"></div>
    `;

    document.getElementById('portal-btn-rules').onclick = openRulesModal;

    document.getElementById('portal-pickup-date-btn').onclick = () => {
      openCustomCalendarModal({
        title: 'اختر يوم الاستلام من المركز',
        selectedISO: PORTAL.pickupDate,
        minISO: getTodayISO(),
        maxISO: '',
        onSelect: (iso) => {
          PORTAL.pickupDate = iso;
          ensureValidSelectedDatesAndTimes();
          reconcileCartWithAvailability();
          syncDateTimeControls();
          renderCatalog();
          updateCartBar();
        }
      });
    };

    document.getElementById('portal-return-date-btn').onclick = () => {
      const maxDays = Number(PORTAL.rules.maxBookingDays || 0);
      const maxISO = maxDays > 0 && PORTAL.pickupDate ? addDaysISO(PORTAL.pickupDate, maxDays - 1) : '';
      openCustomCalendarModal({
        title: 'اختر يوم الإرجاع للمركز',
        selectedISO: PORTAL.returnDate,
        minISO: PORTAL.pickupDate || getTodayISO(),
        maxISO,
        onSelect: (iso) => {
          PORTAL.returnDate = iso;
          ensureValidSelectedDatesAndTimes();
          reconcileCartWithAvailability();
          syncDateTimeControls();
          renderCatalog();
          updateCartBar();
        }
      });
    };

    document.getElementById('portal-pickup-time').addEventListener('change', (e) => {
      PORTAL.pickupTime = e.target.value;
      ensureValidSelectedDatesAndTimes();
      syncDateTimeControls();
      updateCartBar();
    });

    document.getElementById('portal-return-time').addEventListener('change', (e) => {
      PORTAL.returnTime = e.target.value;
      updateCartBar();
    });

    document.getElementById('portal-search').addEventListener('input', (e) => {
      PORTAL.searchQuery = e.target.value;
      renderCatalog();
    });
  }

  document.getElementById('portal-notice-text').textContent = noticeText || '';
  document.getElementById('portal-hours-text').textContent = hoursSummary;
  syncDateTimeControls();
  renderCategoriesBar();
  renderCatalog();
  updateCartBar();
  if (window.lucide) window.lucide.createIcons();
}

function syncDateTimeControls() {
  const pLbl = document.getElementById('portal-pickup-date-label');
  const rLbl = document.getElementById('portal-return-date-label');
  const pTimeSel = document.getElementById('portal-pickup-time');
  const rTimeSel = document.getElementById('portal-return-time');
  if (!pLbl || !rLbl || !pTimeSel || !rTimeSel) return;

  pLbl.textContent = formatArabicDate(PORTAL.pickupDate);
  rLbl.textContent = formatArabicDate(PORTAL.returnDate);

  const pSlots = getTimeSlotsForDate(PORTAL.pickupDate, PORTAL.rules);
  pTimeSel.innerHTML = pSlots.length
    ? pSlots.map((s) => `<option value="${s.value}" ${s.value === PORTAL.pickupTime ? 'selected' : ''}>${s.label}</option>`).join('')
    : `<option value="">غير متاح</option>`;

  const minRetTime = PORTAL.returnDate === PORTAL.pickupDate ? PORTAL.pickupTime : null;
  const rSlots = getTimeSlotsForDate(PORTAL.returnDate, PORTAL.rules, minRetTime);
  rTimeSel.innerHTML = rSlots.length
    ? rSlots.map((s) => `<option value="${s.value}" ${s.value === PORTAL.returnTime ? 'selected' : ''}>${s.label}</option>`).join('')
    : `<option value="">غير متاح</option>`;
}

// ===================== تقويم عربي تفاعلي يقفل الأيام المغلقة تماماً =====================
function openCustomCalendarModal({ title, selectedISO, minISO, maxISO, onSelect }) {
  const initialDate = selectedISO || minISO || getTodayISO();
  let [viewYear, viewMonth] = initialDate.split('-').map(Number); // viewMonth: 1..12

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4';

  const monthNames = [
    'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
  ];

  function renderCal() {
    const firstDayJs = new Date(viewYear, viewMonth - 1, 1).getDay(); // 0 Sun..6 Sat
    // ترتيب الأعمدة يبدأ من السبت (6 -> 0, 0 -> 1, 1 -> 2, ..., 5 -> 6)
    const startOffset = (firstDayJs + 1) % 7;
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();

    const cells = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push(`<div></div>`);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${viewYear}-${String(viewMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const openDay = isDateOpen(iso, PORTAL.rules);
      const beforeMin = minISO && iso < minISO;
      const afterMax = maxISO && iso > maxISO;
      const disabled = !openDay || beforeMin || afterMax;
      const isSelected = iso === selectedISO;

      if (disabled) {
        cells.push(`
          <button type="button" disabled title="المركز مغلق في هذا اليوم"
            class="h-10 rounded-xl bg-slate-100 text-slate-300 text-xs font-bold line-through cursor-not-allowed flex items-center justify-center">
            ${day}
          </button>
        `);
      } else {
        cells.push(`
          <button type="button" data-cal-iso="${iso}"
            class="h-10 rounded-xl text-xs font-black transition flex items-center justify-center ${
              isSelected
                ? 'bg-[#0B2A5B] text-white shadow-md ring-2 ring-[#C5D7F5]'
                : 'bg-[#EBF3FF] text-[#0B2A5B] hover:bg-[#2563EB] hover:text-white'
            }">
            ${day}
          </button>
        `);
      }
    }

    const openDayNames = WEEKDAYS_ORDER
      .filter((w) => PORTAL.rules.weeklySchedule[w.day]?.open)
      .map((w) => w.name)
      .join('، ');

    modal.innerHTML = `
      <div class="bg-white rounded-3xl max-w-sm w-full overflow-hidden shadow-2xl border border-[#C5D7F5]">
        <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
          <h3 class="font-black text-sm sm:text-base">${escapeHtml(title)}</h3>
          <button type="button" class="cal-close p-1 rounded-lg hover:bg-white/15">✕</button>
        </div>

        <div class="p-4 space-y-3">
          <div class="flex items-center justify-between">
            <button type="button" id="cal-prev-m" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0B2A5B] text-xs font-black">‹ السابق</button>
            <span class="font-black text-[#0B2A5B] text-sm">${monthNames[viewMonth - 1]} ${viewYear}</span>
            <button type="button" id="cal-next-m" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0B2A5B] text-xs font-black">التالي ›</button>
          </div>

          <div class="grid grid-cols-7 gap-1 text-center text-[11px] font-extrabold text-slate-500 pt-1">
            ${WEEKDAYS_ORDER.map((w) => `<span>${w.short}</span>`).join('')}
          </div>

          <div class="grid grid-cols-7 gap-1.5">
            ${cells.join('')}
          </div>

          <div class="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span class="flex items-center gap-1"><span class="w-3 h-3 rounded bg-[#EBF3FF] border border-[#2563EB]/30 inline-block"></span> متاح (${escapeHtml(openDayNames)})</span>
            <span class="flex items-center gap-1"><span class="w-3 h-3 rounded bg-slate-200 inline-block"></span> مغلق</span>
          </div>
        </div>
      </div>
    `;

    modal.querySelector('.cal-close').onclick = () => modal.remove();
    modal.querySelector('#cal-prev-m').onclick = () => {
      viewMonth--;
      if (viewMonth < 1) { viewMonth = 12; viewYear--; }
      renderCal();
    };
    modal.querySelector('#cal-next-m').onclick = () => {
      viewMonth++;
      if (viewMonth > 12) { viewMonth = 1; viewYear++; }
      renderCal();
    };
    modal.querySelectorAll('[data-cal-iso]').forEach((btn) => {
      btn.onclick = () => {
        onSelect(btn.dataset.calIso);
        modal.remove();
      };
    });
  }

  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
  renderCal();
}

function reconcileCartWithAvailability() {
  let adjusted = false;
  for (const [itemId, qty] of Object.entries(PORTAL.cart)) {
    const item = PORTAL.items.find((x) => x.id === itemId);
    if (!item) { delete PORTAL.cart[itemId]; continue; }
    const avail = calcAvailableQty(item, PORTAL.pickupDate, PORTAL.returnDate, PORTAL.slots);
    if (avail <= 0) {
      delete PORTAL.cart[itemId];
      adjusted = true;
    } else if (qty > avail) {
      PORTAL.cart[itemId] = avail;
      adjusted = true;
    }
  }
  if (adjusted) {
    showToast('تم تحديث الكميات في سلتك لتطابق المتاح في التواريخ المختارة.', 'warning');
  }
}

function renderCategoriesBar() {
  const bar = document.getElementById('portal-cats-bar');
  if (!bar) return;

  const allActive = PORTAL.selectedCatId === 'all';
  bar.innerHTML = `
    <button data-pcat="all" class="px-3.5 py-2 rounded-xl text-xs font-extrabold transition ${allActive ? 'bg-[#0B2A5B] text-white shadow' : 'bg-white border border-slate-200 text-slate-700 hover:border-[#2563EB]'}">
      كل الأقسام (${PORTAL.items.length})
    </button>
    ${PORTAL.categories.map((c) => {
      const cnt = PORTAL.items.filter((it) => it.categoryId === c.id).length;
      if (!cnt) return '';
      const active = PORTAL.selectedCatId === c.id;
      return `
        <button data-pcat="${c.id}" class="px-3.5 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 ${active ? 'bg-[#0B2A5B] text-white shadow' : 'bg-white border border-slate-200 text-slate-700 hover:border-[#2563EB]'}">
          <span class="w-2.5 h-2.5 rounded-full" style="background:${escapeHtml(c.color || '#2563EB')}"></span>
          <span>${escapeHtml(c.name)} (${cnt})</span>
        </button>
      `;
    }).join('')}
  `;

  bar.querySelectorAll('[data-pcat]').forEach((btn) => {
    btn.onclick = () => {
      PORTAL.selectedCatId = btn.dataset.pcat;
      renderCategoriesBar();
      renderCatalog();
    };
  });
}

function renderCatalog() {
  const grid = document.getElementById('portal-catalog');
  if (!grid) return;

  const catMap = Object.fromEntries(PORTAL.categories.map((c) => [c.id, c]));
  const qNorm = normalizeArabic(PORTAL.searchQuery);
  const days = diffDaysInclusive(PORTAL.pickupDate, PORTAL.returnDate);

  const filtered = PORTAL.items.filter((it) => {
    if (PORTAL.selectedCatId !== 'all' && it.categoryId !== PORTAL.selectedCatId) return false;
    if (qNorm) {
      const cfText = PORTAL.customFields.map((cf) => it.customFields?.[cf.key] || '').join(' ');
      const hay = normalizeArabic(
        `${it.name || ''} ${it.code || ''} ${catMap[it.categoryId]?.name || ''} ${it.description || ''} ${(it.tags || []).join(' ')} ${cfText}`
      );
      if (!qNorm.split(' ').every((w) => hay.includes(w))) return false;
    }
    return true;
  });

  if (!filtered.length) {
    grid.innerHTML = `
      <div class="col-span-full bg-white rounded-3xl p-10 text-center border border-slate-200">
        <p class="font-black text-[#0B2A5B]">لا توجد وسائل معروضة حالياً</p>
        <p class="text-xs text-slate-500 mt-1">فور إضافة الوسائل في قسم المحتويات، سيختار الخادم منها ثم يضغط "استكمال بيانات الحجز" لكتابة بياناته.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map((it) => {
    const cat = catMap[it.categoryId];
    const avail = calcAvailableQty(it, PORTAL.pickupDate, PORTAL.returnDate, PORTAL.slots);
    const inCart = Number(PORTAL.cart[it.id] || 0);
    const unitPrice = getUnitPrice(it, MODE, PORTAL.config.pricingMode, days);
    const showPrice = MODE === 'external' ? true : it.showPriceInInternal !== false;

    const cfChips = PORTAL.customFields
      .filter((cf) => it.customFields?.[cf.key])
      .slice(0, 3)
      .map((cf) => `<span class="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[10px] font-bold">${escapeHtml(cf.label)}: ${escapeHtml(it.customFields[cf.key])}</span>`)
      .join('');

    return `
      <div class="bg-white rounded-3xl border ${inCart > 0 ? 'border-[#2563EB] ring-2 ring-[#C5D7F5]' : 'border-slate-200/90'} shadow-xs overflow-hidden flex flex-col transition">
        <div class="relative h-44 bg-[#EBF3FF]/70 overflow-hidden">
          ${it.image
            ? `<img src="${it.image}" alt="${escapeHtml(it.name)}" loading="lazy" class="w-full h-full object-cover" />`
            : `<div class="w-full h-full flex items-center justify-center text-slate-400"><i data-lucide="image" class="w-9 h-9 opacity-40"></i></div>`}
          <span class="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-[#0B2A5B]/90 text-white">${escapeHtml(it.code || '—')}</span>
          ${cat ? `<span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold text-white" style="background:${escapeHtml(cat.color || '#2563EB')}">${escapeHtml(cat.name)}</span>` : ''}
          ${avail <= 0 ? `<div class="absolute inset-0 bg-slate-900/55 flex items-center justify-center"><span class="px-3.5 py-1.5 rounded-xl bg-red-600 text-white text-xs font-black shadow">محجوز بالكامل في هذه الفترة</span></div>` : ''}
        </div>

        <div class="p-4 flex-1 flex flex-col gap-2">
          <div class="flex items-start justify-between gap-2">
            <h3 class="font-black text-[#0B2A5B] text-sm sm:text-base leading-snug">${escapeHtml(it.name)}</h3>
            <span class="shrink-0 px-2 py-0.5 rounded-lg text-[11px] font-extrabold ${avail > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}">
              متاح ${avail}
            </span>
          </div>

          ${it.description ? `<p class="text-xs text-slate-500 line-clamp-2">${escapeHtml(it.description)}</p>` : ''}
          ${cfChips ? `<div class="flex flex-wrap gap-1">${cfChips}</div>` : ''}

          ${showPrice ? `
            <div class="text-xs font-extrabold text-[#2563EB] pt-0.5">
              ${unitPrice > 0
                ? `${unitPrice} جنيه ${MODE === 'internal' && PORTAL.config.pricingMode === 'per_day' ? `(لـ ${days} أيام)` : '(للحجز)'}`
                : (MODE === 'external' ? 'حسب البركة' : 'مجاني / بركة')}
            </div>
          ` : ''}

          <div class="mt-auto pt-3 border-t border-slate-100">
            ${avail <= 0 ? `
              <button disabled class="w-full py-2.5 rounded-xl bg-slate-100 text-slate-400 text-xs font-bold cursor-not-allowed">غير متاح في التواريخ المختارة</button>
            ` : inCart === 0 ? `
              <button data-cart-add="${it.id}" class="w-full py-2.5 rounded-xl bg-[#EBF3FF] hover:bg-[#0B2A5B] text-[#0B2A5B] hover:text-white text-xs font-black transition flex items-center justify-center gap-1.5">
                <i data-lucide="plus-circle" class="w-4 h-4"></i>
                إضافة لطلب الحجز
              </button>
            ` : `
              <div class="flex items-center justify-between bg-[#0B2A5B] text-white rounded-xl p-1">
                <button data-cart-inc="${it.id}" class="w-9 h-8 rounded-lg bg-white/15 hover:bg-white/25 font-black text-base">+</button>
                <span class="text-xs font-black">في الطلب: ${inCart} / ${avail}</span>
                <button data-cart-dec="${it.id}" class="w-9 h-8 rounded-lg bg-white/15 hover:bg-white/25 font-black text-base">−</button>
              </div>
            `}
          </div>
        </div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('[data-cart-add]').forEach((btn) => { btn.onclick = () => changeCartQty(btn.dataset.cartAdd, 1); });
  grid.querySelectorAll('[data-cart-inc]').forEach((btn) => { btn.onclick = () => changeCartQty(btn.dataset.cartInc, 1); });
  grid.querySelectorAll('[data-cart-dec]').forEach((btn) => { btn.onclick = () => changeCartQty(btn.dataset.cartDec, -1); });

  if (window.lucide) window.lucide.createIcons();
}

function changeCartQty(itemId, delta) {
  const item = PORTAL.items.find((x) => x.id === itemId);
  if (!item) return;
  const avail = calcAvailableQty(item, PORTAL.pickupDate, PORTAL.returnDate, PORTAL.slots);
  const next = (PORTAL.cart[itemId] || 0) + delta;
  if (next <= 0) {
    delete PORTAL.cart[itemId];
  } else if (next > avail) {
    showToast(`الحد الأقصى المتاح من "${item.name}" في هذه الفترة هو ${avail} فقط.`, 'warning');
    PORTAL.cart[itemId] = avail;
  } else {
    PORTAL.cart[itemId] = next;
  }
  renderCatalog();
  updateCartBar();
}

function getCartDetailedItems() {
  return Object.entries(PORTAL.cart)
    .map(([id, qty]) => {
      const it = PORTAL.items.find((x) => x.id === id);
      if (!it || qty <= 0) return null;
      return { ...it, itemId: it.id, qty };
    })
    .filter(Boolean);
}

function updateCartBar() {
  const bar = document.getElementById('portal-cart-bar');
  const detailed = getCartDetailedItems();
  if (!detailed.length) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  const totalPieces = detailed.reduce((s, x) => s + x.qty, 0);
  const days = diffDaysInclusive(PORTAL.pickupDate, PORTAL.returnDate);
  const totalAmount = calcCartTotal(detailed, MODE, PORTAL.config.pricingMode, days);

  document.getElementById('portal-cart-count').textContent =
    `${detailed.length} أصناف (${totalPieces} قطعة) — ${formatArabicDate(PORTAL.pickupDate)} (${formatArabicTime(PORTAL.pickupTime)})`;
  document.getElementById('portal-cart-total').textContent =
    totalAmount > 0 ? `الإجمالي التقديري: ${totalAmount} جنيه` : 'بدون رسوم ثابتة / حسب البركة';
}

// ===================== نافذة تسجيل بيانات الخادم وإتمام الحجز =====================
function openCheckoutModal() {
  const detailed = getCartDetailedItems();
  if (!detailed.length) return;

  const days = diffDaysInclusive(PORTAL.pickupDate, PORTAL.returnDate);
  const totalAmount = calcCartTotal(detailed, MODE, PORTAL.config.pricingMode, days);
  const services = Array.isArray(PORTAL.rules.internalServices) && PORTAL.rules.internalServices.length
    ? PORTAL.rules.internalServices
    : DEFAULT_BOOKING_RULES.internalServices;
  const portalTerms = (MODE === 'external' ? PORTAL.rules.termsExternal : PORTAL.rules.termsInternal) || '';
  const termsLines = portalTerms.split('\n').filter(Boolean);

  let idCardDataUrl = '';
  let idAiResult = null;

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[93vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">تسجيل بياناتك وتأكيد الحجز</h3>
          <p class="text-[11px] text-[#C5D7F5]">
            الاستلام: ${formatArabicDate(PORTAL.pickupDate)} الساعة ${formatArabicTime(PORTAL.pickupTime)} •
            الإرجاع: ${formatArabicDate(PORTAL.returnDate)} الساعة ${formatArabicTime(PORTAL.returnTime)}
          </p>
        </div>
        <button class="co-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <form id="checkout-form" class="p-5 overflow-y-auto space-y-4 flex-1">
        <!-- ملخص الأصناف -->
        <div class="bg-[#EBF3FF]/60 border border-[#C5D7F5] rounded-2xl p-3.5 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-black text-[#0B2A5B]">العناصر المختارة (${detailed.length})</span>
            ${totalAmount > 0 ? `<span class="text-xs font-black text-[#2563EB]">الإجمالي: ${totalAmount} جنيه</span>` : ''}
          </div>
          <div class="divide-y divide-[#C5D7F5]/60 text-xs">
            ${detailed.map((ci) => `
              <div class="py-1.5 flex items-center justify-between gap-2">
                <span class="font-bold text-[#0B2A5B]">${escapeHtml(ci.name)} <span class="text-slate-400">(${escapeHtml(ci.code || '')})</span></span>
                <span class="font-black text-[#2563EB] shrink-0">× ${ci.qty}</span>
              </div>
            `).join('')}
          </div>
        </div>

        <!-- بيانات مقدم الطلب -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">الاسم ثلاثي باللغة العربية *</label>
            <input id="co-name" type="text" required placeholder="مثال: مينا جرجس عياد"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:border-[#2563EB] outline-none text-sm font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">رقم الموبايل (واتساب) *</label>
            <input id="co-phone" type="tel" required placeholder="01xxxxxxxxx"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:border-[#2563EB] outline-none text-sm font-bold" />
          </div>
        </div>

        ${MODE === 'internal' ? `
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">الخدمة / الأسرة / المرحلة *</label>
              <select id="co-service" required class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-bold">
                <option value="">اختر الخدمة...</option>
                ${services.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">اسم الدرس أو المناسبة (اختياري)</label>
              <input id="co-purpose" type="text" placeholder="مثال: درس داود وجليات / حفلة العيد"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold" />
            </div>
          </div>
        ` : `
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">اسم الكنيسة والمنطقة *</label>
              <input id="co-church" type="text" required placeholder="مثال: كنيسة مارمينا - شبرا الخيمة"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">اسم أبونا الكاهن أو أمين الخدمة + رقمه</label>
              <input id="co-priest" type="text" placeholder="اختياري لتسريع الموافقة"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold" />
            </div>
          </div>

          <div class="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <label class="text-xs font-black text-amber-950 flex items-center gap-1.5">
                <i data-lucide="id-card" class="w-4 h-4 text-amber-700"></i>
                صورة البطاقة الشخصية (الوجه الأمامي — مطلوبة) *
              </label>
              <span class="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">محمية ومشفرة للمسؤول فقط</span>
            </div>
            <div class="flex flex-col sm:flex-row items-center gap-3">
              <div id="co-id-preview" class="w-36 h-24 rounded-xl bg-white border border-amber-200 overflow-hidden flex items-center justify-center shrink-0 text-slate-400">
                <i data-lucide="camera" class="w-7 h-7 opacity-50"></i>
              </div>
              <div class="flex-1 space-y-1.5 text-center sm:text-right">
                <label class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-extrabold cursor-pointer transition">
                  <i data-lucide="upload" class="w-3.5 h-3.5"></i>
                  تصوير أو رفع البطاقة
                  <input id="co-id-input" type="file" accept="image/*" class="hidden" />
                </label>
                <p id="co-id-status" class="text-[11px] font-bold text-slate-600">تأكد من وضوح الاسم والصورة داخل البطاقة.</p>
              </div>
            </div>
          </div>
        `}

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">ملاحظات إضافية (اختياري)</label>
          <textarea id="co-notes" rows="2" placeholder="أي تفاصيل إضافية..."
            class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"></textarea>
        </div>

        <!-- عرض الشروط الخاصة بهذا اللينك تحديداً قبل الموافقة -->
        ${termsLines.length ? `
          <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-1.5 text-[11px] text-slate-700">
            <p class="font-black text-[#0B2A5B]">شروط حجز ${MODE === 'external' ? 'الكنائس الخارجية' : 'كنيستنا'}:</p>
            <ul class="list-disc pr-4 space-y-1">
              ${termsLines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}
            </ul>
          </div>
        ` : ''}

        <label class="flex items-start gap-2.5 bg-[#EBF3FF]/50 p-3 rounded-2xl border border-[#C5D7F5] cursor-pointer text-xs font-bold text-[#0B2A5B]">
          <input id="co-agree" type="checkbox" required class="w-4 h-4 mt-0.5 shrink-0" />
          <span>قرأت وأوافق على جميع الشروط المذكورة أعلاه وأتعهد بالالتزام بموعد الاستلام والإرجاع.</span>
        </label>
      </form>

      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" class="co-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs sm:text-sm font-bold">رجوع</button>
        <button type="submit" form="checkout-form" id="co-submit-btn" class="px-6 py-2.5 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs sm:text-sm font-black shadow">
          إرسال طلب الحجز
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  if (window.lucide) window.lucide.createIcons();

  modal.querySelectorAll('.co-close').forEach((b) => (b.onclick = () => modal.remove()));

  const idInput = modal.querySelector('#co-id-input');
  if (idInput) {
    idInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const statusEl = modal.querySelector('#co-id-status');
      const previewEl = modal.querySelector('#co-id-preview');
      statusEl.className = 'text-[11px] font-bold text-[#2563EB]';
      statusEl.textContent = 'جاري ضغط الصورة والتحقق من وضوحها...';

      try {
        const res = await compressImageFile(file, 900, 0.78);
        idCardDataUrl = res.dataUrl;
        previewEl.innerHTML = `<img src="${idCardDataUrl}" class="w-full h-full object-cover" />`;

        if (PORTAL.config.aiEnabled !== false) {
          const expectedName = modal.querySelector('#co-name').value.trim();
          idAiResult = await verifyNationalIdImage(idCardDataUrl, expectedName);
          if (idAiResult.checked) {
            if (idAiResult.isValidId && idAiResult.isClear) {
              statusEl.className = 'text-[11px] font-bold text-emerald-700';
              statusEl.textContent = `✓ صورة البطاقة واضحة (${formatBytes(res.finalBytes)}) ${idAiResult.note ? '— ' + idAiResult.note : ''}`;
            } else {
              statusEl.className = 'text-[11px] font-bold text-amber-700';
              statusEl.textContent = `⚠ تنبيه: ${idAiResult.note || 'الصورة غير واضحة بما يكفي، يُفضل إعادة التصوير بوضوح.'}`;
            }
          } else {
            statusEl.className = 'text-[11px] font-bold text-emerald-700';
            statusEl.textContent = `تم تجهيز الصورة (${formatBytes(res.finalBytes)}) — ${idAiResult.note}`;
          }
        } else {
          statusEl.className = 'text-[11px] font-bold text-emerald-700';
          statusEl.textContent = `تم رفع وضغط الصورة (${formatBytes(res.finalBytes)}) بنجاح.`;
        }
      } catch (err) {
        statusEl.className = 'text-[11px] font-bold text-red-600';
        statusEl.textContent = err.message || 'تعذر قراءة الصورة.';
      }
    });
  }

  modal.querySelector('#checkout-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;

    const name = modal.querySelector('#co-name').value.trim().replace(/\s+/g, ' ');
    const phone = normalizeDigits(modal.querySelector('#co-phone').value);

    if (!isValidArabicTripleName(name)) {
      showToast('برجاء كتابة الاسم ثلاثي باللغة العربية فقط.', 'error');
      return;
    }
    if (!isValidEgyptianPhone(phone)) {
      showToast('رقم الموبايل غير صحيح (11 رقماً ويبدأ بـ 010 أو 011 أو 012 أو 015).', 'error');
      return;
    }
    if (!isDateOpen(PORTAL.pickupDate, PORTAL.rules) || !isDateOpen(PORTAL.returnDate, PORTAL.rules)) {
      showToast('يجب اختيار أيام مفتوحة فقط من أيام عمل المركز.', 'error');
      return;
    }
    if (MODE === 'external' && !idCardDataUrl) {
      showToast('يجب رفع صورة البطاقة الشخصية لإتمام حجز الكنائس الخارجية.', 'error');
      return;
    }

    for (const ci of detailed) {
      const avail = calcAvailableQty(ci, PORTAL.pickupDate, PORTAL.returnDate, PORTAL.slots);
      if (ci.qty > avail) {
        showToast(`عذراً، الكمية المتاحة من "${ci.name}" أصبحت ${avail} فقط في هذه التواريخ.`, 'error');
        reconcileCartWithAvailability();
        renderCatalog();
        updateCartBar();
        modal.remove();
        return;
      }
    }

    const submitBtn = modal.querySelector('#co-submit-btn');
    submitBtn.disabled = true;
    submitBtn.textContent = 'جاري حفظ الطلب...';

    try {
      const code = generateBookingCode();
      const status = PORTAL.config.autoApproveBookings ? 'approved' : 'pending';
      const bookingRef = doc(collection(db, 'bookings'));
      const slotRef = doc(db, 'bookingSlots', bookingRef.id);

      const itemsPayload = detailed.map((ci) => ({
        itemId: ci.id,
        code: ci.code || '',
        name: ci.name,
        qty: ci.qty,
        unitPrice: getUnitPrice(ci, MODE, PORTAL.config.pricingMode, days)
      }));

      const bookingDoc = {
        code,
        type: MODE,
        status,
        pickupDate: PORTAL.pickupDate,
        pickupTime: PORTAL.pickupTime,
        returnDate: PORTAL.returnDate,
        returnTime: PORTAL.returnTime,
        days,
        requesterName: name,
        requesterPhone: phone,
        serviceName: MODE === 'internal' ? modal.querySelector('#co-service').value : '',
        purpose: MODE === 'internal' ? modal.querySelector('#co-purpose').value.trim() : '',
        churchName: MODE === 'external' ? modal.querySelector('#co-church').value.trim() : 'كنيستنا',
        priestInfo: MODE === 'external' ? modal.querySelector('#co-priest').value.trim() : '',
        notes: modal.querySelector('#co-notes').value.trim(),
        hasIdImage: MODE === 'external',
        idAiSummary: idAiResult || null,
        items: itemsPayload,
        estimatedTotal: totalAmount,
        paidAmount: 0,
        adminNote: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };

      const slotDoc = {
        bookingId: bookingRef.id,
        code,
        type: MODE,
        status,
        pickupDate: PORTAL.pickupDate,
        pickupTime: PORTAL.pickupTime,
        returnDate: PORTAL.returnDate,
        returnTime: PORTAL.returnTime,
        items: itemsPayload.map((x) => ({ itemId: x.itemId, name: x.name, qty: x.qty })),
        adminNote: '',
        updatedAt: serverTimestamp()
      };

      const batch = writeBatch(db);
      batch.set(bookingRef, bookingDoc);
      batch.set(slotRef, slotDoc);

      if (MODE === 'external') {
        batch.set(doc(db, 'bookingIds', bookingRef.id), {
          bookingId: bookingRef.id,
          code,
          idImage: idCardDataUrl,
          aiVerification: idAiResult || { checked: false },
          createdAt: serverTimestamp()
        });
      }

      await batch.commit();

      PORTAL.cart = {};
      renderCatalog();
      updateCartBar();
      modal.remove();
      openSuccessModal(bookingDoc);
    } catch (err) {
      console.error(err);
      showToast('حدث خطأ أثناء إرسال الطلب، تأكد من الاتصال بالإنترنت وحاول مجدداً.', 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'إرسال طلب الحجز';
    }
  };
}

function openSuccessModal(booking) {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4';

  const statusText = booking.status === 'approved'
    ? 'تم تأكيد حجزك تلقائياً!'
    : 'تم استلام طلبك وهو الآن قيد مراجعة مسؤول المركز.';

  const waMsg = `سلام ونعمة، قمت بعمل طلب حجز في مركز أم النور:\nكود الحجز: ${booking.code}\nالاسم: ${booking.requesterName}\nالاستلام: ${booking.pickupDate} الساعة ${formatArabicTime(booking.pickupTime)}\nالإرجاع: ${booking.returnDate} الساعة ${formatArabicTime(booking.returnTime)}\nعدد الأصناف: ${booking.items.length}`;
  const waUrl = PORTAL.rules.whatsappNumber ? buildWhatsAppUrl(PORTAL.rules.whatsappNumber, waMsg) : '';

  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full p-6 text-center shadow-2xl border border-[#C5D7F5] space-y-4">
      <div class="w-16 h-16 mx-auto rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
        <i data-lucide="check-circle-2" class="w-9 h-9"></i>
      </div>
      <div>
        <h3 class="text-xl font-black text-[#0B2A5B]">تم تسجيل الطلب بنجاح</h3>
        <p class="text-xs text-slate-600 mt-1">${statusText}</p>
      </div>

      <div class="bg-[#EBF3FF] border-2 border-dashed border-[#2563EB] rounded-2xl p-4">
        <p class="text-[11px] font-bold text-slate-500">كود متابعة الحجز (احتفظ به)</p>
        <p class="text-3xl font-black text-[#0B2A5B] tracking-wider mt-1">${escapeHtml(booking.code)}</p>
        <button id="suc-copy-code" class="mt-2 px-3 py-1 rounded-lg bg-white text-[#2563EB] text-xs font-extrabold border border-[#C5D7F5]">نسخ الكود</button>
      </div>

      <div class="text-xs text-right bg-slate-50 rounded-2xl p-3.5 space-y-1 border border-slate-200">
        <p><strong>الاستلام:</strong> ${formatArabicDate(booking.pickupDate)} — الساعة ${formatArabicTime(booking.pickupTime)}</p>
        <p><strong>الإرجاع:</strong> ${formatArabicDate(booking.returnDate)} — الساعة ${formatArabicTime(booking.returnTime)}</p>
        ${booking.estimatedTotal > 0 ? `<p><strong>الإجمالي التقديري:</strong> ${booking.estimatedTotal} جنيه</p>` : ''}
      </div>

      <div class="flex flex-col gap-2">
        ${waUrl ? `
          <a href="${waUrl}" target="_blank" rel="noopener" class="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2">
            <i data-lucide="message-circle" class="w-4 h-4"></i>
            إرسال الكود لواتساب المركز للمتابعة السريعة
          </a>
        ` : ''}
        <button id="suc-close" class="w-full py-2.5 rounded-xl bg-[#0B2A5B] text-white text-xs font-extrabold">حسناً</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  if (window.lucide) window.lucide.createIcons();

  modal.querySelector('#suc-copy-code').onclick = () => {
    navigator.clipboard?.writeText(booking.code);
    showToast('تم نسخ كود الحجز!', 'success');
  };
  modal.querySelector('#suc-close').onclick = () => modal.remove();
}

// ===================== متابعة حالة الحجز بالكود =====================
function openTrackModal() {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <h3 class="font-black text-base">متابعة حالة الحجز</h3>
        <button class="tr-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <div class="p-5 space-y-4">
        <form id="track-form" class="flex gap-2">
          <input id="track-code-input" type="text" required placeholder="اكتب كود الحجز (مثال: ON-4821)"
            class="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-black uppercase" />
          <button type="submit" class="px-4 py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-extrabold">بحث</button>
        </form>
        <div id="track-result"></div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('.tr-close').onclick = () => modal.remove();

  modal.querySelector('#track-form').onsubmit = async (e) => {
    e.preventDefault();
    const raw = normalizeDigits(modal.querySelector('#track-code-input').value).trim().toUpperCase();
    const code = raw.startsWith('ON-') ? raw : `ON-${raw.replace(/[^0-9]/g, '')}`;
    const resEl = modal.querySelector('#track-result');
    resEl.innerHTML = `<p class="text-center text-xs text-slate-400 py-4">جاري البحث...</p>`;

    try {
      const snap = await getDocs(query(collection(db, 'bookingSlots'), where('code', '==', code)));
      if (snap.empty) {
        resEl.innerHTML = `<div class="bg-red-50 text-red-700 p-4 rounded-2xl text-xs font-bold text-center">لم يتم العثور على حجز بهذا الكود (${escapeHtml(code)}).</div>`;
        return;
      }
      const d = snap.docs[0].data();
      const meta = BOOKING_STATUS_META[d.status] || BOOKING_STATUS_META.pending;
      resEl.innerHTML = `
        <div class="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2.5 text-xs">
          <div class="flex items-center justify-between">
            <span class="font-black text-[#0B2A5B] text-base">${escapeHtml(d.code)}</span>
            <span class="px-2.5 py-1 rounded-full border font-extrabold ${meta.badgeClass}">${meta.label}</span>
          </div>
          <p><strong>الاستلام:</strong> ${formatArabicDate(d.pickupDate)} ${d.pickupTime ? `(${formatArabicTime(d.pickupTime)})` : ''}</p>
          <p><strong>الإرجاع:</strong> ${formatArabicDate(d.returnDate)} ${d.returnTime ? `(${formatArabicTime(d.returnTime)})` : ''}</p>
          <div class="border-t border-slate-200 pt-2 space-y-1">
            <p class="font-extrabold text-[#0B2A5B]">الأصناف المطلوبة:</p>
            ${(d.items || []).map((x) => `<p>• ${escapeHtml(x.name)} (× ${x.qty})</p>`).join('')}
          </div>
          ${d.adminNote ? `<div class="bg-[#EBF3FF] text-[#0B2A5B] p-2.5 rounded-xl font-bold">ملاحظة المركز: ${escapeHtml(d.adminNote)}</div>` : ''}
        </div>
      `;
    } catch {
      resEl.innerHTML = `<div class="bg-red-50 text-red-700 p-3 rounded-xl text-xs font-bold text-center">حدث خطأ أثناء البحث.</div>`;
    }
  };
}

function openRulesModal() {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4';
  const portalTerms = (MODE === 'external' ? PORTAL.rules.termsExternal : PORTAL.rules.termsInternal) || '';
  const termsLines = portalTerms.split('\n').filter(Boolean);
  const openRows = WEEKDAYS_ORDER.filter((w) => PORTAL.rules.weeklySchedule[w.day]?.open);

  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <h3 class="font-black text-base">مواعيد العمل وشروط حجز ${MODE === 'external' ? 'الكنائس الخارجية' : 'كنيستنا'}</h3>
        <button class="rl-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <div class="p-5 space-y-4 text-xs sm:text-sm text-slate-700 leading-relaxed">
        <div class="bg-[#EBF3FF] p-3.5 rounded-2xl border border-[#C5D7F5] space-y-1.5">
          <strong class="block text-[#0B2A5B]">أيام وساعات عمل المركز:</strong>
          ${openRows.map((w) => {
            const cfg = PORTAL.rules.weeklySchedule[w.day];
            return `<div class="flex justify-between text-xs font-bold"><span>• ${w.name}</span><span class="text-[#0B2A5B]">${formatArabicTime(cfg.from)} — ${formatArabicTime(cfg.to)}</span></div>`;
          }).join('')}
          ${PORTAL.rules.workingHoursNote ? `<p class="text-[11px] text-slate-600 pt-1">${escapeHtml(PORTAL.rules.workingHoursNote)}</p>` : ''}
        </div>
        <div>
          <strong class="block text-[#0B2A5B] mb-2">تعليمات وشروط الاستعارة (${MODE === 'external' ? 'للكنائس التانية' : 'لخدام كنيستنا'}):</strong>
          <ul class="space-y-1.5 list-disc pr-5">
            ${termsLines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}
          </ul>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('.rl-close')) modal.remove(); });
}

function openPortalPrepModal() {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-gradient-to-l from-[#0B2A5B] to-indigo-700 text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">مساعد التحضير الذكي</h3>
          <p class="text-[11px] text-indigo-100">اكتب موضوع درسك وسنرشح لك المتاح في التواريخ اللي اخترتها لتضيفه لسلتك فوراً</p>
        </div>
        <button class="pai-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <div class="p-5 overflow-y-auto space-y-4 flex-1">
        <form id="pai-form" class="flex gap-2">
          <input id="pai-input" type="text" required placeholder="مثال: درس عن الصدق لرابعة ابتدائي، أو قصة نوح..."
            class="flex-1 px-4 py-3 rounded-2xl border border-slate-200 text-sm font-semibold outline-none" />
          <button type="submit" id="pai-btn" class="px-5 py-3 rounded-2xl bg-indigo-600 text-white text-xs font-extrabold shrink-0">اقترح</button>
        </form>
        <div id="pai-results" class="space-y-2.5 text-xs text-slate-400 text-center py-6">اكتب موضوع درسك واضغط "اقترح" ✨</div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('.pai-close').onclick = () => modal.remove();

  modal.querySelector('#pai-form').onsubmit = async (e) => {
    e.preventDefault();
    const prompt = modal.querySelector('#pai-input').value.trim();
    const btn = modal.querySelector('#pai-btn');
    const out = modal.querySelector('#pai-results');
    btn.disabled = true;
    btn.textContent = '...';
    out.innerHTML = `<p class="text-indigo-600 font-bold py-6 animate-pulse">جاري ترشيح الوسائل المناسبة...</p>`;

    const catMap = Object.fromEntries(PORTAL.categories.map((c) => [c.id, c.name]));
    const compact = PORTAL.items.map((it) => ({
      id: it.id,
      code: it.code,
      name: it.name,
      category: catMap[it.categoryId] || '',
      description: it.description || '',
      tags: it.tags || [],
      availableQty: calcAvailableQty(it, PORTAL.pickupDate, PORTAL.returnDate, PORTAL.slots)
    }));

    const res = await askPrepAssistant(prompt, compact);
    const byId = Object.fromEntries(PORTAL.items.map((x) => [x.id, x]));

    out.innerHTML = `
      ${res.advice ? `<div class="bg-indigo-50 border border-indigo-200 rounded-2xl p-3.5 text-right text-indigo-950 text-xs leading-relaxed"><strong class="block text-indigo-700 mb-1">💡 فكرة للدرس:</strong>${escapeHtml(res.advice)}</div>` : ''}
      ${(res.recommended || []).map((r) => {
        const it = byId[r.id];
        if (!it) return '';
        const avail = calcAvailableQty(it, PORTAL.pickupDate, PORTAL.returnDate, PORTAL.slots);
        return `
          <div class="flex items-center justify-between gap-3 p-3 rounded-2xl border border-slate-200 bg-slate-50 text-right">
            <div class="min-w-0 flex-1">
              <p class="font-black text-[#0B2A5B] text-sm truncate">${escapeHtml(it.name)}</p>
              <p class="text-xs text-slate-600 mt-0.5">${escapeHtml(r.reason || '')}</p>
            </div>
            ${avail > 0
              ? `<button data-pai-add="${it.id}" class="px-3 py-2 rounded-xl bg-[#0B2A5B] text-white text-[11px] font-extrabold shrink-0">+ أضف للسلة</button>`
              : `<span class="text-[11px] text-red-600 font-bold shrink-0">محجوز</span>`}
          </div>
        `;
      }).join('')}
    `;

    out.querySelectorAll('[data-pai-add]').forEach((b) => {
      b.onclick = () => {
        changeCartQty(b.dataset.paiAdd, 1);
        b.textContent = '✓ تمت الإضافة';
        b.className = 'px-3 py-2 rounded-xl bg-emerald-600 text-white text-[11px] font-extrabold shrink-0';
      };
    });

    btn.disabled = false;
    btn.textContent = 'اقترح';
  };
}

function renderStatusBox(icon, title, desc) {
  return `
    <div class="bg-white rounded-3xl p-10 text-center shadow-sm border border-[#C5D7F5] max-w-lg mx-auto mt-10">
      <div class="w-16 h-16 mx-auto mb-4 rounded-2xl bg-[#EBF3FF] text-[#0B2A5B] flex items-center justify-center">
        <i data-lucide="${icon}" class="w-8 h-8"></i>
      </div>
      <h2 class="text-xl font-black text-[#0B2A5B] mb-2">${title}</h2>
      <p class="text-sm text-slate-600 leading-relaxed">${desc}</p>
    </div>
  `;
}

initPortal();
