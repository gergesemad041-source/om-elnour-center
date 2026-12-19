import {
  collection,
  doc,
  addDoc,
  getDoc,
  updateDoc,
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
  normalizeCode,
  normalizeCodePrefix,
  findDuplicateCodeItem,
  generateNextUniqueCode,
  getImagesList,
  mountMultiImageUploader,
  openGalleryLightbox,
  formatDateTimeAr,
  requireOnline,
  showToast,
  openArabicPrintReport
} from "./state.js";
import {
  PRODUCTION_STAGES,
  PRODUCTION_FINAL_META,
  getTodayISO,
  addDaysISO,
  formatArabicDate,
  generateBookingCode
} from "./booking-utils.js";

let unsubOrders = null;
let unsubInv = null;
let unsubCats = null;

const PROD_STATE = {
  orders: [],
  items: [],
  categories: [],
  activeTab: 'active', // active | archive
  searchQuery: '',
  stageFilter: 'all'
};

export function cleanupProductionListeners() {
  if (unsubOrders) { unsubOrders(); unsubOrders = null; }
  if (unsubInv) { unsubInv(); unsubInv = null; }
  if (unsubCats) { unsubCats(); unsubCats = null; }
}

// مزامنة مراحل تجهيز الوسيلة لحظياً داخل سجل المتابعة العام (bookingSlots) حتى تتابعها الأسرة بالكود أو الرقم
async function syncProductionToBookingSlot(bookingId, orderId, updates) {
  if (!bookingId) return;
  try {
    const slotRef = doc(db, 'bookingSlots', bookingId);
    const snap = await getDoc(slotRef);
    if (!snap.exists()) return;
    const data = snap.data();
    const list = Array.isArray(data.customItemsProgress) ? [...data.customItemsProgress] : [];
    const idx = list.findIndex((x) => x.orderId === orderId || (updates.customIndex !== undefined && x.customIndex === updates.customIndex));
    const entry = {
      orderId,
      customIndex: updates.customIndex ?? (idx >= 0 ? list[idx].customIndex : 0),
      name: updates.name,
      qty: updates.qty || 1,
      stages: updates.stages || [],
      finalStatus: updates.finalStatus || 'active',
      modificationNote: updates.modificationNote || '',
      updatedAtIso: new Date().toISOString()
    };
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);
    await updateDoc(slotRef, { customItemsProgress: list, updatedAt: serverTimestamp() });
  } catch (err) {
    console.warn('syncProductionToBookingSlot warning:', err);
  }
}

export function renderProductionView(container) {
  const canView =
    hasPerm('production', 'view') ||
    hasPerm('production', 'create') ||
    hasPerm('production', 'updateStages') ||
    hasPerm('production', 'finalize');

  if (!canView) {
    container.innerHTML = `<div class="bg-amber-50 text-amber-800 p-6 rounded-2xl font-bold text-center">لا تملك صلاحية عرض قسم تجهيز وسائل جديدة.</div>`;
    return;
  }

  const canCreate = hasPerm('production', 'create');
  const canExport = hasPerm('production', 'export');

  container.innerHTML = `
    <div class="space-y-5">
      <div class="bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-[#C5D7F5]/70 space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 class="text-xl font-black text-[#0B2A5B] flex items-center gap-2">
              <i data-lucide="hammer" class="w-6 h-6 text-indigo-600"></i>
              تجهيز وسائل جديدة
            </h2>
            <p class="text-xs text-slate-500 mt-0.5">متابعة تصنيع الوسائل الجديدة المطلوبة من الأسر بمراحلها المرنة (شراء خامات، عمل الوسيلة، معاينة، تعديل/إضافة، جاهز للتسليم) حتى الإدراج بالمحتوى أو التسليم النهائي.</p>
          </div>
          <div class="flex flex-wrap gap-2">
            ${canCreate ? `
              <button id="pr-btn-new" class="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow flex items-center gap-1.5">
                <i data-lucide="plus" class="w-4 h-4"></i>
                إضافة وسيلة للتجهيز
              </button>
            ` : ''}
            ${canExport ? `
              <button id="pr-exp-xl" class="px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold">Excel</button>
              <button id="pr-exp-pdf" class="px-3.5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold">PDF</button>
            ` : ''}
          </div>
        </div>
        <div id="pr-kpis" class="grid grid-cols-2 sm:grid-cols-4 gap-2.5"></div>
      </div>

      <div class="grid grid-cols-2 bg-white p-1.5 rounded-2xl shadow-xs border border-slate-200">
        <button data-pr-tab="active" class="py-2.5 rounded-xl text-xs sm:text-sm font-black transition">طلبات قيد التجهيز</button>
        <button data-pr-tab="archive" class="py-2.5 rounded-xl text-xs sm:text-sm font-black transition">الأرشيف والمنتهية</button>
      </div>

      <div id="pr-body"></div>
    </div>
  `;

  container.querySelector('#pr-btn-new')?.addEventListener('click', () => openManualProductionModal());
  container.querySelector('#pr-exp-xl')?.addEventListener('click', () => exportProductionExcel());
  container.querySelector('#pr-exp-pdf')?.addEventListener('click', () => exportProductionPdf());

  container.querySelectorAll('[data-pr-tab]').forEach((b) => {
    b.onclick = () => {
      PROD_STATE.activeTab = b.dataset.prTab;
      renderPrTab(container);
    };
  });

  cleanupProductionListeners();

  unsubOrders = onSnapshot(collection(db, 'productionOrders'), (snap) => {
    PROD_STATE.orders = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    renderPrKpis(container);
    renderPrTab(container);
  }, () => { if (!APP_STATE.user) return; showToast('تعذر تحميل طلبات التجهيز — تأكد من نشر قواعد Firestore الجديدة.', 'error'); });

  unsubInv = onSnapshot(collection(db, 'inventory'), (snap) => {
    PROD_STATE.items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }, () => {});

  unsubCats = onSnapshot(collection(db, 'categories'), (snap) => {
    PROD_STATE.categories = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
  }, () => {});

  renderPrKpis(container);
  renderPrTab(container);
}

