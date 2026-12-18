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
  hashPhoneForTracking,
  getImagesList,
  calcImagesChars,
  mountMultiImageUploader,
  openGalleryLightbox,
  requireOnline,
  showToast
} from "./state.js";
import {
  DEFAULT_BOOKING_RULES,
  WEEKDAYS_ORDER,
  BOOKING_STATUS_META,
  ACTIVE_BOOKING_STATUSES,
  PRODUCTION_STAGES,
  PRODUCTION_FINAL_META,
  mergeBookingRules,
  getModeRuleSet,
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
import { reportSystemNote, attachGlobalErrorReporter } from "./system-notes.js";

const PORTAL_SOURCE = (window.BOOKING_PORTAL_MODE === 'external' ? 'book_external' : 'book_internal');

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
  cart: {},        // itemId -> qty
  customItems: [], // [{ id, name, qty, description, image }]
  loaded: { cfg: false, rules: false, items: false, slots: false }
};

function isCustomItemsAllowed() {
  return MODE === 'external'
    ? PORTAL.rules.allowCustomItemsExternal !== false
    : PORTAL.rules.allowCustomItemsInternal !== false;
}

function isLeaderRequired() {
  return MODE === 'external'
    ? PORTAL.rules.requireLeaderExternal !== false
    : PORTAL.rules.requireLeaderInternal !== false;
}

function ensureValidSelectedDatesAndTimes() {
  const today = getTodayISO();
  const ms = getModeRuleSet(PORTAL.rules, MODE);

  if (!PORTAL.pickupDate || PORTAL.pickupDate < today || !isDateOpen(PORTAL.pickupDate, PORTAL.rules, MODE)) {
    PORTAL.pickupDate = findNextOpenDate(today, PORTAL.rules, MODE);
  }

  const maxDays = Number(ms.maxBookingDays || 0);
  const maxReturnISO = maxDays > 0 && PORTAL.pickupDate ? addDaysISO(PORTAL.pickupDate, maxDays - 1) : '';

  if (
    !PORTAL.returnDate ||
    PORTAL.returnDate < PORTAL.pickupDate ||
    !isDateOpen(PORTAL.returnDate, PORTAL.rules, MODE) ||
    (maxReturnISO && PORTAL.returnDate > maxReturnISO)
  ) {
    const nextAfterPickup = PORTAL.pickupDate ? findNextOpenDate(addDaysISO(PORTAL.pickupDate, 1), PORTAL.rules, MODE) : '';
    if (nextAfterPickup && (!maxReturnISO || nextAfterPickup <= maxReturnISO)) {
      PORTAL.returnDate = nextAfterPickup;
    } else {
      PORTAL.returnDate = PORTAL.pickupDate;
    }
  }

  const pickupSlots = getTimeSlotsForDate(PORTAL.pickupDate, PORTAL.rules, MODE);
  if (!pickupSlots.some((s) => s.value === PORTAL.pickupTime)) {
    PORTAL.pickupTime = pickupSlots[0]?.value || '';
  }

  const minRetTime = PORTAL.returnDate === PORTAL.pickupDate ? PORTAL.pickupTime : null;
  const returnSlots = getTimeSlotsForDate(PORTAL.returnDate, PORTAL.rules, MODE, minRetTime);
  if (!returnSlots.some((s) => s.value === PORTAL.returnTime)) {
    PORTAL.returnTime = returnSlots[returnSlots.length > 1 ? 1 : 0]?.value || returnSlots[0]?.value || '';
  }
}

