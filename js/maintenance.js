import {
  collection,
  doc,
  addDoc,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import {
  APP_STATE,
  hasPerm,
  escapeHtml,
  normalizeArabic,
  formatDateTimeAr,
  getImagesList,
  openGalleryLightbox,
  requireOnline,
  showToast,
  openArabicPrintReport
} from "./state.js";
import { getTodayISO } from "./booking-utils.js";

let unsubInv = null;
let unsubLogs = null;
let unsubUsers = null;
let unsubManualServants = null;

const MAINT_STATE = {
  items: [],
  logs: [],
  servants: [],
  manualServants: [],
  activeTab: 'active', // active | logs
  searchQuery: '',
  logActionFilter: 'all' // all | entered | repaired | damaged
};

const ACTION_META = {
  entered: { label: 'دخول صيانة', badgeClass: 'bg-amber-100 text-amber-800 border-amber-200' },
  repaired: { label: 'تم الإصلاح وعاد للمخزون', badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  damaged: { label: 'تلف نهائي (خُصم من الإجمالي)', badgeClass: 'bg-red-100 text-red-700 border-red-200' }
};

export function cleanupMaintenanceListeners() {
  if (unsubInv) { unsubInv(); unsubInv = null; }
  if (unsubLogs) { unsubLogs(); unsubLogs = null; }
  if (unsubUsers) { unsubUsers(); unsubUsers = null; }
  if (unsubManualServants) { unsubManualServants(); unsubManualServants = null; }
}

function getAllServantNames() {
  const set = new Set();
  if (APP_STATE.profile?.name) set.add(APP_STATE.profile.name);
  for (const u of MAINT_STATE.servants) {
    if (u.status === 'active' && u.name) set.add(u.name);
  }
  for (const m of MAINT_STATE.manualServants) {
    if (m.name) set.add(m.name);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
}

export function renderMaintenanceView(container) {
  const canView = hasPerm('maintenance', 'view') || hasPerm('maintenance', 'resolve') || hasPerm('maintenance', 'writeOff');
  if (!canView) {
    container.innerHTML = `<div class="bg-amber-50 text-amber-800 p-6 rounded-2xl font-bold text-center">لا تملك صلاحية عرض قسم الصيانة.</div>`;
    return;
  }

  const canEnterMaint = hasPerm('inventory', 'maintenance');

  container.innerHTML = `
    <div class="space-y-5">
      <div class="bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-[#C5D7F5]/70 space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 class="text-xl font-black text-[#0B2A5B] flex items-center gap-2">
              <i data-lucide="wrench" class="w-6 h-6 text-amber-600"></i>
              إدارة الصيانة والتوالف
            </h2>
            <p class="text-xs text-slate-500 mt-0.5">متابعة كل القطع تحت الصيانة، فك الصيانة وإرجاعها للمخزون باسم الخادم، أو تسجيل التلف النهائي والخصم التلقائي.</p>
          </div>
          <div class="flex flex-wrap gap-2">
            ${canEnterMaint ? `
              <button id="mt-btn-add-manual" class="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black shadow flex items-center gap-1.5">
                <i data-lucide="plus" class="w-4 h-4"></i>
                إدخال قطعة للصيانة
              </button>
            ` : ''}
          </div>
        </div>
        <div id="mt-kpis" class="grid grid-cols-2 sm:grid-cols-4 gap-2.5"></div>
      </div>

      <div class="grid grid-cols-2 bg-white p-1.5 rounded-2xl shadow-xs border border-slate-200">
        <button data-mt-tab="active" class="py-2.5 rounded-xl text-xs sm:text-sm font-black transition">قطع تحت الصيانة الآن</button>
        <button data-mt-tab="logs" class="py-2.5 rounded-xl text-xs sm:text-sm font-black transition">سجل الصيانة والتوالف (الأرشيف)</button>
      </div>

      <div id="mt-body"></div>
    </div>
  `;

  container.querySelector('#mt-btn-add-manual')?.addEventListener('click', () => openEnterMaintenanceModal());
  container.querySelectorAll('[data-mt-tab]').forEach((btn) => {
    btn.onclick = () => {
      MAINT_STATE.activeTab = btn.dataset.mtTab;
      renderMtTab(container);
    };
  });

  cleanupMaintenanceListeners();

  unsubInv = onSnapshot(collection(db, 'inventory'), (snap) => {
    MAINT_STATE.items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
    renderMtKpis(container);
    renderMtTab(container);
  }, () => { if (!APP_STATE.user) return; showToast('تعذر تحميل بيانات المخزون للصيانة.', 'error'); });

  unsubLogs = onSnapshot(collection(db, 'maintenanceLogs'), (snap) => {
    MAINT_STATE.logs = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    renderMtKpis(container);
    renderMtTab(container);
  }, () => { if (!APP_STATE.user) return; showToast('تعذر تحميل سجل الصيانة — تأكد من نشر قواعد Firestore الجديدة.', 'error'); });

  if (hasPerm('maintenance', 'resolve') || hasPerm('maintenance', 'writeOff')) {
    unsubUsers = onSnapshot(query(collection(db, 'users'), where('hiddenFromLists', '==', false)), (snap) => {
      MAINT_STATE.servants = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }, () => {});
    unsubManualServants = onSnapshot(collection(db, 'trackingServants'), (snap) => {
      MAINT_STATE.manualServants = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }, () => {});
  }

  renderMtKpis(container);
  renderMtTab(container);
}

function renderMtKpis(container) {
  const el = container.querySelector('#mt-kpis');
  if (!el) return;
  const activeItems = MAINT_STATE.items.filter((it) => Number(it.maintenanceQty || 0) > 0);
  const totalMaintPieces = activeItems.reduce((s, it) => s + Number(it.maintenanceQty || 0), 0);
  const totalRepaired = MAINT_STATE.logs.filter((l) => l.action === 'repaired').reduce((s, l) => s + Number(l.qty || 0), 0);
  const totalDamaged = MAINT_STATE.logs.filter((l) => l.action === 'damaged').reduce((s, l) => s + Number(l.qty || 0), 0);

  el.innerHTML = `
    <div class="bg-amber-50 border border-amber-200 rounded-2xl p-3">
      <p class="text-[11px] font-bold text-amber-800">قطع تحت الصيانة الآن</p>
      <p class="text-xl font-black text-amber-900">${totalMaintPieces}</p>
    </div>
    <div class="bg-[#EBF3FF]/70 border border-[#C5D7F5] rounded-2xl p-3">
      <p class="text-[11px] font-bold text-slate-600">أصناف بها صيانة</p>
      <p class="text-xl font-black text-[#0B2A5B]">${activeItems.length}</p>
    </div>
    <div class="bg-emerald-50 border border-emerald-200 rounded-2xl p-3">
      <p class="text-[11px] font-bold text-emerald-700">إجمالي ما تم إصلاحه</p>
      <p class="text-xl font-black text-emerald-800">${totalRepaired}</p>
    </div>
    <div class="bg-red-50 border border-red-200 rounded-2xl p-3">
      <p class="text-[11px] font-bold text-red-700">تلف نهائي (مخصوم)</p>
      <p class="text-xl font-black text-red-700">${totalDamaged}</p>
    </div>
  `;
}

function renderMtTab(container) {
  container.querySelectorAll('[data-mt-tab]').forEach((btn) => {
    const active = btn.dataset.mtTab === MAINT_STATE.activeTab;
    btn.className = `py-2.5 rounded-xl text-xs sm:text-sm font-black transition ${active ? 'bg-amber-600 text-white shadow' : 'text-slate-600 hover:text-amber-700'}`;
  });

  const body = container.querySelector('#mt-body');
  if (!body) return;
  if (MAINT_STATE.activeTab === 'active') renderActiveMaintenanceTab(body);
  else renderMaintenanceLogsTab(body);

  if (window.lucide) window.lucide.createIcons();
}

function renderActiveMaintenanceTab(body) {
  const canResolve = hasPerm('maintenance', 'resolve');
  const canWriteOff = hasPerm('maintenance', 'writeOff');
  const qNorm = normalizeArabic(MAINT_STATE.searchQuery);

  const list = MAINT_STATE.items.filter((it) => {
    if (Number(it.maintenanceQty || 0) <= 0) return false;
    if (qNorm && !normalizeArabic(`${it.name} ${it.code} ${it.maintenanceNote || ''}`).includes(qNorm)) return false;
    return true;
  });

  body.innerHTML = `
    <div class="space-y-4">
      <div class="relative">
        <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2"></i>
        <input id="mt-search-active" type="search" value="${escapeHtml(MAINT_STATE.searchQuery)}"
          placeholder="ابحث باسم الصنف، الكود، أو سبب الصيانة..."
          class="w-full pr-10 pl-4 py-2.5 rounded-2xl bg-white border border-slate-200 text-sm font-semibold outline-none focus:border-amber-600" />
      </div>

      ${list.length ? `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${list.map((it) => {
            const qty = Number(it.quantity || 0);
            const maint = Number(it.maintenanceQty || 0);
            const avail = Math.max(0, qty - maint);
            return `
              <div class="bg-white rounded-3xl p-4 sm:p-5 border border-amber-200/90 shadow-xs flex flex-col gap-3">
                <div class="flex items-start gap-3">
                  ${(() => {
                    const imgs = getImagesList(it);
                    return `<div data-mt-gallery="${it.id}" class="relative w-16 h-16 rounded-2xl bg-[#EBF3FF] overflow-hidden shrink-0 flex items-center justify-center border border-[#C5D7F5] ${imgs.length ? 'cursor-pointer' : ''}">
                      ${imgs.length
                        ? `<img src="${imgs[0]}" alt="${escapeHtml(it.name)}" class="w-full h-full object-cover" />` + (imgs.length > 1 ? `<span class="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/70 text-white text-[9px] font-black">${imgs.length}</span>` : '')
                        : `<i data-lucide="wrench" class="w-6 h-6 text-amber-600"></i>`}
                    </div>`;
                  })()}
                  <div class="flex-1 min-w-0">
                    <div class="flex items-center justify-between gap-2">
                      <span class="px-2 py-0.5 rounded-lg bg-[#0B2A5B] text-white text-[10px] font-black">${escapeHtml(it.code || '—')}</span>
                      <span class="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-xs font-black">تحت الصيانة: ${maint}</span>
                    </div>
                    <h3 class="font-black text-[#0B2A5B] text-sm sm:text-base mt-1 truncate">${escapeHtml(it.name)}</h3>
                    <p class="text-[11px] text-slate-500 font-bold">إجمالي المخزون: ${qty} • متاح حالياً: ${avail}</p>
                  </div>
                </div>

                ${it.maintenanceNote ? `
                  <div class="bg-amber-50/70 border border-amber-200 rounded-2xl p-3 text-xs text-amber-950 font-semibold">
                    <strong>سبب العطل / ملاحظة:</strong> ${escapeHtml(it.maintenanceNote)}
                  </div>
                ` : ''}

                <div class="mt-auto pt-3 border-t border-slate-100 flex flex-wrap gap-2 justify-end">
                  ${canResolve ? `
                    <button data-mt-resolve="${it.id}" class="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow">
                      <i data-lucide="check-circle-2" class="w-4 h-4"></i>
                      فك الصيانة (تم الإصلاح)
                    </button>
                  ` : ''}
                  ${canWriteOff ? `
                    <button data-mt-damage="${it.id}" class="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-black flex items-center justify-center gap-1.5">
                      <i data-lucide="x-octagon" class="w-4 h-4"></i>
                      تلف نهائي (خصم)
                    </button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      ` : `
        <div class="bg-white rounded-3xl p-10 text-center border border-slate-200 space-y-2">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <i data-lucide="check-circle" class="w-7 h-7"></i>
          </div>
          <p class="font-black text-[#0B2A5B]">لا توجد قطع تحت الصيانة حالياً</p>
          <p class="text-xs text-slate-500">أي قطعة يتم تحويلها للصيانة من قسم المحتويات أو من مرتجعات الحجوزات ستظهر هنا فوراً.</p>
        </div>
      `}
    </div>
  `;

  body.querySelector('#mt-search-active').oninput = (e) => {
    MAINT_STATE.searchQuery = e.target.value;
    renderActiveMaintenanceTab(body);
    if (window.lucide) window.lucide.createIcons();
  };

  body.querySelectorAll('[data-mt-gallery]').forEach((el) => {
    el.onclick = () => {
      const it = MAINT_STATE.items.find((x) => x.id === el.dataset.mtGallery);
      const imgs = getImagesList(it);
      if (imgs.length) openGalleryLightbox(imgs, it.name);
    };
  });

  body.querySelectorAll('[data-mt-resolve]').forEach((b) => {
    b.onclick = () => {
      const it = MAINT_STATE.items.find((x) => x.id === b.dataset.mtResolve);
      if (it) openActionModal(it, 'repaired');
    };
  });

  body.querySelectorAll('[data-mt-damage]').forEach((b) => {
    b.onclick = () => {
      const it = MAINT_STATE.items.find((x) => x.id === b.dataset.mtDamage);
      if (it) openActionModal(it, 'damaged');
    };
  });
}

function openActionModal(item, mode) {
  const isRepair = mode === 'repaired';
  const maxQty = Number(item.maintenanceQty || 0);
  const servantList = getAllServantNames();

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
      <div class="px-5 py-4 ${isRepair ? 'bg-emerald-700' : 'bg-red-700'} text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">${isRepair ? 'فك الصيانة (تم الإصلاح)' : 'تسجيل تلف نهائي وخصم من المخزون'}</h3>
          <p class="text-[11px] opacity-90">${escapeHtml(item.name)} (${escapeHtml(item.code || '')})</p>
        </div>
        <button type="button" class="ma-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <form id="ma-form" class="p-5 space-y-4">
        <div class="${isRepair ? 'bg-emerald-50 border-emerald-200 text-emerald-950' : 'bg-red-50 border-red-200 text-red-950'} border rounded-2xl p-3 text-xs leading-relaxed font-semibold">
          ${isRepair
            ? 'القطع التي تم إصلاحها ستعود فوراً إلى العدد المتاح للحجز في المحتويات، مع حفظ اسم الخادم والتاريخ في سجل الصيانة.'
            : 'سيتم خصم هذا العدد نهائياً من العدد الإجمالي للصنف في المخزون (وإذا وصل العدد إلى 0 سيبقى الصنف مسجلاً بعدد 0 كمرجع في الأرشيف).'}
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">
            ${isRepair ? `عدد القطع التي تم إصلاحها (المتاح في الصيانة: ${maxQty})` : `عدد القطع التالفة نهائياً (المتاح في الصيانة: ${maxQty})`} *
          </label>
          <input id="ma-qty" type="number" min="1" max="${maxQty}" required value="${maxQty}"
            class="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-black text-[#0B2A5B]" />
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">
            ${isRepair ? 'اسم الخادم الذي قام بالصيانة *' : 'اسم الخادم الذي عاين التلف *'}
          </label>
          <select id="ma-servant-sel" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-bold text-[#0B2A5B] mb-2">
            ${servantList.map((n) => `<option value="${escapeHtml(n)}" ${n === APP_STATE.profile?.name ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
            <option value="__custom__">اسم آخر (كتابة يدوية)...</option>
          </select>
          <input id="ma-servant-custom" type="text" placeholder="اكتب اسم الخادم..."
            class="hidden w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-bold" />
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">${isRepair ? 'تفاصيل الإصلاح (اختياري)' : 'سبب التلف النهائي *'}</label>
          <textarea id="ma-note" rows="2" ${isRepair ? '' : 'required'} placeholder="${isRepair ? 'مثال: تم لحام الجزء المكسور / خياطة...' : 'مثال: كسر غير قابل للإصلاح / تلف كامل...'}"
            class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"></textarea>
        </div>

        <div class="flex justify-end gap-2 pt-1">
          <button type="button" class="ma-close px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">إلغاء</button>
          <button type="submit" id="ma-submit" class="px-6 py-2.5 rounded-xl ${isRepair ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'} text-white text-xs font-black shadow">
            ${isRepair ? 'تأكيد الإصلاح وإرجاع للمخزون' : 'تأكيد التلف والخصم النهائي'}
          </button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.ma-close').forEach((x) => (x.onclick = () => modal.remove()));

  const sel = modal.querySelector('#ma-servant-sel');
  const cust = modal.querySelector('#ma-servant-custom');
  sel.onchange = () => {
    const isC = sel.value === '__custom__';
    cust.classList.toggle('hidden', !isC);
    cust.required = isC;
  };

  modal.querySelector('#ma-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;

    const actQty = Math.max(1, Math.min(maxQty, Number(modal.querySelector('#ma-qty').value || 1)));
    const performedBy = sel.value === '__custom__' ? cust.value.trim() : sel.value;
    if (!performedBy) { showToast('برجاء تحديد اسم الخادم.', 'error'); return; }
    const note = modal.querySelector('#ma-note').value.trim();

    const btn = modal.querySelector('#ma-submit');
    btn.disabled = true;
    btn.textContent = 'جاري الحفظ...';

    try {
      const oldQty = Math.max(0, Number(item.quantity || 0));
      const oldMaint = Math.max(0, Number(item.maintenanceQty || 0));
      const newMaint = Math.max(0, oldMaint - actQty);
      const newQty = isRepair ? oldQty : Math.max(0, oldQty - actQty);

      const batch = writeBatch(db);
      batch.update(doc(db, 'inventory', item.id), {
        quantity: newQty,
        maintenanceQty: newMaint,
        maintenanceNote: newMaint > 0 ? (item.maintenanceNote || '') : '',
        updatedAt: serverTimestamp()
      });

      const logRef = doc(collection(db, 'maintenanceLogs'));
      batch.set(logRef, {
        itemId: item.id,
        itemCode: item.code || '',
        itemName: item.name || '',
        action: mode,
        qty: actQty,
        remainingQuantity: newQty,
        remainingMaintQty: newMaint,
        performedBy,
        recordedBy: APP_STATE.profile?.name || '',
        note,
        source: 'maintenance_module',
        createdAt: serverTimestamp()
      });

      await batch.commit();
      showToast(
        isRepair
          ? `تم فك صيانة ${actQty} قطعة من "${item.name}" وإرجاعها للمتاح تلقائياً!`
          : `تم تسجيل تلف ${actQty} قطعة من "${item.name}" وخصمها نهائياً (الإجمالي الآن: ${newQty}).`,
        isRepair ? 'success' : 'warning'
      );
      modal.remove();
    } catch (err) {
      console.error(err);
      showToast('فشل حفظ العملية — تأكد من نشر قواعد Firestore الجديدة وصلاحياتك.', 'error');
      btn.disabled = false;
      btn.textContent = isRepair ? 'تأكيد الإصلاح وإرجاع للمخزون' : 'تأكيد التلف والخصم النهائي';
    }
  };
}

function openEnterMaintenanceModal() {
  const candidates = MAINT_STATE.items.filter((it) => Number(it.quantity || 0) - Number(it.maintenanceQty || 0) > 0);
  if (!candidates.length) {
    showToast('لا توجد قطع متاحة في المخزون حالياً لإدخالها للصيانة.', 'warning');
    return;
  }

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-amber-600 text-white flex items-center justify-between">
        <h3 class="font-black text-base">إدخال قطعة للصيانة</h3>
        <button type="button" class="em-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <form id="em-form" class="p-5 space-y-4">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">اختر الصنف *</label>
          <select id="em-item" required class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-bold text-[#0B2A5B]">
            ${candidates.map((it) => {
              const av = Number(it.quantity || 0) - Number(it.maintenanceQty || 0);
              return `<option value="${it.id}" data-max="${av}">${escapeHtml(it.name)} (${escapeHtml(it.code || '')}) — متاح ${av}</option>`;
            }).join('')}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">عدد القطع الداخلة للصيانة *</label>
          <input id="em-qty" type="number" min="1" value="1" required class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-black" />
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">سبب الصيانة / العطل *</label>
          <textarea id="em-note" rows="2" required placeholder="مثال: محتاج خياطة / كسر بسيط..."
            class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"></textarea>
        </div>
        <div class="flex justify-end gap-2">
          <button type="button" class="em-close px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">إلغاء</button>
          <button type="submit" class="px-5 py-2 rounded-xl bg-amber-600 text-white text-xs font-black">تحويل للصيانة</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.em-close').forEach((x) => (x.onclick = () => modal.remove()));

  const itemSel = modal.querySelector('#em-item');
  const qtyInp = modal.querySelector('#em-qty');
  const syncMax = () => {
    const opt = itemSel.options[itemSel.selectedIndex];
    const mx = Number(opt?.dataset.max || 1);
    qtyInp.max = mx;
    if (Number(qtyInp.value) > mx) qtyInp.value = mx;
  };
  itemSel.onchange = syncMax;
  syncMax();

  modal.querySelector('#em-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    const item = MAINT_STATE.items.find((x) => x.id === itemSel.value);
    if (!item) return;
    const avail = Math.max(0, Number(item.quantity || 0) - Number(item.maintenanceQty || 0));
    const addQty = Math.max(1, Math.min(avail, Number(qtyInp.value || 1)));
    const note = modal.querySelector('#em-note').value.trim();

    try {
      const newMaint = Number(item.maintenanceQty || 0) + addQty;
      const mergedNote = [item.maintenanceNote, note].filter(Boolean).join(' | ');
      const batch = writeBatch(db);
      batch.update(doc(db, 'inventory', item.id), {
        maintenanceQty: newMaint,
        maintenanceNote: mergedNote,
        updatedAt: serverTimestamp()
      });
      batch.set(doc(collection(db, 'maintenanceLogs')), {
        itemId: item.id,
        itemCode: item.code || '',
        itemName: item.name || '',
        action: 'entered',
        qty: addQty,
        remainingQuantity: Number(item.quantity || 0),
        remainingMaintQty: newMaint,
        performedBy: APP_STATE.profile?.name || '',
        recordedBy: APP_STATE.profile?.name || '',
        note,
        source: 'maintenance_module',
        createdAt: serverTimestamp()
      });
      await batch.commit();
      showToast(`تم تحويل ${addQty} قطعة من "${item.name}" لقسم الصيانة.`, 'success');
      modal.remove();
    } catch {
      showToast('تعذر حفظ التحويل للصيانة.', 'error');
    }
  };
}

function renderMaintenanceLogsTab(body) {
  const canExport = hasPerm('maintenance', 'export');
  const qNorm = normalizeArabic(MAINT_STATE.searchQuery);

  const filtered = MAINT_STATE.logs.filter((l) => {
    if (MAINT_STATE.logActionFilter !== 'all' && l.action !== MAINT_STATE.logActionFilter) return false;
    if (qNorm) {
      const hay = normalizeArabic(`${l.itemName} ${l.itemCode} ${l.performedBy} ${l.recordedBy} ${l.note} ${l.bookingCode || ''}`);
      if (!hay.includes(qNorm)) return false;
    }
    return true;
  });

  body.innerHTML = `
    <div class="space-y-4">
      <div class="bg-white rounded-3xl p-4 border border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
        <div class="flex flex-wrap gap-2 flex-1 min-w-[220px]">
          <input id="mt-log-search" type="search" value="${escapeHtml(MAINT_STATE.searchQuery)}"
            placeholder="ابحث بالصنف، الكود، الخادم، أو الملاحظة..."
            class="flex-1 min-w-[180px] px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-amber-600" />
          <select id="mt-log-filter" class="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-[#0B2A5B] bg-white">
            <option value="all" ${MAINT_STATE.logActionFilter === 'all' ? 'selected' : ''}>كل الحركات</option>
            <option value="entered" ${MAINT_STATE.logActionFilter === 'entered' ? 'selected' : ''}>دخول صيانة</option>
            <option value="repaired" ${MAINT_STATE.logActionFilter === 'repaired' ? 'selected' : ''}>تم الإصلاح</option>
            <option value="damaged" ${MAINT_STATE.logActionFilter === 'damaged' ? 'selected' : ''}>تلف نهائي</option>
          </select>
        </div>

        ${canExport ? `
          <div class="flex gap-2">
            <button id="mt-exp-xl" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold">تصدير Excel</button>
            <button id="mt-exp-pdf" class="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold">تقرير PDF</button>
          </div>
        ` : ''}
      </div>

      <div class="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-xs">
        <div class="overflow-x-auto">
          <table class="w-full text-xs text-right">
            <thead class="bg-[#0B2A5B] text-white">
              <tr>
                <th class="px-3.5 py-3 font-extrabold">التاريخ والوقت</th>
                <th class="px-3 py-3 font-extrabold">الحركة</th>
                <th class="px-3 py-3 font-extrabold">الصنف</th>
                <th class="px-3 py-3 font-extrabold text-center">العدد</th>
                <th class="px-3 py-3 font-extrabold">الخادم المنفّذ</th>
                <th class="px-3 py-3 font-extrabold">الملاحظات</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${filtered.length ? filtered.map((l) => {
                const meta = ACTION_META[l.action] || ACTION_META.entered;
                return `
                  <tr class="hover:bg-slate-50">
                    <td class="px-3.5 py-2.5 text-slate-600 whitespace-nowrap">${escapeHtml(formatDateTimeAr(l.createdAt))}</td>
                    <td class="px-3 py-2.5 whitespace-nowrap">
                      <span class="px-2.5 py-0.5 rounded-full border text-[11px] font-extrabold ${meta.badgeClass}">${meta.label}</span>
                    </td>
                    <td class="px-3 py-2.5 font-black text-[#0B2A5B] whitespace-nowrap">
                      ${escapeHtml(l.itemName)} <span class="text-slate-400 font-bold">(${escapeHtml(l.itemCode || '')})</span>
                    </td>
                    <td class="px-3 py-2.5 text-center font-black">${l.qty}</td>
                    <td class="px-3 py-2.5 font-bold text-slate-700 whitespace-nowrap">${escapeHtml(l.performedBy || l.recordedBy || '—')}</td>
                    <td class="px-3 py-2.5 text-slate-600">${escapeHtml(l.note || '—')} ${l.bookingCode ? `<span class="text-[#2563EB] font-bold">(${escapeHtml(l.bookingCode)})</span>` : ''}</td>
                  </tr>
                `;
              }).join('') : `<tr><td colspan="6" class="p-8 text-center text-slate-400 font-bold">لا توجد حركات مسجلة في سجل الصيانة بعد.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  body.querySelector('#mt-log-search').oninput = (e) => { MAINT_STATE.searchQuery = e.target.value; renderMaintenanceLogsTab(body); };
  body.querySelector('#mt-log-filter').onchange = (e) => { MAINT_STATE.logActionFilter = e.target.value; renderMaintenanceLogsTab(body); };

  body.querySelector('#mt-exp-xl')?.addEventListener('click', () => {
    if (!window.XLSX) { showToast('مكتبة الإكسيل غير محملة.', 'error'); return; }
    const rows = filtered.map((l) => ({
      'التاريخ والوقت': formatDateTimeAr(l.createdAt),
      'نوع الحركة': ACTION_META[l.action]?.label || l.action,
      'الكود': l.itemCode || '',
      'اسم الصنف': l.itemName || '',
      'العدد': l.qty || 0,
      'الخادم المنفذ': l.performedBy || '',
      'سجّل بواسطة': l.recordedBy || '',
      'ملاحظات': l.note || ''
    }));
    const ws = window.XLSX.utils.json_to_sheet(rows);
    const wb = window.XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    window.XLSX.utils.book_append_sheet(wb, ws, 'سجل الصيانة');
    window.XLSX.writeFile(wb, `سجل_الصيانة_مركز_ام_النور_${getTodayISO()}.xlsx`);
    showToast('تم تصدير سجل الصيانة إلى إكسيل.', 'success');
  });

  body.querySelector('#mt-exp-pdf')?.addEventListener('click', () => {
    openArabicPrintReport({
      title: 'تقرير سجل الصيانة والتوالف — مركز أم النور',
      subtitle: 'سجل تفصيلي بكل حركات الصيانة والإصلاح والتوالف النهائية',
      headers: ['التاريخ', 'الحركة', 'الصنف', 'العدد', 'الخادم المنفذ', 'ملاحظات'],
      rows: filtered.map((l) => [
        formatDateTimeAr(l.createdAt),
        ACTION_META[l.action]?.label || l.action,
        `${l.itemName || ''} (${l.itemCode || ''})`,
        String(l.qty || 0),
        l.performedBy || '—',
        l.note || '—'
      ])
    });
  });
}