function renderPrKpis(container) {
  const el = container.querySelector('#pr-kpis');
  if (!el) return;
  const active = PROD_STATE.orders.filter((o) => (o.finalStatus || 'active') === 'active');
  const ready = active.filter((o) => (o.stages || []).includes('ready_for_delivery')).length;
  const addedInv = PROD_STATE.orders.filter((o) => o.finalStatus === 'added_to_inventory' || o.finalStatus === 'added_to_inventory_handed').length;
  const deliveredPerm = PROD_STATE.orders.filter((o) => o.finalStatus === 'delivered_permanently').length;

  el.innerHTML = `
    <div class="bg-indigo-50 border border-indigo-200 rounded-2xl p-3">
      <p class="text-[11px] font-bold text-indigo-800">قيد التجهيز الآن</p>
      <p class="text-xl font-black text-indigo-900">${active.length}</p>
    </div>
    <div class="bg-emerald-50 border border-emerald-200 rounded-2xl p-3">
      <p class="text-[11px] font-bold text-emerald-700">جاهز للتسليم</p>
      <p class="text-xl font-black text-emerald-800">${ready}</p>
    </div>
    <div class="bg-[#EBF3FF]/70 border border-[#C5D7F5] rounded-2xl p-3">
      <p class="text-[11px] font-bold text-slate-600">أُضيف لمحتوى المركز</p>
      <p class="text-xl font-black text-[#0B2A5B]">${addedInv}</p>
    </div>
    <div class="bg-violet-50 border border-violet-200 rounded-2xl p-3">
      <p class="text-[11px] font-bold text-violet-800">سُلّم نهائياً للأسرة</p>
      <p class="text-xl font-black text-violet-900">${deliveredPerm}</p>
    </div>
  `;
}

function renderPrTab(container) {
  container.querySelectorAll('[data-pr-tab]').forEach((btn) => {
    const active = btn.dataset.prTab === PROD_STATE.activeTab;
    btn.className = `py-2.5 rounded-xl text-xs sm:text-sm font-black transition ${active ? 'bg-indigo-700 text-white shadow' : 'text-slate-600 hover:text-indigo-700'}`;
  });

  const body = container.querySelector('#pr-body');
  if (!body) return;

  const isActiveTab = PROD_STATE.activeTab === 'active';
  const qNorm = normalizeArabic(PROD_STATE.searchQuery);

  const filtered = PROD_STATE.orders.filter((o) => {
    const st = o.finalStatus || 'active';
    if (isActiveTab && st !== 'active') return false;
    if (!isActiveTab && st === 'active') return false;
    if (isActiveTab && PROD_STATE.stageFilter !== 'all' && !(o.stages || []).includes(PROD_STATE.stageFilter)) return false;
    if (qNorm) {
      const hay = normalizeArabic(`${o.name} ${o.description} ${o.requesterName} ${o.serviceName} ${o.churchName} ${o.bookingCode || ''}`);
      if (!hay.includes(qNorm)) return false;
    }
    return true;
  });

  const canUpdate = hasPerm('production', 'updateStages');
  const canFinalize = hasPerm('production', 'finalize');

  body.innerHTML = `
    <div class="space-y-4">
      <div class="flex flex-col sm:flex-row gap-2.5">
        <div class="relative flex-1">
          <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2"></i>
          <input id="pr-search" type="search" value="${escapeHtml(PROD_STATE.searchQuery)}"
            placeholder="ابحث باسم الوسيلة، الأسرة، الخادم، أو كود الحجز..."
            class="w-full pr-10 pl-4 py-2.5 rounded-2xl bg-white border border-slate-200 text-xs sm:text-sm font-semibold outline-none focus:border-indigo-600" />
        </div>
        ${isActiveTab ? `
          <select id="pr-stage-filter" class="px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 text-xs font-bold text-[#0B2A5B]">
            <option value="all" ${PROD_STATE.stageFilter === 'all' ? 'selected' : ''}>كل المراحل</option>
            ${PRODUCTION_STAGES.map((st) => `<option value="${st.key}" ${PROD_STATE.stageFilter === st.key ? 'selected' : ''}>${st.label}</option>`).join('')}
          </select>
        ` : ''}
      </div>

      ${filtered.length ? `
        <div class="space-y-4">
          ${filtered.map((o) => renderOrderCard(o, { canUpdate, canFinalize, isActiveTab })).join('')}
        </div>
      ` : `
        <div class="bg-white rounded-3xl p-10 text-center border border-slate-200 space-y-2">
          <p class="font-black text-[#0B2A5B]">${isActiveTab ? 'لا توجد وسائل قيد التجهيز حالياً' : 'الأرشيف فارغ حالياً'}</p>
          <p class="text-xs text-slate-500">
            ${isActiveTab
              ? 'فور موافقة المسؤول على أي حجز يحتوي على وسيلة غير موجودة، ستظهر هنا تلقائياً — أو يمكنك إضافة عمل جديد يدوياً بالأعلى.'
              : 'كل وسيلة يتم إدراجها ضمن المحتوى أو تسليمها نهائياً للأسرة تُحفظ هنا بسجلها الكامل.'}
          </p>
        </div>
      `}
    </div>
  `;

  body.querySelector('#pr-search').oninput = (e) => {
    PROD_STATE.searchQuery = e.target.value;
    renderPrTab(container);
  };
  body.querySelector('#pr-stage-filter')?.addEventListener('change', (e) => {
    PROD_STATE.stageFilter = e.target.value;
    renderPrTab(container);
  });

  // تبديل أي مرحلة (متعدد الاختيار + قابل للرجوع + تسجيل فوري في السجل بالاسم والتاريخ)
  body.querySelectorAll('[data-pr-toggle-stage]').forEach((btn) => {
    btn.onclick = () => {
      const order = PROD_STATE.orders.find((x) => x.id === btn.dataset.orderId);
      const stageKey = btn.dataset.prToggleStage;
      if (order) handleToggleStage(order, stageKey);
    };
  });

  body.querySelectorAll('[data-pr-money]').forEach((btn) => {
    btn.onclick = () => {
      const order = PROD_STATE.orders.find((x) => x.id === btn.dataset.prMoney);
      if (order) openMoneyAndNotesModal(order);
    };
  });

  body.querySelectorAll('[data-pr-history]').forEach((btn) => {
    btn.onclick = () => {
      const order = PROD_STATE.orders.find((x) => x.id === btn.dataset.prHistory);
      if (order) openHistoryModal(order);
    };
  });

  body.querySelectorAll('[data-pr-photo]').forEach((el) => {
    el.onclick = () => {
      const order = PROD_STATE.orders.find((x) => x.id === el.dataset.prPhoto);
      const imgs = getImagesList(order);
      if (imgs.length) openGalleryLightbox(imgs, order.name);
    };
  });

  body.querySelectorAll('[data-pr-manage-photos]').forEach((btn) => {
    btn.onclick = () => {
      const order = PROD_STATE.orders.find((x) => x.id === btn.dataset.prManagePhotos);
      if (order) openProductionPhotosModal(order);
    };
  });

  body.querySelectorAll('[data-pr-add-inv]').forEach((btn) => {
    btn.onclick = () => {
      const order = PROD_STATE.orders.find((x) => x.id === btn.dataset.prAddInv);
      if (order) openAddToInventoryModal(order);
    };
  });

  body.querySelectorAll('[data-pr-deliver-perm]').forEach((btn) => {
    btn.onclick = () => {
      const order = PROD_STATE.orders.find((x) => x.id === btn.dataset.prDeliverPerm);
      if (order) openDeliverPermanentlyModal(order);
    };
  });

  if (window.lucide) window.lucide.createIcons();
}