function initPortal() {
  attachGlobalErrorReporter(PORTAL_SOURCE);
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
      const showAi = PORTAL.config.aiEnabled !== false;
      aiBtn.classList.toggle('hidden', !showAi);
      aiBtn.classList.toggle('flex', showAi);
    }
    renderPortal();
  }, (err) => { reportSystemNote({ source: PORTAL_SOURCE, severity: 'warning', category: 'read', title: 'تعذر قراءة إعدادات النظام في بوابة الحجز', details: err?.message || err?.code || '', fingerprint: `read_cfg_${PORTAL_SOURCE}` }); PORTAL.loaded.cfg = true; renderPortal(); });

  onSnapshot(doc(db, 'system', 'bookingRules'), (snap) => {
    PORTAL.rules = mergeBookingRules(snap.exists() ? snap.data() : {});
    PORTAL.loaded.rules = true;
    ensureValidSelectedDatesAndTimes();
    renderPortal();
  }, (err) => {
    reportSystemNote({ source: PORTAL_SOURCE, severity: 'warning', category: 'read', title: 'تعذر قراءة قواعد ومواعيد الحجز', details: err?.message || err?.code || '', fingerprint: `read_rules_${PORTAL_SOURCE}` });
    PORTAL.loaded.rules = true;
    ensureValidSelectedDatesAndTimes();
    renderPortal();
  });

  onSnapshot(doc(db, 'system', 'inventorySchema'), (snap) => {
    PORTAL.customFields = snap.exists()
      ? (snap.data().customFields || []).filter((cf) => cf.showInBooking !== false)
      : [];
    renderCatalog();
  }, (err) => { reportSystemNote({ source: PORTAL_SOURCE, severity: 'warning', category: 'read', title: 'تعذر قراءة الخانات المخصصة', details: err?.message || err?.code || '', fingerprint: `read_schema_${PORTAL_SOURCE}` }); });

  onSnapshot(collection(db, 'categories'), (snap) => {
    PORTAL.categories = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
    renderCategoriesBar();
    renderCatalog();
  }, (err) => { reportSystemNote({ source: PORTAL_SOURCE, severity: 'warning', category: 'read', title: 'تعذر قراءة الأقسام في بوابة الحجز', details: err?.message || err?.code || '', fingerprint: `read_cats_${PORTAL_SOURCE}` }); });

  onSnapshot(collection(db, 'inventory'), (snap) => {
    PORTAL.items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((it) => (MODE === 'external' ? it.visibleInExternal !== false : it.visibleInInternal !== false))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
    PORTAL.loaded.items = true;
    renderPortal();
  }, (err) => { reportSystemNote({ source: PORTAL_SOURCE, severity: 'error', category: 'read', title: 'تعذر تحميل العناصر في بوابة الحجز', details: err?.message || err?.code || '', fingerprint: `read_inv_${PORTAL_SOURCE}` }); PORTAL.loaded.items = true; renderPortal(); });

  onSnapshot(collection(db, 'bookingSlots'), (snap) => {
    PORTAL.slots = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    PORTAL.loaded.slots = true;
    reconcileCartWithAvailability();
    renderCatalog();
    updateCartBar();
  }, (err) => { reportSystemNote({ source: PORTAL_SOURCE, severity: 'error', category: 'read', title: 'تعذر قراءة المواعيد المحجوزة في بوابة الحجز', details: err?.message || err?.code || '', fingerprint: `read_slots_${PORTAL_SOURCE}` }); PORTAL.loaded.slots = true; renderPortal(); });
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
      'تم إغلاق بوابة الحجز مؤقتاً بواسطة إدارة المركز. يمكنك متابعة حالة حجوزاتك السابقة من الزر بالأعلى.'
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
  const hoursSummary = formatScheduleSummary(PORTAL.rules, MODE);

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
          <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-[#EBF3FF] text-[#0B2A5B] w-fit">
            <i data-lucide="sparkles" class="w-3.5 h-3.5"></i>
            حجز وسائل الإيضاح — مركز أم النور
          </span>
          <button id="portal-btn-rules" class="text-xs font-extrabold text-[#2563EB] hover:underline flex items-center gap-1 w-fit">
            <i data-lucide="info" class="w-3.5 h-3.5"></i>
            مواعيد العمل وشروط الحجز
          </button>
        </div>
        <p id="portal-notice-text" class="text-xs sm:text-sm text-slate-700 leading-relaxed font-semibold"></p>
        <div class="bg-slate-50 rounded-2xl px-3.5 py-2.5 text-xs text-slate-600 flex items-start gap-2 border border-slate-200/70">
          <i data-lucide="clock" class="w-4 h-4 text-[#0B2A5B] shrink-0 mt-0.5"></i>
          <div><strong class="text-[#0B2A5B]">أيام وساعات عمل المركز:</strong> <span id="portal-hours-text"></span></div>
        </div>
      </div>

      <!-- الخطوة 1: اختيار تاريخ ووقت الاستلام والإرجاع -->
      <div id="portal-dates-card" class="bg-gradient-to-l from-[#0B2A5B] to-[#174082] text-white rounded-3xl p-4 sm:p-5 shadow-lg space-y-3.5">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <h2 class="text-sm sm:text-base font-black flex items-center gap-2">
            <i data-lucide="calendar-clock" class="w-5 h-5 text-[#C5D7F5]"></i>
            1. حدد يوم ووقت الاستلام والإرجاع
          </h2>
          <span class="text-[11px] text-[#C5D7F5] font-bold">الأيام التي يكون فيها المركز مغلقاً مقفولة تلقائياً</span>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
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

      <!-- طلب وسيلة غير موجودة (تجهيز وسيلة جديدة) -->
      <div id="portal-custom-banner" class="hidden bg-gradient-to-l from-indigo-50 to-white rounded-3xl p-4 border border-indigo-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="flex items-start gap-3">
          <div class="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <i data-lucide="hammer" class="w-5 h-5"></i>
          </div>
          <div>
            <p class="text-xs sm:text-sm font-black text-[#0B2A5B]">لم تجد الوسيلة التي تحتاجها؟</p>
            <p class="text-[11px] text-slate-600 font-semibold">يمكنك كتابة طلب لتجهيز وسيلة جديدة (مع إمكانية إرفاق صورة تصورية اختيارية) ليراجعها المسؤول.</p>
          </div>
        </div>
        <button type="button" id="portal-btn-custom-aid" class="px-4 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow flex items-center justify-center gap-1.5 shrink-0 transition">
          <i data-lucide="plus-circle" class="w-4 h-4"></i>
          <span>طلب وسيلة غير موجودة</span>
          <span id="portal-custom-count-pill" class="hidden px-2 py-0.5 rounded-full bg-white text-indigo-700 text-[10px] font-black">0</span>
        </button>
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
    document.getElementById('portal-btn-custom-aid').onclick = openCustomAidModal;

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
      const maxDays = Number(getModeRuleSet(PORTAL.rules, MODE).maxBookingDays || 0);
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

  const customBanner = document.getElementById('portal-custom-banner');
  if (customBanner) {
    const allowed = isCustomItemsAllowed();
    customBanner.classList.toggle('hidden', !allowed);
    if (!allowed && PORTAL.customItems.length) {
      PORTAL.customItems = [];
    }
    syncCustomCountPill();
  }

  syncDateTimeControls();
  renderCategoriesBar();
  renderCatalog();
  updateCartBar();
  if (window.lucide) window.lucide.createIcons();
}

function syncCustomCountPill() {
  const pill = document.getElementById('portal-custom-count-pill');
  if (!pill) return;
  pill.textContent = PORTAL.customItems.length;
  pill.classList.toggle('hidden', PORTAL.customItems.length === 0);
}

