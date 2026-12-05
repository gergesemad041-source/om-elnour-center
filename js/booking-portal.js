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
  BOOKING_STATUS_META,
  getTodayISO,
  addDaysISO,
  diffDaysInclusive,
  formatArabicDate,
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
  rules: { ...DEFAULT_BOOKING_RULES },
  customFields: [],
  categories: [],
  items: [],
  slots: [],
  pickupDate: getTodayISO(),
  returnDate: addDaysISO(getTodayISO(), 2),
  selectedCatId: 'all',
  searchQuery: '',
  cart: {}, // itemId -> qty
  loaded: { cfg: false, items: false, slots: false }
};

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
    if (snap.exists()) {
      PORTAL.rules = { ...DEFAULT_BOOKING_RULES, ...snap.data() };
    }
    renderPortal();
  }, () => {});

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
  if (!PORTAL.loaded.cfg || !PORTAL.loaded.items) return;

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

  // إذا تم بناء الهيكل بالفعل، نحدث فقط الإشعارات والكتالوج بدون تصفير البحث
  if (!document.getElementById('portal-dates-card')) {
    const today = getTodayISO();
    root.innerHTML = `
      <!-- شريط التنبيه والمواعيد -->
      <div class="bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-[#C5D7F5] space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold ${MODE === 'external' ? 'bg-teal-100 text-teal-800' : 'bg-[#EBF3FF] text-[#0B2A5B]'} w-fit">
            <i data-lucide="${MODE === 'external' ? 'church' : 'sparkles'}" class="w-3.5 h-3.5"></i>
            ${MODE === 'external' ? 'حجز الكنائس الخارجية (يتطلب صورة البطاقة الشخصية)' : 'حجز خدام كنيستنا'}
          </span>
          <button id="portal-btn-rules" class="text-xs font-extrabold text-[#2563EB] hover:underline flex items-center gap-1 w-fit">
            <i data-lucide="info" class="w-3.5 h-3.5"></i>
            مواعيد العمل وشروط الحجز
          </button>
        </div>
        <p id="portal-notice-text" class="text-xs sm:text-sm text-slate-700 leading-relaxed font-semibold"></p>
        <div class="bg-slate-50 rounded-2xl px-3.5 py-2.5 text-xs text-slate-600 flex items-start gap-2 border border-slate-200/70">
          <i data-lucide="clock" class="w-4 h-4 text-[#0B2A5B] shrink-0 mt-0.5"></i>
          <div><strong class="text-[#0B2A5B]">مواعيد الاستلام والتسليم:</strong> <span id="portal-hours-text"></span></div>
        </div>
      </div>

      <!-- الخطوة 1: اختيار التواريخ لحساب المتاح لحظياً -->
      <div id="portal-dates-card" class="bg-gradient-to-l from-[#0B2A5B] to-[#174082] text-white rounded-3xl p-4 sm:p-5 shadow-lg space-y-3">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <h2 class="text-sm sm:text-base font-black flex items-center gap-2">
            <i data-lucide="calendar-range" class="w-5 h-5 text-[#C5D7F5]"></i>
            1. حدد تاريخ الاستلام وتاريخ الإرجاع
          </h2>
          <span id="portal-days-badge" class="px-3 py-1 rounded-full bg-white/15 text-xs font-extrabold"></span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="bg-white/10 rounded-2xl p-3 border border-white/15">
            <label class="block text-[11px] text-[#C5D7F5] font-bold mb-1">تاريخ الاستلام من المركز</label>
            <input id="portal-pickup" type="date" min="${today}" value="${PORTAL.pickupDate}"
              class="w-full px-3 py-2 rounded-xl bg-white text-[#0B2A5B] text-sm font-extrabold outline-none" />
          </div>
          <div class="bg-white/10 rounded-2xl p-3 border border-white/15">
            <label class="block text-[11px] text-[#C5D7F5] font-bold mb-1">تاريخ الإرجاع للمركز</label>
            <input id="portal-return" type="date" min="${PORTAL.pickupDate}" value="${PORTAL.returnDate}"
              class="w-full px-3 py-2 rounded-xl bg-white text-[#0B2A5B] text-sm font-extrabold outline-none" />
          </div>
        </div>
        <p id="portal-date-warning" class="hidden text-xs bg-amber-400/20 border border-amber-300/40 text-amber-100 rounded-xl px-3 py-2 font-bold"></p>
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

    const pickupEl = document.getElementById('portal-pickup');
    const returnEl = document.getElementById('portal-return');

    const onDateChange = () => {
      const maxDays = Math.max(1, Number(PORTAL.rules.maxBookingDays || 7));
      let p = pickupEl.value || getTodayISO();
      if (p < getTodayISO()) { p = getTodayISO(); pickupEl.value = p; }
      returnEl.min = p;

      let r = returnEl.value || p;
      if (r < p) { r = p; returnEl.value = r; }

      const warnEl = document.getElementById('portal-date-warning');
      const days = diffDaysInclusive(p, r);
      if (days > maxDays) {
        r = addDaysISO(p, maxDays - 1);
        returnEl.value = r;
        warnEl.textContent = `الحد الأقصى لمدة الحجز المسموح بها هو ${maxDays} أيام — تم ضبط تاريخ الإرجاع تلقائياً.`;
        warnEl.classList.remove('hidden');
      } else {
        warnEl.classList.add('hidden');
      }

      PORTAL.pickupDate = p;
      PORTAL.returnDate = r;
      reconcileCartWithAvailability();
      updateDatesHeader();
      renderCatalog();
      updateCartBar();
    };

    pickupEl.addEventListener('change', onDateChange);
    returnEl.addEventListener('change', onDateChange);

    document.getElementById('portal-search').addEventListener('input', (e) => {
      PORTAL.searchQuery = e.target.value;
      renderCatalog();
    });
  }

  document.getElementById('portal-notice-text').textContent = PORTAL.rules.noticeBanner || '';
  document.getElementById('portal-hours-text').textContent = PORTAL.rules.workingHours || '';
  updateDatesHeader();
  renderCategoriesBar();
  renderCatalog();
  updateCartBar();
  if (window.lucide) window.lucide.createIcons();
}

function updateDatesHeader() {
  const badge = document.getElementById('portal-days-badge');
  if (!badge) return;
  const days = diffDaysInclusive(PORTAL.pickupDate, PORTAL.returnDate);
  badge.textContent = `مدة الحجز: ${days} ${days === 1 ? 'يوم' : days === 2 ? 'يومان' : days <= 10 ? 'أيام' : 'يوماً'}`;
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
        <p class="font-black text-[#0B2A5B]">لا توجد وسائل مطابقة للبحث حالياً</p>
        <p class="text-xs text-slate-500 mt-1">جرّب كلمة بحث أخرى أو اختر "كل الأقسام".</p>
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

  grid.querySelectorAll('[data-cart-add]').forEach((btn) => {
    btn.onclick = () => changeCartQty(btn.dataset.cartAdd, 1);
  });
  grid.querySelectorAll('[data-cart-inc]').forEach((btn) => {
    btn.onclick = () => changeCartQty(btn.dataset.cartInc, 1);
  });
  grid.querySelectorAll('[data-cart-dec]').forEach((btn) => {
    btn.onclick = () => changeCartQty(btn.dataset.cartDec, -1);
  });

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
    `${detailed.length} أصناف (${totalPieces} قطعة) — ${formatArabicDate(PORTAL.pickupDate)} ← ${formatArabicDate(PORTAL.returnDate)}`;
  document.getElementById('portal-cart-total').textContent =
    totalAmount > 0 ? `الإجمالي التقديري: ${totalAmount} جنيه` : 'بدون رسوم ثابتة / حسب البركة';
}

// ===================== نافذة إتمام طلب الحجز =====================
function openCheckoutModal() {
  const detailed = getCartDetailedItems();
  if (!detailed.length) return;

  const days = diffDaysInclusive(PORTAL.pickupDate, PORTAL.returnDate);
  const totalAmount = calcCartTotal(detailed, MODE, PORTAL.config.pricingMode, days);
  const services = Array.isArray(PORTAL.rules.internalServices) && PORTAL.rules.internalServices.length
    ? PORTAL.rules.internalServices
    : DEFAULT_BOOKING_RULES.internalServices;

  let idCardDataUrl = '';
  let idAiResult = null;

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[93vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">تأكيد وإرسال طلب الحجز</h3>
          <p class="text-[11px] text-[#C5D7F5]">${formatArabicDate(PORTAL.pickupDate)} حتى ${formatArabicDate(PORTAL.returnDate)} (${days} ${days === 1 ? 'يوم' : 'أيام'})</p>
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

          <!-- صورة البطاقة الشخصية (مطلوبة للكنائس الخارجية) -->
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
          <textarea id="co-notes" rows="2" placeholder="أي تفاصيل عن موعد الاستلام أو احتياجات إضافية..."
            class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"></textarea>
        </div>

        <label class="flex items-start gap-2.5 bg-slate-50 p-3 rounded-2xl border border-slate-200 cursor-pointer text-xs font-bold text-slate-700">
          <input id="co-agree" type="checkbox" required class="w-4 h-4 mt-0.5 shrink-0" />
          <span>أتعهد بالالتزام بمواعيد الاستلام والإرجاع والمحافظة على جميع أدوات مركز أم النور بحالتها السليمة.</span>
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

  // معالجة صورة البطاقة + فحص Gemini الآمن للكنائس الخارجية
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

  // إرسال الحجز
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
    if (MODE === 'external' && !idCardDataUrl) {
      showToast('يجب رفع صورة البطاقة الشخصية لإتمام حجز الكنائس الخارجية.', 'error');
      return;
    }

    // إعادة التحقق النهائي من التوفر قبل الحفظ لمنع أي تعارض لحظي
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
        returnDate: PORTAL.returnDate,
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
        returnDate: PORTAL.returnDate,
        items: itemsPayload.map((x) => ({ itemId: x.itemId, name: x.name, qty: x.qty })),
        adminNote: '',
        updatedAt: serverTimestamp()
      };

      const batch = writeBatch(db);
      batch.set(bookingRef, bookingDoc);
      batch.set(slotRef, slotDoc);

      if (MODE === 'external') {
        const idRef = doc(db, 'bookingIds', bookingRef.id);
        batch.set(idRef, {
          bookingId: bookingRef.id,
          code,
          idImage: idCardDataUrl,
          aiVerification: idAiResult || { checked: false },
          createdAt: serverTimestamp()
        });
      }

      await batch.commit();

      // تفريغ السلة وعرض شاشة التأكيد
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

  const waMsg = `سلام ونعمة، قمت بعمل طلب حجز في مركز أم النور:\nكود الحجز: ${booking.code}\nالاسم: ${booking.requesterName}\nالفترة: ${booking.pickupDate} إلى ${booking.returnDate}\nعدد الأصناف: ${booking.items.length}`;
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
        <p><strong>الاستلام:</strong> ${formatArabicDate(booking.pickupDate)}</p>
        <p><strong>الإرجاع:</strong> ${formatArabicDate(booking.returnDate)}</p>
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
          <p><strong>الفترة:</strong> ${formatArabicDate(d.pickupDate)} ← ${formatArabicDate(d.returnDate)}</p>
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
  const termsLines = String(PORTAL.rules.terms || '').split('\n').filter(Boolean);
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <h3 class="font-black text-base">مواعيد العمل وشروط الحجز</h3>
        <button class="rl-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <div class="p-5 space-y-4 text-xs sm:text-sm text-slate-700 leading-relaxed">
        <div class="bg-[#EBF3FF] p-3.5 rounded-2xl border border-[#C5D7F5]">
          <strong class="block text-[#0B2A5B] mb-1">مواعيد الاستلام والتسليم:</strong>
          ${escapeHtml(PORTAL.rules.workingHours || '')}
        </div>
        <div>
          <strong class="block text-[#0B2A5B] mb-2">تعليمات وشروط الاستعارة:</strong>
          <ul class="space-y-1.5 list-disc pr-5">
            ${termsLines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}
          </ul>
        </div>
        <p class="text-xs text-slate-500 font-bold">الحد الأقصى لمدة الحجز: ${PORTAL.rules.maxBookingDays || 7} أيام.</p>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('.rl-close')) modal.remove(); });
}

// ===================== مساعد التحضير الذكي داخل لينك حجز كنيستنا =====================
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