function renderOrderCard(o, { canUpdate, canFinalize, isActiveTab }) {
  const activeStages = Array.isArray(o.stages) ? o.stages : [];
  const finalMeta = PRODUCTION_FINAL_META[o.finalStatus || 'active'] || PRODUCTION_FINAL_META.active;
  const histCount = (o.history || []).length;
  const orgLabel = o.bookingType === 'external' ? (o.churchName || 'كنيسة خارجية') : (o.serviceName || 'كنيستنا');

  return `
    <div class="bg-white rounded-3xl p-4 sm:p-5 border ${isActiveTab ? 'border-indigo-200/90' : 'border-slate-200'} shadow-xs space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div class="flex items-start gap-3 min-w-0">
          ${(() => {
            const imgs = getImagesList(o);
            if (!imgs.length) {
              return `<div class="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 border border-indigo-100">
                <i data-lucide="hammer" class="w-6 h-6"></i>
              </div>`;
            }
            return `<div data-pr-photo="${o.id}" class="relative w-16 h-16 rounded-2xl overflow-hidden border border-indigo-200 cursor-pointer shrink-0 hover:opacity-90" title="اضغط لعرض كل الصور">
              <img src="${imgs[0]}" alt="${escapeHtml(o.name)}" class="w-full h-full object-cover" />
              ${imgs.length > 1 ? `<span class="absolute bottom-0.5 right-0.5 px-1.5 rounded-full bg-black/75 text-white text-[9px] font-black">${imgs.length}</span>` : ''}
            </div>`;
          })()}
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="font-black text-[#0B2A5B] text-base">${escapeHtml(o.name)}</h3>
              <span class="px-2 py-0.5 rounded-lg bg-[#EBF3FF] text-[#2563EB] text-xs font-black">العدد: ${o.qty || 1}</span>
              ${o.bookingCode ? `<span class="px-2 py-0.5 rounded-lg bg-[#0B2A5B] text-white text-[11px] font-black">${escapeHtml(o.bookingCode)}</span>` : `<span class="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 text-[10px] font-bold">عمل يدوي</span>`}
              <span class="px-2.5 py-0.5 rounded-full border text-[11px] font-extrabold ${finalMeta.badgeClass}">${finalMeta.label}</span>
            </div>
            <p class="text-xs text-slate-600 font-bold mt-1">
              الجهة: <span class="text-[#0B2A5B]">${escapeHtml(orgLabel)}</span>
              ${o.requesterName ? ` • مقدم الطلب: ${escapeHtml(o.requesterName)}` : ''}
              ${o.leaderName ? ` • الأمين/أبونا: ${escapeHtml(o.leaderName)}` : ''}
            </p>
            ${o.pickupDate ? `<p class="text-[11px] text-indigo-700 font-extrabold mt-0.5">موعد الحجز المطلوب: ${formatArabicDate(o.pickupDate)} ${o.returnDate ? `← ${formatArabicDate(o.returnDate)}` : ''}</p>` : ''}
            ${o.description ? `<p class="text-xs text-slate-600 mt-1.5 leading-relaxed bg-slate-50 p-2.5 rounded-xl border border-slate-200/70">${escapeHtml(o.description)}</p>` : ''}
          </div>
        </div>

        <!-- ملخص الفلوس والتكلفة -->
        <div class="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3 text-xs shrink-0 min-w-[165px] space-y-1">
          <p class="font-black text-emerald-900 flex items-center gap-1"><i data-lucide="banknote" class="w-3.5 h-3.5"></i> الماليات والتكلفة</p>
          <p class="text-slate-700">الخامات: <strong>${Number(o.materialsCost || 0)} ج</strong></p>
          <p class="text-slate-700">المطلوب: <strong>${Number(o.familyPrice || 0)} ج</strong></p>
          <p class="text-emerald-800">المدفوع: <strong>${Number(o.paidAmount || 0)} ج</strong></p>
        </div>
      </div>

      ${o.modificationNote ? `
        <div class="bg-rose-50 border border-rose-200 rounded-2xl p-3 text-xs text-rose-950 font-semibold">
          <strong>✏️ ملاحظة التعديل / الإضافة المطلوبة بعد المعاينة:</strong> ${escapeHtml(o.modificationNote)}
        </div>
      ` : ''}

      <!-- المراحل التفاعلية متعددة الاختيار (يمكن تفعيل أكثر من مرحلة معاً أو الرجوع لأي مرحلة) -->
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <p class="text-xs font-black text-[#0B2A5B]">مراحل التجهيز ${isActiveTab && canUpdate ? '(اضغط لتفعيل أو إلغاء أي مرحلة — يمكنك اختيار أكثر من مرحلة معاً)' : ''}:</p>
          ${o.inventoryCode ? `<span class="text-[11px] font-black text-emerald-700">كود المحتوى: ${escapeHtml(o.inventoryCode)}</span>` : ''}
        </div>
        <div class="flex flex-wrap gap-2">
          ${PRODUCTION_STAGES.map((st) => {
            const on = activeStages.includes(st.key);
            return `
              <button type="button"
                ${isActiveTab && canUpdate ? `data-pr-toggle-stage="${st.key}" data-order-id="${o.id}"` : 'disabled'}
                class="px-3 py-2 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition ${
                  on
                    ? `${st.badgeClass} ring-2 ring-offset-1 ring-indigo-300 shadow-xs`
                    : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'
                } ${isActiveTab && canUpdate ? 'cursor-pointer' : 'cursor-default opacity-85'}">
                <i data-lucide="${on ? 'check-square' : 'square'}" class="w-3.5 h-3.5"></i>
                <span>${st.label}</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <!-- أزرار التحكم والقرار النهائي -->
      <div class="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap gap-2">
          <button data-pr-history="${o.id}" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-extrabold flex items-center gap-1">
            <i data-lucide="history" class="w-3.5 h-3.5"></i>
            سجل الحركات (${histCount})
          </button>
          ${canUpdate ? `
            <button data-pr-manage-photos="${o.id}" class="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-extrabold flex items-center gap-1">
              <i data-lucide="images" class="w-3.5 h-3.5"></i>
              صور الوسيلة (${getImagesList(o).length})
            </button>
            <button data-pr-money="${o.id}" class="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-extrabold flex items-center gap-1">
              <i data-lucide="coins" class="w-3.5 h-3.5"></i>
              تعديل الفلوس والملاحظات
            </button>
          ` : ''}
        </div>

        ${isActiveTab && canFinalize ? `
          <div class="flex flex-wrap gap-2">
            <button data-pr-add-inv="${o.id}" class="px-4 py-2 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-black shadow flex items-center gap-1.5">
              <i data-lucide="boxes" class="w-4 h-4"></i>
              تم إضافته إلى المحتوى
            </button>
            <button data-pr-deliver-perm="${o.id}" class="px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-black shadow flex items-center gap-1.5">
              <i data-lucide="gift" class="w-4 h-4"></i>
              تم التسليم بشكل نهائي
            </button>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

async function handleToggleStage(order, stageKey) {
  if (!requireOnline()) return;
  const stageMeta = PRODUCTION_STAGES.find((s) => s.key === stageKey);
  if (!stageMeta) return;

  const current = Array.isArray(order.stages) ? [...order.stages] : [];
  const exists = current.includes(stageKey);
  let nextStages = exists ? current.filter((k) => k !== stageKey) : [...current, stageKey];
  let modNote = order.modificationNote || '';
  let detailMsg = exists ? `تم إلغاء مرحلة "${stageMeta.label}"` : `تم تفعيل مرحلة "${stageMeta.label}"`;

  // لو بيفتح مرحلة "تعديل / إضافة" نسأله عن التعديل المطلوب بعد المعاينة
  if (!exists && stageKey === 'modification') {
    const entered = prompt('اكتب تفاصيل التعديل أو الإضافة المطلوبة بعد المعاينة:', modNote);
    if (entered === null) return;
    modNote = entered.trim();
    if (modNote) detailMsg += ` — التفاصيل: ${modNote}`;
  }

  const nextHistory = [
    ...(order.history || []),
    {
      action: exists ? 'stage_removed' : 'stage_added',
      detail: detailMsg,
      by: APP_STATE.profile?.name || '',
      at: new Date().toISOString()
    }
  ];

  try {
    await updateDoc(doc(db, 'productionOrders', order.id), {
      stages: nextStages,
      modificationNote: modNote,
      history: nextHistory,
      updatedAt: serverTimestamp()
    });
    await syncProductionToBookingSlot(order.bookingId, order.id, {
      customIndex: order.customIndex,
      name: order.name,
      qty: order.qty,
      stages: nextStages,
      finalStatus: 'active',
      modificationNote: modNote
    });
    showToast(detailMsg, 'success');
  } catch {
    showToast('تعذر تحديث المرحلة.', 'error');
  }
}

function openMoneyAndNotesModal(order) {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">تحديث الفلوس والملاحظات</h3>
          <p class="text-[11px] text-[#C5D7F5]">${escapeHtml(order.name)}</p>
        </div>
        <button type="button" class="pm-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <form id="pm-form" class="p-5 space-y-3.5">
        <div class="grid grid-cols-3 gap-2.5">
          <div>
            <label class="block text-[11px] font-bold text-slate-700 mb-1">تكلفة الخامات</label>
            <input id="pm-mat" type="number" min="0" step="any" value="${order.materialsCost || 0}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-black" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-700 mb-1">المطلوب من الأسرة</label>
            <input id="pm-price" type="number" min="0" step="any" value="${order.familyPrice || 0}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-black" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-700 mb-1">المدفوع</label>
            <input id="pm-paid" type="number" min="0" step="any" value="${order.paidAmount || 0}" class="w-full px-3 py-2 rounded-xl border border-emerald-300 text-sm font-black text-emerald-700" />
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">ملاحظات التعديل / التنفيذ</label>
          <textarea id="pm-mod" rows="3" placeholder="أي ملاحظات عن الخامات أو التعديلات المطلوبة..."
            class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm">${escapeHtml(order.modificationNote || '')}</textarea>
        </div>
        <div class="flex justify-end gap-2">
          <button type="button" class="pm-close px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">إلغاء</button>
          <button type="submit" class="px-5 py-2 rounded-xl bg-[#0B2A5B] text-white text-xs font-black">حفظ</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.pm-close').forEach((x) => (x.onclick = () => modal.remove()));

  modal.querySelector('#pm-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    const materialsCost = Math.max(0, Number(modal.querySelector('#pm-mat').value || 0));
    const familyPrice = Math.max(0, Number(modal.querySelector('#pm-price').value || 0));
    const paidAmount = Math.max(0, Number(modal.querySelector('#pm-paid').value || 0));
    const modificationNote = modal.querySelector('#pm-mod').value.trim();

    const nextHistory = [
      ...(order.history || []),
      {
        action: 'money_updated',
        detail: `تحديث الماليات: خامات ${materialsCost} ج • مطلوب ${familyPrice} ج • مدفوع ${paidAmount} ج${modificationNote ? ' • ملاحظة: ' + modificationNote : ''}`,
        by: APP_STATE.profile?.name || '',
        at: new Date().toISOString()
      }
    ];

    try {
      await updateDoc(doc(db, 'productionOrders', order.id), {
        materialsCost, familyPrice, paidAmount, modificationNote, history: nextHistory, updatedAt: serverTimestamp()
      });
      await syncProductionToBookingSlot(order.bookingId, order.id, {
        customIndex: order.customIndex,
        name: order.name,
        qty: order.qty,
        stages: order.stages || [],
        finalStatus: order.finalStatus || 'active',
        modificationNote
      });
      showToast('تم حفظ التحديث في سجل الوسيلة.', 'success');
      modal.remove();
    } catch {
      showToast('تعذر الحفظ.', 'error');
    }
  };
}

// ===================== القرار النهائي 1: تم إضافته إلى المحتوى (بخيارين واضحين + منع تكرار الأكواد + كاميرا) =====================
function openAddToInventoryModal(order) {
  const autoCode = generateNextUniqueCode(PROD_STATE.items, 'IT');
  let finalImages = getImagesList(order);
  const defaultReturn = order.returnDate || addDaysISO(getTodayISO(), 7);

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[93vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">إدراج الوسيلة ضمن محتويات المركز</h3>
          <p class="text-[11px] text-[#C5D7F5]">ستُضاف الوسيلة تلقائياً لقسم المحتويات بالبيانات التي تحددها</p>
        </div>
        <button type="button" class="pi-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <form id="pi-form" class="p-5 overflow-y-auto space-y-4 flex-1">
        <!-- اختيار نوع الإدراج (حسب طلب المستخدم بدقة) -->
        <div class="bg-[#EBF3FF]/70 border border-[#C5D7F5] rounded-2xl p-3.5 space-y-2.5">
          <p class="text-xs font-black text-[#0B2A5B]">اختر حالة الوسيلة بعد إضافتها للمحتوى *</p>
          <label class="flex items-start gap-2.5 bg-white p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input type="radio" name="pi-outcome" value="added_to_inventory" checked class="w-4 h-4 mt-0.5 accent-[#0B2A5B]" />
            <div class="text-xs">
              <strong class="block text-[#0B2A5B]">1. إضافة للمحتوى فقط (متاح للحجز لأي أسرة)</strong>
              <span class="text-slate-500">تضاف للمخزون وتصبح متاحة فوراً في لينكات الحجز لكل الأسر.</span>
            </div>
          </label>
          <label class="flex items-start gap-2.5 bg-white p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input type="radio" name="pi-outcome" value="added_to_inventory_handed" class="w-4 h-4 mt-0.5 accent-teal-600" />
            <div class="text-xs">
              <strong class="block text-teal-900">2. إضافة للمحتوى + تم التسليم للأسرة الطالبة</strong>
              <span class="text-slate-500">تُضاف كملك لمركز أم النور، وتُسجّل فوراً كـ "تم التسليم للخادم" على الأسرة الطالبة لحين إرجاعها للمركز.</span>
            </div>
          </label>

          <div id="pi-return-wrap" class="hidden pt-1">
            <label class="block text-xs font-bold text-teal-900 mb-1">موعد الإرجاع المتوقع للمركز (للاستعارة الحالية)</label>
            <input id="pi-return-date" type="date" value="${defaultReturn}" class="w-full sm:w-56 px-3 py-2 rounded-xl border border-teal-300 bg-white text-xs font-black" />
          </div>
        </div>

        <!-- صور الوسيلة النهائية (متعددة - كاميرا + معرض) -->
        <div id="pi-multi-img-mount"></div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold text-slate-700 mb-1">اسم الوسيلة *</label>
            <input id="pi-name" type="text" required value="${escapeHtml(order.name || '')}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">الكود (غير مكرر) *</label>
            <div class="flex gap-1.5">
              <input id="pi-code" type="text" required dir="ltr" value="${escapeHtml(autoCode)}" class="flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-200 text-sm font-black uppercase" />
              <button type="button" id="pi-code-regen" title="توليد كود حسب بادئة القسم" class="px-2.5 rounded-xl bg-[#EBF3FF] hover:bg-[#C5D7F5] text-[#0B2A5B] text-xs font-black shrink-0">↻</button>
            </div>
            <p id="pi-code-err" class="hidden text-[11px] text-red-600 font-extrabold mt-1"></p>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold text-slate-700 mb-1">القسم</label>
            <select id="pi-cat" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-bold">
              <option value="">بدون قسم</option>
              ${PROD_STATE.categories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}${c.codePrefix ? ` (${escapeHtml(c.codePrefix)})` : ''}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">العدد *</label>
            <input id="pi-qty" type="number" min="1" required value="${order.qty || 1}" class="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm font-black" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">سعر الإيجار (كنيستنا)</label>
            <input id="pi-price" type="number" min="0" step="any" value="0" class="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm font-black" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-emerald-50/70 p-3.5 rounded-2xl border border-emerald-200">
          <div>
            <label class="block text-[11px] font-bold text-slate-700 mb-1">تكلفة الخامات (جنيه)</label>
            <input id="pi-mat-cost" type="number" min="0" step="any" value="${order.materialsCost || 0}" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-black" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-700 mb-1">المطلوب من الأسرة</label>
            <input id="pi-fam-price" type="number" min="0" step="any" value="${order.familyPrice || 0}" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-black" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-emerald-800 mb-1">المدفوع فعلياً</label>
            <input id="pi-paid" type="number" min="0" step="any" value="${order.paidAmount || 0}" class="w-full px-3 py-2 rounded-xl border border-emerald-300 bg-white text-xs font-black text-emerald-800" />
          </div>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">الوصف والتفاصيل</label>
          <textarea id="pi-desc" rows="2" class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm">${escapeHtml(order.description || '')}</textarea>
        </div>
      </form>

      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" class="pi-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
        <button type="submit" form="pi-form" id="pi-save-btn" class="px-6 py-2.5 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs sm:text-sm font-black shadow">
          تأكيد الإضافة للمحتوى
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  if (window.lucide) window.lucide.createIcons();
  modal.querySelectorAll('.pi-close').forEach((x) => (x.onclick = () => modal.remove()));

  modal.querySelectorAll('input[name="pi-outcome"]').forEach((r) => {
    r.onchange = () => {
      modal.querySelector('#pi-return-wrap').classList.toggle('hidden', r.value !== 'added_to_inventory_handed' || !r.checked);
    };
  });

  // فحص فوري لمنع تكرار الكود أثناء الكتابة
  const codeInp = modal.querySelector('#pi-code');
  const codeErr = modal.querySelector('#pi-code-err');
  const saveBtn = modal.querySelector('#pi-save-btn');
  const validateCode = () => {
    const dup = findDuplicateCodeItem(codeInp.value, PROD_STATE.items);
    if (dup) {
      codeErr.textContent = `هذا الكود مستخدم بالفعل في عنصر: "${dup.name}"`;
      codeErr.classList.remove('hidden');
      codeInp.classList.add('border-red-500', 'bg-red-50');
      saveBtn.disabled = true;
      return false;
    }
    codeErr.classList.add('hidden');
    codeInp.classList.remove('border-red-500', 'bg-red-50');
    saveBtn.disabled = false;
    return true;
  };
  let piCodeManual = false;
  const piCatSel = modal.querySelector('#pi-cat');
  const getPiCatPrefix = (cid) => {
    const c = PROD_STATE.categories.find((x) => x.id === cid);
    return normalizeCodePrefix(c?.codePrefix || '') || 'IT';
  };
  const regenPiCode = () => {
    codeInp.value = generateNextUniqueCode(PROD_STATE.items, getPiCatPrefix(piCatSel.value));
    validateCode();
  };
  piCatSel.onchange = () => { if (!piCodeManual) regenPiCode(); };
  modal.querySelector('#pi-code-regen').onclick = () => { piCodeManual = false; regenPiCode(); };
  codeInp.oninput = () => { piCodeManual = true; validateCode(); };
  validateCode();

  const piUploader = mountMultiImageUploader(modal.querySelector('#pi-multi-img-mount'), {
    initialImages: finalImages,
    maxImages: 12,
    maxTotalChars: 780000,
    maxDim: 560,
    quality: 0.70,
    targetMaxChars: 68000,
    title: 'صور الوسيلة النهائية (يمكنك تصوير أكثر من اتجاه أو صفحات مجلد)',
    onChange: (imgs) => { finalImages = imgs; }
  });

  modal.querySelector('#pi-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline() || !validateCode()) return;

    saveBtn.disabled = true;
    saveBtn.textContent = 'جاري الحفظ...';

    const outcome = modal.querySelector('input[name="pi-outcome"]:checked')?.value || 'added_to_inventory';
    const name = modal.querySelector('#pi-name').value.trim();
    const code = normalizeCode(codeInp.value);
    const categoryId = modal.querySelector('#pi-cat').value;
    const quantity = Math.max(1, Number(modal.querySelector('#pi-qty').value || 1));
    const price = Math.max(0, Number(modal.querySelector('#pi-price').value || 0));
    const description = modal.querySelector('#pi-desc').value.trim();
    const materialsCost = Math.max(0, Number(modal.querySelector('#pi-mat-cost').value || 0));
    const familyPrice = Math.max(0, Number(modal.querySelector('#pi-fam-price').value || 0));
    const paidAmount = Math.max(0, Number(modal.querySelector('#pi-paid').value || 0));

    try {
      const invRef = doc(collection(db, 'inventory'));
      const batch = writeBatch(db);

      batch.set(invRef, {
        name,
        code,
        categoryId,
        quantity,
        maintenanceQty: 0,
        maintenanceNote: '',
        price,
        externalPrice: price,
        showPriceInInternal: true,
        visibleInInternal: true,
        visibleInExternal: true,
        description,
        tags: [],
        image: piUploader.getImages()[0] || '',
        images: piUploader.getImages(),
        customFields: {},
        createdFromProductionId: order.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      const outcomeDetail = outcome === 'added_to_inventory_handed'
        ? `تم إضافته للمحتوى (${code}) وتم التسليم للأسرة الطالبة (مدفوع: ${paidAmount} ج)`
        : `تم إضافته للمحتوى (${code}) ومتاح للحجز لأي أسرة`;

      // إذا اختار "إضافة للمحتوى + تم التسليم للأسرة الطالبة" ننشئ سجل تسليم نشط (handed_over) عشان العدد يخصم من المتاح لحد ما يرجعوه
      let linkedHandoverBookingId = '';
      if (outcome === 'added_to_inventory_handed') {
        const pickupDate = getTodayISO();
        const returnDate = modal.querySelector('#pi-return-date').value || addDaysISO(pickupDate, 7);
        const bkRef = doc(collection(db, 'bookings'));
        linkedHandoverBookingId = bkRef.id;
        const bkCode = order.bookingCode ? `${order.bookingCode}-N` : generateBookingCode();
        const itemEntry = { itemId: invRef.id, code, name, qty: quantity, unitPrice: price };

        batch.set(bkRef, {
          code: bkCode,
          type: order.bookingType || 'internal',
          status: 'handed_over',
          pickupDate,
          pickupTime: '17:00',
          returnDate: returnDate >= pickupDate ? returnDate : pickupDate,
          returnTime: '19:00',
          days: 1,
          requesterName: order.requesterName || 'أسرة الكنيسة',
          requesterPhone: order.requesterPhone || '',
          leaderName: order.leaderName || '',
          leaderPhone: order.leaderPhone || '',
          serviceName: order.serviceName || '',
          churchName: order.churchName || 'كنيستنا',
          notes: `وسيلة جديدة تم تجهيزها وإدراجها لمحتوى المركز (${code}) وتسليمها للأسرة الطالبة.`,
          hasIdImage: false,
          items: [itemEntry],
          estimatedTotal: familyPrice,
          paidAmount,
          adminNote: 'تم التسليم من قسم تجهيز وسائل جديدة',
          handedOverBy: APP_STATE.profile?.name || '',
          handedOverAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });

        batch.set(doc(db, 'bookingSlots', bkRef.id), {
          bookingId: bkRef.id,
          code: bkCode,
          type: order.bookingType || 'internal',
          status: 'handed_over',
          pickupDate,
          pickupTime: '17:00',
          returnDate: returnDate >= pickupDate ? returnDate : pickupDate,
          returnTime: '19:00',
          items: [{ itemId: invRef.id, name, qty: quantity }],
          adminNote: 'تم التسليم للأسرة بعد التجهيز والإضافة للمحتوى',
          createdAtMs: Date.now(),
          updatedAt: serverTimestamp()
        });
      }

      const nextHistory = [
        ...(order.history || []),
        {
          action: outcome,
          detail: outcomeDetail,
          by: APP_STATE.profile?.name || '',
          at: new Date().toISOString()
        }
      ];

      batch.update(doc(db, 'productionOrders', order.id), {
        finalStatus: outcome,
        inventoryItemId: invRef.id,
        inventoryCode: code,
        linkedHandoverBookingId,
        image: piUploader.getImages()[0] || '',
        images: piUploader.getImages(),
        materialsCost,
        familyPrice,
        paidAmount,
        history: nextHistory,
        completedBy: APP_STATE.profile?.name || '',
        completedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      await batch.commit();
      await syncProductionToBookingSlot(order.bookingId, order.id, {
        customIndex: order.customIndex,
        name,
        qty: quantity,
        stages: order.stages || [],
        finalStatus: outcome,
        modificationNote: order.modificationNote || ''
      });

      showToast(
        outcome === 'added_to_inventory_handed'
          ? `تمت إضافة "${name}" للمحتوى (${code}) وتسجيل تسليمها للأسرة بنجاح!`
          : `تمت إضافة "${name}" لقسم المحتويات (${code}) بنجاح!`,
        'success'
      );
      modal.remove();
    } catch (err) {
      console.error(err);
      showToast('حدث خطأ أثناء الإضافة للمحتوى — تأكد من نشر قواعد Firestore.', 'error');
      saveBtn.disabled = false;
      saveBtn.textContent = 'تأكيد الإضافة للمحتوى';
    }
  };
}

// ===================== القرار النهائي 2: تم التسليم بشكل نهائي للأسرة (مع خانة الفلوس) =====================
function openDeliverPermanentlyModal(order) {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-violet-700 text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">تم التسليم بشكل نهائي للأسرة</h3>
          <p class="text-[11px] text-violet-100">${escapeHtml(order.name)}</p>
        </div>
        <button type="button" class="dp-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <form id="dp-form" class="p-5 space-y-4">
        <div class="bg-violet-50 border border-violet-200 rounded-2xl p-3 text-xs text-violet-950 font-semibold leading-relaxed">
          هذا الإجراء يعني أن الوسيلة أصبحت <strong>ملكية نهائية للأسرة</strong> ولن تُضاف لمخزون المركز، وسيتم حفظها في الأرشيف بكل بياناتها المالية.
        </div>

        <div class="grid grid-cols-3 gap-2.5">
          <div>
            <label class="block text-[11px] font-bold text-slate-700 mb-1">تكلفة الخامات</label>
            <input id="dp-mat" type="number" min="0" step="any" value="${order.materialsCost || 0}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-black" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-700 mb-1">المبلغ المطلوب</label>
            <input id="dp-price" type="number" min="0" step="any" value="${order.familyPrice || 0}" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-black" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-emerald-800 mb-1">المدفوع فعلياً *</label>
            <input id="dp-paid" type="number" min="0" step="any" required value="${order.paidAmount || order.familyPrice || 0}" class="w-full px-3 py-2 rounded-xl border border-emerald-300 text-sm font-black text-emerald-800" />
          </div>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">اسم المستلم / ملاحظة التسليم النهائي</label>
          <input id="dp-note" type="text" placeholder="مثال: استلمها أ/ مينا أمين الأسرة بالكامل"
            class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold" />
        </div>

        <div class="flex justify-end gap-2">
          <button type="button" class="dp-close px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">إلغاء</button>
          <button type="submit" class="px-6 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-black shadow">تأكيد التسليم النهائي</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.dp-close').forEach((x) => (x.onclick = () => modal.remove()));

  modal.querySelector('#dp-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;

    const materialsCost = Math.max(0, Number(modal.querySelector('#dp-mat').value || 0));
    const familyPrice = Math.max(0, Number(modal.querySelector('#dp-price').value || 0));
    const paidAmount = Math.max(0, Number(modal.querySelector('#dp-paid').value || 0));
    const deliveryNote = modal.querySelector('#dp-note').value.trim();

    const nextHistory = [
      ...(order.history || []),
      {
        action: 'delivered_permanently',
        detail: `تم التسليم بشكل نهائي للأسرة (المدفوع: ${paidAmount} ج)${deliveryNote ? ' — ' + deliveryNote : ''}`,
        by: APP_STATE.profile?.name || '',
        at: new Date().toISOString()
      }
    ];

    try {
      await updateDoc(doc(db, 'productionOrders', order.id), {
        finalStatus: 'delivered_permanently',
        materialsCost,
        familyPrice,
        paidAmount,
        deliveryNote,
        history: nextHistory,
        completedBy: APP_STATE.profile?.name || '',
        completedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      await syncProductionToBookingSlot(order.bookingId, order.id, {
        customIndex: order.customIndex,
        name: order.name,
        qty: order.qty,
        stages: order.stages || [],
        finalStatus: 'delivered_permanently',
        modificationNote: deliveryNote
      });
      showToast(`تم تسجيل التسليم النهائي لوسيلة "${order.name}" بنجاح.`, 'success');
      modal.remove();
    } catch {
      showToast('فشل حفظ التسليم النهائي.', 'error');
    }
  };
}

// ===================== إضافة عمل / وسيلة جديدة يدوياً =====================
function openManualProductionModal() {
  let conceptImages = [];
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-indigo-700 text-white flex items-center justify-between">
        <h3 class="font-black text-base">إضافة وسيلة جديدة للتجهيز (يدوي)</h3>
        <button type="button" class="mp-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <form id="mp-form" class="p-5 overflow-y-auto space-y-3.5 flex-1">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold text-slate-700 mb-1">اسم الوسيلة المطلوب تجهيزها *</label>
            <input id="mp-name" type="text" required placeholder="مثال: ماكيت فلك نوح / عروسة يونان" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">العدد *</label>
            <input id="mp-qty" type="number" min="1" value="1" required class="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm font-black" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">الأسرة / الجهة الطالبة</label>
            <input id="mp-service" type="text" placeholder="مثال: تالتة ورابعة ابتدائي / للمركز" class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">اسم مقدم الطلب (اختياري)</label>
            <input id="mp-req" type="text" placeholder="اسم الخادم أو الأمين" class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">الوصف والمقاسات والتفاصيل *</label>
          <textarea id="mp-desc" rows="2" required placeholder="اكتب كل تفاصيل الوسيلة المطلوب عملها..."
            class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"></textarea>
        </div>

        <div class="grid grid-cols-3 gap-2.5">
          <div>
            <label class="block text-[11px] font-bold text-slate-700 mb-1">تكلفة الخامات</label>
            <input id="mp-mat" type="number" min="0" step="any" value="0" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-black" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-700 mb-1">المطلوب من الأسرة</label>
            <input id="mp-price" type="number" min="0" step="any" value="0" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-black" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-700 mb-1">المدفوع</label>
            <input id="mp-paid" type="number" min="0" step="any" value="0" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-black" />
          </div>
        </div>

        <div id="mp-multi-img-mount"></div>
      </form>
      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" class="mp-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
        <button type="submit" form="mp-form" class="px-6 py-2 rounded-xl bg-indigo-700 text-white text-xs font-black">حفظ وإضافة للتجهيز</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  if (window.lucide) window.lucide.createIcons();
  modal.querySelectorAll('.mp-close').forEach((x) => (x.onclick = () => modal.remove()));

  const mpUploader = mountMultiImageUploader(modal.querySelector('#mp-multi-img-mount'), {
    initialImages: [],
    maxImages: 10,
    maxTotalChars: 740000,
    maxDim: 540,
    quality: 0.68,
    targetMaxChars: 65000,
    title: 'صور تصورية للوسيلة (اختياري — متعدد)',
    onChange: (imgs) => { conceptImages = imgs; }
  });

  modal.querySelector('#mp-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    try {
      await addDoc(collection(db, 'productionOrders'), {
        name: modal.querySelector('#mp-name').value.trim(),
        qty: Math.max(1, Number(modal.querySelector('#mp-qty').value || 1)),
        description: modal.querySelector('#mp-desc').value.trim(),
        image: mpUploader.getImages()[0] || '',
        images: mpUploader.getImages(),
        serviceName: modal.querySelector('#mp-service').value.trim() || 'مركز أم النور',
        churchName: 'كنيستنا',
        requesterName: modal.querySelector('#mp-req').value.trim(),
        requesterPhone: '',
        bookingId: '',
        bookingCode: '',
        bookingType: 'internal',
        source: 'manual',
        stages: ['buying_materials'],
        finalStatus: 'active',
        modificationNote: '',
        materialsCost: Math.max(0, Number(modal.querySelector('#mp-mat').value || 0)),
        familyPrice: Math.max(0, Number(modal.querySelector('#mp-price').value || 0)),
        paidAmount: Math.max(0, Number(modal.querySelector('#mp-paid').value || 0)),
        history: [{
          action: 'created',
          detail: 'تم إضافة الطلب يدوياً لقسم تجهيز وسائل جديدة',
          by: APP_STATE.profile?.name || '',
          at: new Date().toISOString()
        }],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      showToast('تمت إضافة الوسيلة لقسم التجهيز بنجاح.', 'success');
      modal.remove();
    } catch {
      showToast('تعذر الحفظ.', 'error');
    }
  };
}

function openHistoryModal(order) {
  const history = Array.isArray(order.history) ? [...order.history].reverse() : [];
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">سجل الحركات والمتابعة</h3>
          <p class="text-[11px] text-[#C5D7F5]">${escapeHtml(order.name)}</p>
        </div>
        <button type="button" class="hs-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <div class="p-5 overflow-y-auto space-y-2.5 flex-1">
        ${history.length ? history.map((h) => `
          <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 text-xs space-y-1">
            <p class="font-black text-[#0B2A5B]">${escapeHtml(h.detail || '')}</p>
            <div class="flex items-center justify-between text-[11px] text-slate-500 font-bold">
              <span>بواسطة: <strong class="text-indigo-700">${escapeHtml(h.by || 'النظام')}</strong></span>
              <span>${escapeHtml(formatDateTimeAr(h.at))}</span>
            </div>
          </div>
        `).join('') : `<p class="text-center text-xs text-slate-400 py-6">لا توجد حركات مسجلة.</p>`}
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('.hs-close')) modal.remove(); });
}

function openPhotoLightbox(src, title) {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl">
      <div class="px-4 py-3 bg-[#0B2A5B] text-white flex items-center justify-between text-xs font-black">
        <span>الصورة التصورية: ${escapeHtml(title)}</span>
        <button type="button" class="lb-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <img src="${src}" class="w-full max-h-[75vh] object-contain bg-slate-100" />
    </div>
  `;
  document.body.appendChild(modal);
  modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('.lb-close')) modal.remove(); });
}