// ===================== نافذة طلب وسيلة غير موجودة (مع صورة تصورية اختيارية بالكاميرا أو المعرض) =====================
function openCustomAidModal() {
  let draftImages = [];
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';

  function getOtherCustomImagesChars() {
    return PORTAL.customItems.reduce((sum, ci) => sum + calcImagesChars(getImagesList(ci)), 0);
  }

  function renderInner() {
    modal.innerHTML = `
      <div class="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-indigo-200">
        <div class="px-5 py-4 bg-indigo-700 text-white flex items-center justify-between">
          <div>
            <h3 class="font-black text-base">طلب تجهيز وسيلة غير موجودة</h3>
            <p class="text-[11px] text-indigo-100">اكتب تفاصيل الوسيلة التي تحتاجها (مع إمكانية رفع أكثر من صورة تصورية)</p>
          </div>
          <button type="button" class="ca-close p-1 rounded-lg hover:bg-white/15">✕</button>
        </div>

        <div class="p-5 overflow-y-auto space-y-4 flex-1">
          <form id="ca-form" class="space-y-3 bg-indigo-50/60 p-4 rounded-2xl border border-indigo-200">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div class="sm:col-span-2">
                <label class="block text-xs font-bold text-[#0B2A5B] mb-1">اسم الوسيلة المطلوبة *</label>
                <input id="ca-name" type="text" required placeholder="مثال: ماكيت سفينة نوح / عروسة جندي روماني"
                  class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-bold" />
              </div>
              <div>
                <label class="block text-xs font-bold text-[#0B2A5B] mb-1">العدد *</label>
                <input id="ca-qty" type="number" min="1" max="50" value="1" required
                  class="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-black text-center" />
              </div>
            </div>

            <div>
              <label class="block text-xs font-bold text-[#0B2A5B] mb-1">وصف وتفاصيل المطلوب (المقاس، الألوان، الفكرة) *</label>
              <textarea id="ca-desc" rows="2" required placeholder="اشرح لنا فكرة الوسيلة بوضوح..."
                class="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm"></textarea>
            </div>

            <div id="ca-multi-img-mount"></div>

            <button type="submit" class="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow">
              + إضافة الوسيلة لطلب الحجز
            </button>
          </form>

          ${PORTAL.customItems.length ? `
            <div class="space-y-2">
              <p class="text-xs font-black text-[#0B2A5B]">الوسائل الجديدة المضافة لطلبك (${PORTAL.customItems.length}):</p>
              ${PORTAL.customItems.map((ci, idx) => {
                const imgs = getImagesList(ci);
                return `
                  <div class="flex items-center justify-between gap-2.5 bg-slate-50 p-3 rounded-2xl border border-slate-200 text-xs">
                    <div class="flex items-center gap-2.5 min-w-0">
                      ${imgs.length ? `
                        <div data-ca-view="${idx}" class="relative w-12 h-12 rounded-xl overflow-hidden shrink-0 border border-slate-200 cursor-pointer">
                          <img src="${imgs[0]}" class="w-full h-full object-cover" />
                          ${imgs.length > 1 ? `<span class="absolute bottom-0 right-0 px-1 rounded-tl bg-black/75 text-white text-[9px] font-black">${imgs.length}</span>` : ''}
                        </div>
                      ` : ''}
                      <div class="min-w-0">
                        <p class="font-black text-[#0B2A5B] truncate">${escapeHtml(ci.name)} <span class="text-indigo-600">(× ${ci.qty})</span></p>
                        <p class="text-[11px] text-slate-500 line-clamp-1">${escapeHtml(ci.description)}</p>
                        ${imgs.length ? `<p class="text-[10px] text-indigo-700 font-bold">${imgs.length} صورة مرفقة</p>` : ''}
                      </div>
                    </div>
                    <button type="button" data-ca-del="${idx}" class="px-2.5 py-1.5 rounded-xl bg-red-50 text-red-600 font-bold shrink-0">حذف</button>
                  </div>
                `;
              }).join('')}
            </div>
          ` : ''}
        </div>

        <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
          <button type="button" class="ca-close px-5 py-2 rounded-xl bg-[#0B2A5B] text-white text-xs font-black">تم</button>
        </div>
      </div>
    `;

    if (window.lucide) window.lucide.createIcons();
    modal.querySelectorAll('.ca-close').forEach((x) => (x.onclick = () => modal.remove()));

    const caUploader = mountMultiImageUploader(modal.querySelector('#ca-multi-img-mount'), {
      initialImages: draftImages,
      maxImages: 6,
      maxTotalChars: 750000,
      maxDim: 500,
      quality: 0.66,
      targetMaxChars: 56000,
      theme: 'indigo',
      title: 'صور تصورية للوسيلة (اختياري — يمكنك إضافة أكثر من صورة)',
      getExternalUsedChars: getOtherCustomImagesChars,
      onChange: (imgs) => { draftImages = imgs; }
    });

    modal.querySelector('#ca-form').onsubmit = (e) => {
      e.preventDefault();
      const name = modal.querySelector('#ca-name').value.trim();
      const qty = Math.max(1, Number(modal.querySelector('#ca-qty').value || 1));
      const description = modal.querySelector('#ca-desc').value.trim();
      if (!name || !description) return;
      const picked = caUploader.getImages();
      PORTAL.customItems.push({
        id: 'cust_' + Date.now().toString(36) + Math.floor(Math.random() * 99),
        name,
        qty,
        description,
        image: picked[0] || '',
        images: picked
      });
      draftImages = [];
      syncCustomCountPill();
      updateCartBar();
      showToast(`تمت إضافة "${name}" (${picked.length ? picked.length + ' صورة' : 'بدون صور'}) إلى طلبك.`, 'success');
      renderInner();
    };

    modal.querySelectorAll('[data-ca-view]').forEach((el) => {
      el.onclick = () => {
        const ci = PORTAL.customItems[Number(el.dataset.caView)];
        const imgs = getImagesList(ci);
        if (imgs.length) openGalleryLightbox(imgs, ci.name);
      };
    });

    modal.querySelectorAll('[data-ca-del]').forEach((b) => {
      b.onclick = () => {
        PORTAL.customItems.splice(Number(b.dataset.caDel), 1);
        syncCustomCountPill();
        updateCartBar();
        renderInner();
      };
    });
  }

  document.body.appendChild(modal);
  renderInner();
}

function syncDateTimeControls() {
  const pLbl = document.getElementById('portal-pickup-date-label');
  const rLbl = document.getElementById('portal-return-date-label');
  const pTimeSel = document.getElementById('portal-pickup-time');
  const rTimeSel = document.getElementById('portal-return-time');
  if (!pLbl || !rLbl || !pTimeSel || !rTimeSel) return;

  pLbl.textContent = formatArabicDate(PORTAL.pickupDate);
  rLbl.textContent = formatArabicDate(PORTAL.returnDate);

  const pSlots = getTimeSlotsForDate(PORTAL.pickupDate, PORTAL.rules, MODE);
  pTimeSel.innerHTML = pSlots.length
    ? pSlots.map((s) => `<option value="${s.value}" ${s.value === PORTAL.pickupTime ? 'selected' : ''}>${s.label}</option>`).join('')
    : `<option value="">غير متاح</option>`;

  const minRetTime = PORTAL.returnDate === PORTAL.pickupDate ? PORTAL.pickupTime : null;
  const rSlots = getTimeSlotsForDate(PORTAL.returnDate, PORTAL.rules, MODE, minRetTime);
  rTimeSel.innerHTML = rSlots.length
    ? rSlots.map((s) => `<option value="${s.value}" ${s.value === PORTAL.returnTime ? 'selected' : ''}>${s.label}</option>`).join('')
    : `<option value="">غير متاح</option>`;
}

// ===================== تقويم عربي تفاعلي يقفل الأيام المغلقة تماماً =====================
function openCustomCalendarModal({ title, selectedISO, minISO, maxISO, onSelect }) {
  const initialDate = selectedISO || minISO || getTodayISO();
  let [viewYear, viewMonth] = initialDate.split('-').map(Number);

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4';

  const monthNames = [
    'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
  ];

  function renderCal() {
    const firstDayJs = new Date(viewYear, viewMonth - 1, 1).getDay();
    const startOffset = (firstDayJs + 1) % 7;
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();

    const cells = [];
    for (let i = 0; i < startOffset; i++) cells.push(`<div></div>`);

    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${viewYear}-${String(viewMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const openDay = isDateOpen(iso, PORTAL.rules, MODE);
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
      .filter((w) => getModeRuleSet(PORTAL.rules, MODE).schedule[w.day]?.open)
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

          <div class="grid grid-cols-7 gap-1.5">${cells.join('')}</div>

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
        <p class="text-xs text-slate-500 mt-1">يمكنك البحث بكلمة أخرى أو استخدام زر "طلب وسيلة غير موجودة" بالأعلى.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map((it) => {
    const cat = catMap[it.categoryId];
    const avail = calcAvailableQty(it, PORTAL.pickupDate, PORTAL.returnDate, PORTAL.slots);
    const inCart = Number(PORTAL.cart[it.id] || 0);
    const unitPrice = getUnitPrice(it, MODE, PORTAL.config.pricingMode, days);
    const showPrice = MODE === 'external'
      ? true
      : (PORTAL.rules.showPricesInternal !== false && it.showPriceInInternal !== false && unitPrice > 0);

    const cfChips = PORTAL.customFields
      .filter((cf) => it.customFields?.[cf.key])
      .slice(0, 3)
      .map((cf) => `<span class="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[10px] font-bold">${escapeHtml(cf.label)}: ${escapeHtml(it.customFields[cf.key])}</span>`)
      .join('');

    return `
      <div class="bg-white rounded-3xl border ${inCart > 0 ? 'border-[#2563EB] ring-2 ring-[#C5D7F5]' : 'border-slate-200/90'} shadow-xs overflow-hidden flex flex-col transition">
        <div data-pcat-det="${it.id}" class="relative h-44 bg-[#EBF3FF]/70 overflow-hidden cursor-pointer group">
          ${(() => {
            const imgs = getImagesList(it);
            if (!imgs.length) return `<div class="w-full h-full flex items-center justify-center text-slate-400"><i data-lucide="image" class="w-9 h-9 opacity-40"></i></div>`;
            return `<img src="${imgs[0]}" alt="${escapeHtml(it.name)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" />` +
              (imgs.length > 1 ? `<span class="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-full text-[10px] font-black bg-black/75 text-white shadow flex items-center gap-1"><i data-lucide="images" class="w-3 h-3"></i>${imgs.length} صور</span>` : '');
          })()}
          <span class="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-[#0B2A5B]/90 text-white">${escapeHtml(it.code || '—')}</span>
          ${cat ? `<span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold text-white" style="background:${escapeHtml(cat.color || '#2563EB')}">${escapeHtml(cat.name)}</span>` : ''}
          ${avail <= 0 ? `<div class="absolute inset-0 bg-slate-900/55 flex items-center justify-center"><span class="px-3.5 py-1.5 rounded-xl bg-red-600 text-white text-xs font-black shadow">غير متاح في هذه الفترة</span></div>` : ''}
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
                : 'حسب البركة'}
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

  grid.querySelectorAll('[data-pcat-det]').forEach((el) => {
    el.onclick = () => {
      const it = PORTAL.items.find((x) => x.id === el.dataset.pcatDet);
      if (it) openPortalItemModal(it);
    };
  });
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
  const customCnt = PORTAL.customItems.length;

  if (!detailed.length && !customCnt) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  const totalPieces = detailed.reduce((s, x) => s + x.qty, 0);
  const days = diffDaysInclusive(PORTAL.pickupDate, PORTAL.returnDate);
  const totalAmount = calcCartTotal(detailed, MODE, PORTAL.config.pricingMode, days);

  const parts = [];
  if (detailed.length) parts.push(`${detailed.length} أصناف (${totalPieces} قطعة)`);
  if (customCnt) parts.push(`${customCnt} وسيلة جديدة للتجهيز`);

  document.getElementById('portal-cart-count').textContent =
    `${parts.join(' + ')} — ${formatArabicDate(PORTAL.pickupDate)} (${formatArabicTime(PORTAL.pickupTime)})`;
  const cartTotalEl = document.getElementById('portal-cart-total');
  const showTotal = MODE === 'external' ? totalAmount > 0 : (PORTAL.rules.showPricesInternal !== false && totalAmount > 0);
  const cartTotalText = showTotal
    ? `الإجمالي التقديري للمخزون: ${totalAmount} جنيه`
    : (customCnt ? 'تُحدَّد تكلفة الوسيلة الجديدة بعد مراجعة المسؤول' : (MODE === 'external' ? 'بدون رسوم ثابتة / حسب البركة' : ''));
  cartTotalEl.textContent = cartTotalText;
  cartTotalEl.classList.toggle('hidden', !cartTotalText);
}

// ===================== نافذة تسجيل بيانات الخادم وأمين الأسرة وإتمام الحجز =====================
function openCheckoutModal() {
  const detailed = getCartDetailedItems();
  const customList = [...PORTAL.customItems];
  if (!detailed.length && !customList.length) return;

  const days = diffDaysInclusive(PORTAL.pickupDate, PORTAL.returnDate);
  const totalAmount = calcCartTotal(detailed, MODE, PORTAL.config.pricingMode, days);
  const services = Array.isArray(PORTAL.rules.internalServices) && PORTAL.rules.internalServices.length
    ? PORTAL.rules.internalServices
    : DEFAULT_BOOKING_RULES.internalServices;
  const portalTerms = (MODE === 'external' ? PORTAL.rules.termsExternal : PORTAL.rules.termsInternal) || '';
  const termsLines = portalTerms.split('\n').filter(Boolean);
  const leaderReq = isLeaderRequired();

  let idCardImages = [];
  let lastVerifiedIdSrc = '';
  let idAiResult = null;

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[93vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between shrink-0">
        <div>
          <h3 class="font-black text-base">تسجيل بياناتك وتأكيد الحجز</h3>
          <p class="text-[11px] text-[#C5D7F5]">
            الاستلام: ${formatArabicDate(PORTAL.pickupDate)} الساعة ${formatArabicTime(PORTAL.pickupTime)} •
            الإرجاع: ${formatArabicDate(PORTAL.returnDate)} الساعة ${formatArabicTime(PORTAL.returnTime)}
          </p>
        </div>
        <button type="button" class="co-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <form id="checkout-form" class="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
        <!-- ملخص عناصر المخزون -->
        ${detailed.length ? `
          <div class="bg-[#EBF3FF]/60 border border-[#C5D7F5] rounded-2xl p-3.5 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-black text-[#0B2A5B]">الوسائل المختارة من المخزون (${detailed.length})</span>
              ${(MODE === 'external' || PORTAL.rules.showPricesInternal !== false) && totalAmount > 0 ? `<span class="text-xs font-black text-[#2563EB]">الإجمالي: ${totalAmount} جنيه</span>` : ''}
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
        ` : ''}

        <!-- ملخص الوسائل الجديدة المطلوب تجهيزها -->
        ${customList.length ? `
          <div class="bg-indigo-50 border border-indigo-200 rounded-2xl p-3.5 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-black text-indigo-900">🛠️ وسائل جديدة مطلوب تجهيزها (${customList.length})</span>
              <span class="text-[10px] font-extrabold bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full">
                ${PORTAL.rules.autoApproveCustomItems ? 'تأكيد تلقائي' : 'تتطلب مراجعة المسؤول'}
              </span>
            </div>
            <div class="divide-y divide-indigo-200/60 text-xs">
              ${customList.map((ci) => `
                <div class="py-1.5 flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <span class="font-bold text-indigo-950">${escapeHtml(ci.name)}</span>
                    <p class="text-[11px] text-slate-600 line-clamp-1">${escapeHtml(ci.description)}</p>
                  </div>
                  <span class="font-black text-indigo-700 shrink-0">× ${ci.qty}</span>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <!-- بيانات الخادم مقدم الطلب -->
        <div class="space-y-2.5 bg-slate-50/70 border border-slate-200 rounded-2xl p-3.5">
          <p class="text-xs font-black text-[#0B2A5B]">بيانات الخادم مقدم الحجز</p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">اسم الخادم ثلاثي باللغة العربية *</label>
              <input id="co-name" type="text" required placeholder="مثال: مينا جرجس عياد"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white focus:border-[#2563EB] outline-none text-sm font-bold" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">رقم موبايل الخادم (واتساب) *</label>
              <input id="co-phone" type="tel" required placeholder="01xxxxxxxxx"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white focus:border-[#2563EB] outline-none text-sm font-bold" />
            </div>
          </div>
        </div>

        <!-- بيانات أمين الأسرة / أبونا الكاهن (لمتابعة الحجز بأي من الرقمين) -->
        <div class="space-y-2.5 bg-[#EBF3FF]/45 border border-[#C5D7F5] rounded-2xl p-3.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <p class="text-xs font-black text-[#0B2A5B]">
              ${MODE === 'internal' ? 'بيانات أمين الأسرة / الاجتماع' : 'بيانات أبونا الكاهن أو أمين الخدمة'}
              ${leaderReq ? '<span class="text-red-600">*</span>' : '<span class="text-slate-400 font-bold">(اختياري)</span>'}
            </p>
            <span class="text-[10px] font-bold text-[#2563EB]">يمكن متابعة الحجز برقم الخادم أو برقم الأمين</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">
                ${MODE === 'internal' ? 'اسم أمين الأسرة' : 'اسم أبونا الكاهن أو أمين الخدمة'} ${leaderReq ? '*' : '(اختياري)'}
              </label>
              <input id="co-leader-name" type="text" ${leaderReq ? 'required' : ''} placeholder="${MODE === 'internal' ? 'مثال: أ/ يوسف سمير' : 'مثال: أبونا بطرس / أ/ مينا'}"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white focus:border-[#2563EB] outline-none text-sm font-bold" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">
                ${MODE === 'internal' ? 'رقم موبايل أمين الأسرة' : 'رقم موبايل أبونا / أمين الخدمة'} ${leaderReq ? '*' : '(اختياري)'}
              </label>
              <input id="co-leader-phone" type="tel" ${leaderReq ? 'required' : ''} placeholder="01xxxxxxxxx"
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white focus:border-[#2563EB] outline-none text-sm font-bold" />
            </div>
          </div>
        </div>

        ${MODE === 'internal' ? `
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">الاجتماع / الأسرة / الخدمة *</label>
              <select id="co-service" required class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-bold">
                <option value="">اختر الاجتماع / الأسرة...</option>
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
              <label class="block text-xs font-bold text-slate-700 mb-1">اسم الدرس أو المناسبة (اختياري)</label>
              <input id="co-purpose" type="text" placeholder="مثال: مهرجان / حفلة / درس..."
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold" />
            </div>
          </div>

          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2 flex-wrap px-1">
              <label class="text-xs font-black text-amber-950 flex items-center gap-1.5">
                <i data-lucide="id-card" class="w-4 h-4 text-amber-700"></i>
                صور البطاقة الشخصية / التفويض (مطلوبة — يمكنك تصوير الوجه والظهر أو أكثر من صورة) *
              </label>
              <span class="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">محمية للمسؤول فقط</span>
            </div>
            <div id="co-id-multi-mount"></div>
            <p id="co-id-status" class="text-[11px] font-bold text-slate-600 px-1"></p>
          </div>
        `}

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">ملاحظات إضافية (اختياري)</label>
          <textarea id="co-notes" rows="2" placeholder="أي تفاصيل إضافية..."
            class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"></textarea>
        </div>

        ${termsLines.length ? `
          <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-1.5 text-[11px] text-slate-700">
            <p class="font-black text-[#0B2A5B]">شروط وتعليمات الحجز:</p>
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

      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2 shrink-0">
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

  const idMount = modal.querySelector('#co-id-multi-mount');
  const idUploader = idMount ? mountMultiImageUploader(idMount, {
    initialImages: [],
    maxImages: 6,
    maxTotalChars: 780000,
    maxDim: 860,
    quality: 0.75,
    targetMaxChars: 115000,
    theme: 'amber',
    title: 'صورة البطاقة (وجه أمامي، ويمكن إضافة الظهر أو صورة أخرى)',
    camLabel: 'تصوير البطاقة بالكاميرا',
    galLabel: 'اختيار من المعرض (متعدد)',
    onChange: async (imgs) => {
      idCardImages = imgs;
      const statusEl = modal.querySelector('#co-id-status');
      if (!statusEl) return;
      if (!imgs.length) {
        statusEl.textContent = '';
        idAiResult = null;
        lastVerifiedIdSrc = '';
        return;
      }
      if (PORTAL.config.aiEnabled !== false && imgs[0] !== lastVerifiedIdSrc) {
        lastVerifiedIdSrc = imgs[0];
        statusEl.className = 'text-[11px] font-bold text-[#2563EB] px-1';
        statusEl.textContent = 'جاري التحقق من وضوح الصورة الرئيسية للبطاقة...';
        try {
          const expectedName = modal.querySelector('#co-name').value.trim();
          idAiResult = await verifyNationalIdImage(imgs[0], expectedName, { isPublicPortal: true, source: PORTAL_SOURCE });
          if (idAiResult.checked) {
            if (idAiResult.isValidId && idAiResult.isClear) {
              statusEl.className = 'text-[11px] font-bold text-emerald-700 px-1';
              statusEl.textContent = `✓ صورة البطاقة واضحة ${idAiResult.note ? '— ' + idAiResult.note : ''}`;
            } else {
              statusEl.className = 'text-[11px] font-bold text-amber-700 px-1';
              statusEl.textContent = `⚠ ${idAiResult.note || 'الصورة غير واضحة بما يكفي، يُفضل إعادة التصوير بوضوح.'}`;
            }
          } else {
            statusEl.className = 'text-[11px] font-bold text-emerald-700 px-1';
            statusEl.textContent = 'تم تجهيز صور البطاقة بنجاح.';
          }
        } catch {
          statusEl.textContent = '';
        }
      }
    }
  }) : null;

  modal.querySelector('#checkout-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;

    const name = modal.querySelector('#co-name').value.trim().replace(/\s+/g, ' ');
    const phone = normalizeDigits(modal.querySelector('#co-phone').value);
    const leaderName = modal.querySelector('#co-leader-name').value.trim().replace(/\s+/g, ' ');
    const leaderPhone = normalizeDigits(modal.querySelector('#co-leader-phone').value);

    if (!isValidArabicTripleName(name)) {
      showToast('برجاء كتابة اسم الخادم ثلاثي باللغة العربية فقط.', 'error');
      return;
    }
    if (!isValidEgyptianPhone(phone)) {
      showToast('رقم موبايل الخادم غير صحيح (11 رقماً ويبدأ بـ 010 أو 011 أو 012 أو 015).', 'error');
      return;
    }
    if (leaderReq && (!leaderName || !leaderPhone)) {
      showToast('برجاء كتابة اسم ورقم موبايل أمين الأسرة / أبونا الكاهن.', 'error');
      return;
    }
    if (leaderPhone && !isValidEgyptianPhone(leaderPhone)) {
      showToast('رقم موبايل أمين الأسرة / أبونا غير صحيح (11 رقماً ويبدأ بـ 010 أو 011 أو 012 أو 015).', 'error');
      return;
    }
    if (!isDateOpen(PORTAL.pickupDate, PORTAL.rules, MODE) || !isDateOpen(PORTAL.returnDate, PORTAL.rules, MODE)) {
      showToast('يجب اختيار أيام مفتوحة فقط من أيام عمل المركز.', 'error');
      return;
    }
    const finalIdImgs = idUploader ? idUploader.getImages() : [];
    if (MODE === 'external' && !finalIdImgs.length) {
      showToast('يجب تصوير أو رفع صورة البطاقة الشخصية لإتمام طلب الحجز.', 'error');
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
      const hasCustom = customList.length > 0;
      // الوضع الافتراضي للوسائل الجديدة: لازم مراجعة المسؤول (autoApproveCustomItems = false)
      const status = hasCustom
        ? (PORTAL.rules.autoApproveCustomItems ? 'approved' : 'pending')
        : (PORTAL.config.autoApproveBookings ? 'approved' : 'pending');

      const bookingRef = doc(collection(db, 'bookings'));
      const slotRef = doc(db, 'bookingSlots', bookingRef.id);

      const itemsPayload = detailed.map((ci) => ({
        itemId: ci.id,
        code: ci.code || '',
        name: ci.name,
        qty: ci.qty,
        unitPrice: getUnitPrice(ci, MODE, PORTAL.config.pricingMode, days)
      }));

      const customPayload = customList.map((ci, idx) => {
        const ciImgs = getImagesList(ci);
        return {
          customIndex: idx,
          name: ci.name,
          qty: ci.qty,
          description: ci.description,
          image: ciImgs[0] || '',
          images: ciImgs
        };
      });

      const phoneHashes = [];
      const h1 = await hashPhoneForTracking(phone);
      if (h1) phoneHashes.push(h1);
      if (leaderPhone) {
        const h2 = await hashPhoneForTracking(leaderPhone);
        if (h2 && !phoneHashes.includes(h2)) phoneHashes.push(h2);
      }

      const serviceName = MODE === 'internal' ? modal.querySelector('#co-service').value : '';
      const churchName = MODE === 'external' ? modal.querySelector('#co-church').value.trim() : 'كنيستنا';
      const purpose = modal.querySelector('#co-purpose')?.value?.trim() || '';
      const createdAtMs = Date.now();

      const customItemsProgress = [];
      const batch = writeBatch(db);

      // لو التأكيد التلقائي للوسائل الجديدة مفعّل من الأدمن/المسؤول: نحوّلها فوراً لقسم "تجهيز وسائل جديدة"
      if (hasCustom && status === 'approved') {
        for (const ci of customPayload) {
          const prodRef = doc(collection(db, 'productionOrders'));
          batch.set(prodRef, {
            name: ci.name,
            qty: ci.qty,
            description: ci.description,
            image: ci.image || '',
            images: getImagesList(ci),
            bookingId: bookingRef.id,
            bookingCode: code,
            bookingType: MODE,
            customIndex: ci.customIndex,
            pickupDate: PORTAL.pickupDate,
            returnDate: PORTAL.returnDate,
            requesterName: name,
            requesterPhone: phone,
            leaderName,
            leaderPhone,
            serviceName,
            churchName,
            source: 'booking_auto',
            stages: ['buying_materials'],
            finalStatus: 'active',
            modificationNote: '',
            materialsCost: 0,
            familyPrice: 0,
            paidAmount: 0,
            history: [{
              action: 'created',
              detail: `تم تحويل الطلب تلقائياً من حجز ${code} لقسم تجهيز وسائل جديدة`,
              by: 'النظام (تأكيد تلقائي)',
              at: new Date().toISOString()
            }],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          customItemsProgress.push({
            orderId: prodRef.id,
            customIndex: ci.customIndex,
            name: ci.name,
            qty: ci.qty,
            stages: ['buying_materials'],
            finalStatus: 'active',
            modificationNote: ''
          });
        }
      } else if (hasCustom) {
        for (const ci of customPayload) {
          customItemsProgress.push({
            orderId: '',
            customIndex: ci.customIndex,
            name: ci.name,
            qty: ci.qty,
            stages: [],
            finalStatus: 'pending_approval',
            modificationNote: ''
          });
        }
      }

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
        leaderName,
        leaderPhone,
        serviceName,
        purpose,
        churchName,
        priestInfo: MODE === 'external' ? [leaderName, leaderPhone].filter(Boolean).join(' - ') : '',
        notes: modal.querySelector('#co-notes').value.trim(),
        hasIdImage: MODE === 'external',
        idImagesCount: MODE === 'external' ? finalIdImgs.length : 0,
        idAiSummary: idAiResult || null,
        items: itemsPayload,
        customItems: customPayload,
        hasCustomItems: hasCustom,
        productionCreated: hasCustom && status === 'approved',
        estimatedTotal: totalAmount,
        paidAmount: 0,
        adminNote: '',
        createdAtMs,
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
        customItemsProgress,
        phoneHashes,
        adminNote: '',
        createdAtMs,
        updatedAt: serverTimestamp()
      };

      batch.set(bookingRef, bookingDoc);
      batch.set(slotRef, slotDoc);

      if (MODE === 'external') {
        batch.set(doc(db, 'bookingIds', bookingRef.id), {
          bookingId: bookingRef.id,
          code,
          idImage: finalIdImgs[0] || '',
          idImages: finalIdImgs,
          aiVerification: idAiResult || { checked: false },
          createdAt: serverTimestamp()
        });
      }

      await batch.commit();

      PORTAL.cart = {};
      PORTAL.customItems = [];
      syncCustomCountPill();
      renderCatalog();
      updateCartBar();
      modal.remove();
      openSuccessModal(bookingDoc);
    } catch (err) {
      reportSystemNote({
        source: PORTAL_SOURCE,
        severity: 'error',
        category: 'booking',
        title: 'فشل حفظ طلب حجز جديد في بوابة الحجز',
        details: `${err?.code || ''} — ${err?.message || 'خطأ غير معروف'}`,
        fingerprint: `booking_submit_err_${PORTAL_SOURCE}_${err?.code || 'unknown'}`
      });
      showToast('لم نتمكن من إرسال الطلب الآن — تأكد من الاتصال بالإنترنت وحاول مرة أخرى.', 'error');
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
    : (booking.hasCustomItems
      ? 'تم استلام طلبك (متضمناً الوسائل الجديدة المطلوب تجهيزها) وهو الآن قيد مراجعة مسؤول المركز.'
      : 'تم استلام طلبك وهو الآن قيد مراجعة مسؤول المركز.');

  const waMsg = `سلام ونعمة، قمت بعمل طلب حجز في مركز أم النور:\nكود الحجز: ${booking.code}\nالاسم: ${booking.requesterName}\nالاستلام: ${booking.pickupDate} الساعة ${formatArabicTime(booking.pickupTime)}\nالإرجاع: ${booking.returnDate} الساعة ${formatArabicTime(booking.returnTime)}\nعدد الأصناف: ${(booking.items || []).length}${booking.hasCustomItems ? `\nوسائل جديدة للتجهيز: ${booking.customItems.length}` : ''}`;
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
        <p class="text-[11px] font-bold text-slate-500">كود متابعة الحجز (يمكن المتابعة به أو برقم الموبايل)</p>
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

// ===================== متابعة حالة الحجز بالكود أو برقم الخادم أو برقم أمين الأسرة =====================
function renderTrackSlotCard(d) {
  const meta = BOOKING_STATUS_META[d.status] || BOOKING_STATUS_META.pending;
  const stageMap = Object.fromEntries(PRODUCTION_STAGES.map((s) => [s.key, s]));
  const customProg = Array.isArray(d.customItemsProgress) ? d.customItemsProgress : [];

  return `
    <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5 text-xs">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <span class="font-black text-[#0B2A5B] text-sm">${escapeHtml(d.code)}</span>
        <span class="px-2.5 py-0.5 rounded-full border font-extrabold text-[11px] ${meta.badgeClass}">${meta.label}</span>
      </div>
      <div class="text-[11px] text-slate-700 space-y-0.5">
        <p><strong>الاستلام:</strong> ${formatArabicDate(d.pickupDate)} ${d.pickupTime ? `(${formatArabicTime(d.pickupTime)})` : ''}</p>
        <p><strong>الإرجاع:</strong> ${formatArabicDate(d.returnDate)} ${d.returnTime ? `(${formatArabicTime(d.returnTime)})` : ''}</p>
      </div>
      ${(d.items || []).length ? `
        <div class="border-t border-slate-200 pt-2 space-y-1">
          <p class="font-extrabold text-[#0B2A5B]">الوسائل المختارة:</p>
          ${d.items.map((x) => `<p>• ${escapeHtml(x.name)} (× ${x.qty})</p>`).join('')}
        </div>
      ` : ''}

      ${customProg.length ? `
        <div class="border-t border-indigo-200 pt-2 space-y-2">
          <p class="font-black text-indigo-900">🛠️ متابعة تجهيز الوسائل الجديدة:</p>
          ${customProg.map((cp) => {
            const fMeta = PRODUCTION_FINAL_META[cp.finalStatus];
            return `
              <div class="bg-white rounded-xl p-2.5 border border-indigo-100 space-y-1.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-black text-[#0B2A5B]">${escapeHtml(cp.name)} (× ${cp.qty || 1})</span>
                  ${cp.finalStatus === 'pending_approval'
                    ? `<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-extrabold">بانتظار مراجعة المسؤول</span>`
                    : (cp.finalStatus && cp.finalStatus !== 'active' && fMeta
                      ? `<span class="px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${fMeta.badgeClass}">${fMeta.label}</span>`
                      : '')}
                </div>
                ${(cp.stages || []).length ? `
                  <div class="flex flex-wrap gap-1">
                    ${cp.stages.map((sk) => {
                      const sm = stageMap[sk];
                      return sm ? `<span class="px-2 py-0.5 rounded-lg border text-[10px] font-extrabold ${sm.badgeClass}">✓ ${sm.label}</span>` : '';
                    }).join('')}
                  </div>
                ` : ''}
                ${cp.modificationNote ? `<p class="text-[11px] text-rose-700 font-bold">ملاحظة: ${escapeHtml(cp.modificationNote)}</p>` : ''}
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}

      ${d.adminNote ? `<div class="bg-[#EBF3FF] text-[#0B2A5B] p-2.5 rounded-xl font-bold">ملاحظة المركز: ${escapeHtml(d.adminNote)}</div>` : ''}
    </div>
  `;
}

function openTrackModal() {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">متابعة حالة الحجز والتجهيز</h3>
          <p class="text-[11px] text-[#C5D7F5]">ابحث بكود الحجز أو برقم موبايل الخادم أو أمين الأسرة</p>
        </div>
        <button type="button" class="tr-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <div class="p-5 overflow-y-auto space-y-4 flex-1">
        <form id="track-form" class="flex gap-2">
          <input id="track-code-input" type="text" required placeholder="كود الحجز (ON-4821) أو رقم الموبايل (01xxxxxxxxx)"
            class="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-black" />
          <button type="submit" class="px-4 py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-extrabold shrink-0">بحث</button>
        </form>
        <div id="track-result" class="space-y-3"></div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelector('.tr-close').onclick = () => modal.remove();

  modal.querySelector('#track-form').onsubmit = async (e) => {
    e.preventDefault();
    const raw = normalizeDigits(modal.querySelector('#track-code-input').value).trim();
    const resEl = modal.querySelector('#track-result');
    resEl.innerHTML = `<p class="text-center text-xs text-slate-400 py-4">جاري البحث...</p>`;

    try {
      // البحث برقم الموبايل (خادم أو أمين الأسرة) -> الحجوزات النشطة + آخر 5 حجوزات سابقة
      if (isValidEgyptianPhone(raw)) {
        const phoneHash = await hashPhoneForTracking(raw);
        const snap = await getDocs(query(collection(db, 'bookingSlots'), where('phoneHashes', 'array-contains', phoneHash)));
        if (snap.empty) {
          resEl.innerHTML = `<div class="bg-red-50 text-red-700 p-4 rounded-2xl text-xs font-bold text-center">لا توجد حجوزات مسجلة لهذا الرقم (${escapeHtml(raw)}).</div>`;
          return;
        }
        const all = snap.docs
          .map((x) => x.data())
          .sort((a, b) => (b.createdAtMs || b.updatedAt?.seconds * 1000 || 0) - (a.createdAtMs || a.updatedAt?.seconds * 1000 || 0));

        const activeList = all.filter((x) => ACTIVE_BOOKING_STATUSES.has(x.status));
        const pastList = all.filter((x) => !ACTIVE_BOOKING_STATUSES.has(x.status)).slice(0, 5);

        resEl.innerHTML = `
          ${activeList.length ? `
            <div class="space-y-2">
              <p class="text-xs font-black text-[#0B2A5B]">الحجوزات الحالية (${activeList.length}):</p>
              ${activeList.map(renderTrackSlotCard).join('')}
            </div>
          ` : ''}
          ${pastList.length ? `
            <div class="space-y-2 pt-2">
              <p class="text-xs font-black text-slate-600">آخر الحجوزات السابقة (حتى 5 حجوزات):</p>
              ${pastList.map(renderTrackSlotCard).join('')}
            </div>
          ` : ''}
        `;
        return;
      }

      // البحث بكود الحجز
      const upper = raw.toUpperCase();
      const code = upper.startsWith('ON-') ? upper : `ON-${upper.replace(/[^0-9]/g, '')}`;
      const snap = await getDocs(query(collection(db, 'bookingSlots'), where('code', '==', code)));
      if (snap.empty) {
        resEl.innerHTML = `<div class="bg-red-50 text-red-700 p-4 rounded-2xl text-xs font-bold text-center">لم يتم العثور على حجز بهذا الكود (${escapeHtml(code)}).</div>`;
        return;
      }
      resEl.innerHTML = renderTrackSlotCard(snap.docs[0].data());
    } catch (err) {
      reportSystemNote({
        source: PORTAL_SOURCE,
        severity: 'error',
        category: 'tracking',
        title: 'تعذر البحث في متابعة الحجز ببوابة الحجز',
        details: `${err?.code || ''} — ${err?.message || 'خطأ غير معروف'}`,
        fingerprint: `track_err_${PORTAL_SOURCE}_${err?.code || 'unknown'}`
      });
      resEl.innerHTML = `<div class="bg-slate-50 text-slate-600 p-3 rounded-xl text-xs font-bold text-center border border-slate-200">يرجى إعادة المحاولة بعد لحظات.</div>`;
    }
  };
}

function openRulesModal() {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4';
  const msRules = getModeRuleSet(PORTAL.rules, MODE);
  const portalTerms = msRules.terms || '';
  const termsLines = portalTerms.split('\n').filter(Boolean);
  const openRows = WEEKDAYS_ORDER.filter((w) => msRules.schedule[w.day]?.open);

  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <h3 class="font-black text-base">مواعيد العمل وشروط الحجز</h3>
        <button class="rl-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <div class="p-5 space-y-4 text-xs sm:text-sm text-slate-700 leading-relaxed">
        <div class="bg-[#EBF3FF] p-3.5 rounded-2xl border border-[#C5D7F5] space-y-1.5">
          <strong class="block text-[#0B2A5B]">أيام وساعات عمل المركز:</strong>
          ${openRows.map((w) => {
            const cfg = msRules.schedule[w.day];
            return `<div class="flex justify-between text-xs font-bold"><span>• ${w.name}</span><span class="text-[#0B2A5B]">${formatArabicTime(cfg.from)} — ${formatArabicTime(cfg.to)}</span></div>`;
          }).join('')}
          ${msRules.workingHoursNote ? `<p class="text-[11px] text-slate-600 pt-1">${escapeHtml(msRules.workingHoursNote)}</p>` : ''}
        </div>
        <div>
          <strong class="block text-[#0B2A5B] mb-2">تعليمات وشروط الاستعارة:</strong>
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

    const res = await askPrepAssistant(prompt, compact, { isPublicPortal: true, source: PORTAL_SOURCE });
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


// ===================== نافذة عرض تفاصيل وصور العنصر في بوابة الحجز =====================
function openPortalItemModal(item) {
  const imgs = getImagesList(item);
  const cat = PORTAL.categories.find((c) => c.id === item.categoryId);
  const avail = calcAvailableQty(item, PORTAL.pickupDate, PORTAL.returnDate, PORTAL.slots);
  let idx = 0;

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4';

  function render() {
    const inCart = Number(PORTAL.cart[item.id] || 0);
    modal.innerHTML = `
      <div class="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl">
        <div class="relative bg-[#EBF3FF]">
          ${imgs.length ? `
            <img id="pim-active" src="${imgs[idx]}" class="w-full max-h-72 object-contain bg-slate-900/5 cursor-pointer" />
            ${imgs.length > 1 ? `
              <button type="button" id="pim-prev" class="absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#0B2A5B]/75 text-white font-black text-lg flex items-center justify-center shadow">›</button>
              <button type="button" id="pim-next" class="absolute left-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#0B2A5B]/75 text-white font-black text-lg flex items-center justify-center shadow">‹</button>
              <span class="absolute bottom-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-black/70 text-white text-[11px] font-black">${idx + 1} / ${imgs.length}</span>
            ` : ''}
          ` : `<div class="h-44 flex items-center justify-center text-slate-400"><i data-lucide="image" class="w-12 h-12 opacity-40"></i></div>`}
          <button type="button" class="pim-close absolute top-3 left-3 w-9 h-9 rounded-full bg-[#0B2A5B]/80 text-white font-bold flex items-center justify-center">✕</button>
        </div>
        ${imgs.length > 1 ? `
          <div class="flex gap-1.5 overflow-x-auto p-2 bg-white border-b border-slate-100">
            ${imgs.map((src, i) => `
              <button type="button" data-pim-t="${i}" class="w-12 h-12 rounded-xl overflow-hidden shrink-0 border-2 ${i === idx ? 'border-[#0B2A5B] ring-2 ring-[#C5D7F5]' : 'border-slate-200 opacity-70'}">
                <img src="${src}" class="w-full h-full object-cover" />
              </button>
            `).join('')}
          </div>
        ` : ''}
        <div class="p-5 space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div>
              <span class="text-[11px] font-extrabold text-[#2563EB]">${escapeHtml(item.code || '')} ${cat ? `• ${escapeHtml(cat.name)}` : ''}</span>
              <h3 class="text-lg font-black text-[#0B2A5B]">${escapeHtml(item.name)}</h3>
            </div>
            <span class="px-2.5 py-1 rounded-xl text-xs font-black ${avail > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}">متاح ${avail}</span>
          </div>
          ${item.description ? `<p class="text-xs sm:text-sm text-slate-600 leading-relaxed">${escapeHtml(item.description)}</p>` : ''}
          ${avail > 0 ? `
            <button type="button" id="pim-add" class="w-full py-2.5 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-black shadow">
              ${inCart > 0 ? `+ إضافة قطعة أخرى (في الطلب: ${inCart})` : '+ إضافة لطلب الحجز'}
            </button>
          ` : ''}
        </div>
      </div>
    `;
    if (window.lucide) window.lucide.createIcons();
    modal.querySelector('#pim-active')?.addEventListener('click', () => openGalleryLightbox(imgs, item.name, idx));
    modal.querySelector('#pim-prev')?.addEventListener('click', () => { idx = (idx - 1 + imgs.length) % imgs.length; render(); });
    modal.querySelector('#pim-next')?.addEventListener('click', () => { idx = (idx + 1) % imgs.length; render(); });
    modal.querySelectorAll('[data-pim-t]').forEach((b) => { b.onclick = () => { idx = Number(b.dataset.pimT); render(); }; });
    modal.querySelector('#pim-add')?.addEventListener('click', () => { changeCartQty(item.id, 1); render(); });
  }

  modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('.pim-close')) modal.remove(); });
  document.body.appendChild(modal);
  render();
}