function exportProductionExcel() {
  if (!window.XLSX) { showToast('مكتبة الإكسيل غير محملة.', 'error'); return; }
  const stageMap = Object.fromEntries(PRODUCTION_STAGES.map((s) => [s.key, s.label]));
  const rows = PROD_STATE.orders.map((o) => ({
    'اسم الوسيلة': o.name || '',
    'العدد': o.qty || 1,
    'الجهة / الأسرة': o.bookingType === 'external' ? (o.churchName || '') : (o.serviceName || ''),
    'مقدم الطلب': o.requesterName || '',
    'كود الحجز': o.bookingCode || 'يدوي',
    'الحالة': PRODUCTION_FINAL_META[o.finalStatus || 'active']?.label || '',
    'المراحل النشطة': (o.stages || []).map((k) => stageMap[k] || k).join(' + '),
    'تكلفة الخامات': o.materialsCost || 0,
    'المبلغ المطلوب': o.familyPrice || 0,
    'المدفوع': o.paidAmount || 0,
    'كود المحتوى': o.inventoryCode || ''
  }));
  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  window.XLSX.utils.book_append_sheet(wb, ws, 'تجهيز وسائل جديدة');
  window.XLSX.writeFile(wb, `تجهيز_وسائل_جديدة_مركز_ام_النور_${getTodayISO()}.xlsx`);
  showToast('تم تصدير سجل تجهيز الوسائل إلى إكسيل.', 'success');
}

function exportProductionPdf() {
  const stageMap = Object.fromEntries(PRODUCTION_STAGES.map((s) => [s.key, s.label]));
  openArabicPrintReport({
    title: 'تقرير تجهيز وسائل جديدة — مركز أم النور',
    subtitle: 'سجل الأعمال الجارية والمنتهية والماليات',
    headers: ['الوسيلة', 'العدد', 'الجهة', 'الحالة / المراحل', 'خامات', 'مدفوع'],
    rows: PROD_STATE.orders.map((o) => [
      o.name || '',
      String(o.qty || 1),
      o.bookingType === 'external' ? (o.churchName || '') : (o.serviceName || ''),
      (o.finalStatus || 'active') === 'active'
        ? ((o.stages || []).map((k) => stageMap[k] || k).join(' + ') || 'جديد')
        : (PRODUCTION_FINAL_META[o.finalStatus]?.label || ''),
      `${o.materialsCost || 0} ج`,
      `${o.paidAmount || 0} ج`
    ])
  });
}


// ===================== إدارة وإضافة عدة صور لطلب التجهيز في أي مرحلة =====================
function openProductionPhotosModal(order) {
  let imgs = getImagesList(order);
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-indigo-700 text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">صور الوسيلة / مراحل التجهيز</h3>
          <p class="text-[11px] text-indigo-100">${escapeHtml(order.name)}</p>
        </div>
        <button type="button" class="pp-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <div class="p-5 overflow-y-auto flex-1">
        <div id="pp-multi-mount"></div>
      </div>
      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" class="pp-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
        <button type="button" id="pp-save" class="px-6 py-2.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-black shadow">حفظ الصور</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.pp-close').forEach((x) => (x.onclick = () => modal.remove()));

  const uploader = mountMultiImageUploader(modal.querySelector('#pp-multi-mount'), {
    initialImages: imgs,
    maxImages: 12,
    maxTotalChars: 760000,
    maxDim: 560,
    quality: 0.70,
    targetMaxChars: 65000,
    title: 'صور الوسيلة (تصور، خامات، أثناء التنفيذ، معاينة، أو صفحات مجلد)',
    onChange: (next) => { imgs = next; }
  });

  modal.querySelector('#pp-save').onclick = async () => {
    if (!requireOnline()) return;
    const finalImgs = uploader.getImages();
    const nextHistory = [
      ...(order.history || []),
      {
        action: 'photos_updated',
        detail: `تم تحديث صور الوسيلة (${finalImgs.length} صورة)`,
        by: APP_STATE.profile?.name || '',
        at: new Date().toISOString()
      }
    ];
    try {
      await updateDoc(doc(db, 'productionOrders', order.id), {
        image: finalImgs[0] || '',
        images: finalImgs,
        history: nextHistory,
        updatedAt: serverTimestamp()
      });
      showToast('تم حفظ الصور بنجاح.', 'success');
      modal.remove();
    } catch {
      showToast('تعذر حفظ الصور — تأكد من الاتصال وحجم الصور.', 'error');
    }
  };
}
