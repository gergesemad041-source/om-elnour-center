import {
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import {
  APP_STATE,
  hasPerm,
  isSuperAdmin,
  escapeHtml,
  normalizeArabic,
  normalizeCode,
  normalizeCodePrefix,
  isValidCodePrefix,
  findDuplicatePrefixCategory,
  suggestCategoryPrefix,
  extractNumericSuffix,
  findDuplicateCodeItem,
  generateNextUniqueCode,
  getImagesList,
  mountMultiImageUploader,
  openGalleryLightbox,
  requireOnline,
  showToast
} from "./state.js";
import { openExcelImportModal, exportInventoryToExcel } from "./excel-import.js";
import { generateTagsForItems, askPrepAssistant } from "./ai-helper.js";

let unsubCats = null;
let unsubItems = null;
let unsubSchema = null;

const INV_STATE = {
  categories: [],
  items: [],
  customFields: [],
  selectedCatId: 'all',
  searchQuery: '',
  filterMode: 'all' // all | available | maintenance | no_image | no_tags
};

const CAT_COLORS = ['#2563EB', '#0D9488', '#7C3AED', '#D97706', '#059669', '#DB2777', '#DC2626', '#0B2A5B'];

export function cleanupInventoryListeners() {
  if (unsubCats) { unsubCats(); unsubCats = null; }
  if (unsubItems) { unsubItems(); unsubItems = null; }
  if (unsubSchema) { unsubSchema(); unsubSchema = null; }
}

export function renderInventoryView(container) {
  if (!hasPerm('inventory', 'view') && !hasPerm('inventory', 'addEdit')) {
    container.innerHTML = `<div class="bg-amber-50 text-amber-800 p-6 rounded-2xl font-bold text-center">لا تملك صلاحية عرض قسم المحتويات.</div>`;
    return;
  }

  const canAddEdit = hasPerm('inventory', 'addEdit');
  const canExcel = hasPerm('inventory', 'excelImport');
  const canAiTag = hasPerm('inventory', 'aiTag') && APP_STATE.systemConfig.aiEnabled !== false;
  const aiEnabled = APP_STATE.systemConfig.aiEnabled !== false;

  container.innerHTML = `
    <div class="space-y-5">
      <!-- الهيدر وأزرار العمليات -->
      <div class="bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-[#C5D7F5]/70 space-y-4">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 class="text-xl font-black text-[#0B2A5B] flex items-center gap-2">
              <i data-lucide="boxes" class="w-6 h-6 text-[#2563EB]"></i>
              محتويات مركز أم النور
            </h2>
            <p class="text-xs text-slate-500 mt-0.5">إدارة الأقسام والوسائل والملابس والعرايس، مع ضغط الصور والاستيراد من إكسيل.</p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            ${canAddEdit ? `
              <button id="inv-btn-add-item" class="px-4 py-2.5 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-extrabold shadow flex items-center gap-1.5 transition">
                <i data-lucide="plus" class="w-4 h-4"></i>
                إضافة عنصر
              </button>
              <button id="inv-btn-add-cat" class="px-3.5 py-2.5 rounded-xl bg-[#EBF3FF] hover:bg-[#C5D7F5] text-[#0B2A5B] text-xs font-extrabold flex items-center gap-1.5 transition">
                <i data-lucide="folder-plus" class="w-4 h-4"></i>
                قسم جديد
              </button>
              <button id="inv-btn-custom-fields" class="px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition">
                <i data-lucide="list-plus" class="w-4 h-4"></i>
                خانات مخصصة
              </button>
            ` : ''}

            ${canExcel ? `
              <button id="inv-btn-excel-in" class="px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-1.5 transition">
                <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
                استيراد إكسيل
              </button>
            ` : ''}

            <button id="inv-btn-excel-out" class="px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition">
              <i data-lucide="download" class="w-4 h-4"></i>
              تصدير
            </button>

            ${aiEnabled ? `
              <button id="inv-btn-prep-ai" class="px-3.5 py-2.5 rounded-xl bg-gradient-to-l from-indigo-600 to-blue-600 hover:opacity-95 text-white text-xs font-extrabold shadow flex items-center gap-1.5 transition">
                <i data-lucide="sparkles" class="w-4 h-4"></i>
                مساعد التحضير الذكي
              </button>
            ` : ''}

            ${canAiTag ? `
              <button id="inv-btn-batch-tag" class="px-3.5 py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-extrabold flex items-center gap-1.5 transition">
                <i data-lucide="wand-2" class="w-4 h-4"></i>
                تصنيف ذكي للكل
              </button>
            ` : ''}
          </div>
        </div>

        <!-- إحصائيات سريعة -->
        <div id="inv-stats" class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1"></div>
      </div>

      <!-- شريط الأقسام -->
      <div class="bg-white rounded-3xl p-4 shadow-sm border border-slate-200/80 space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-black text-slate-500">الأقسام</h3>
          <span id="inv-cat-hint" class="text-[11px] text-slate-400">اضغط على أي قسم للفلترة</span>
        </div>
        <div id="inv-cats-bar" class="flex flex-wrap gap-2"></div>
      </div>

      <!-- البحث والفلتر -->
      <div class="flex flex-col sm:flex-row gap-2.5">
        <div class="relative flex-1">
          <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2"></i>
          <input id="inv-search" type="search" value="${escapeHtml(INV_STATE.searchQuery)}"
            placeholder="ابحث بالاسم، الكود، الكلمات المفتاحية، أو أي خانة مخصصة..."
            class="w-full pr-10 pl-4 py-3 rounded-2xl bg-white border border-slate-200 focus:border-[#2563EB] focus:ring-2 focus:ring-[#C5D7F5] outline-none text-sm font-semibold shadow-xs" />
        </div>
        <select id="inv-filter" class="px-4 py-3 rounded-2xl bg-white border border-slate-200 text-xs sm:text-sm font-bold text-[#0B2A5B] shadow-xs">
          <option value="all">كل العناصر</option>
          <option value="available">المتاح للحجز فقط</option>
          <option value="maintenance">يوجد قطع تحت الصيانة</option>
          <option value="no_image">عناصر بدون صورة</option>
          <option value="no_tags">عناصر بدون تصنيف ذكي</option>
        </select>
      </div>

      <!-- شبكة العناصر -->
      <div id="inv-items-grid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div class="col-span-full py-12 text-center text-slate-400 text-sm font-bold">جاري تحميل المحتويات...</div>
      </div>
    </div>
  `;

  // ربط الأحداث
  const searchInput = container.querySelector('#inv-search');
  searchInput.addEventListener('input', () => {
    INV_STATE.searchQuery = searchInput.value;
    renderItemsGrid(container);
  });

  const filterSelect = container.querySelector('#inv-filter');
  filterSelect.value = INV_STATE.filterMode;
  filterSelect.addEventListener('change', () => {
    INV_STATE.filterMode = filterSelect.value;
    renderItemsGrid(container);
  });

  container.querySelector('#inv-btn-add-item')?.addEventListener('click', () => openItemModal(null));
  container.querySelector('#inv-btn-add-cat')?.addEventListener('click', () => openCategoryModal(null));
  container.querySelector('#inv-btn-custom-fields')?.addEventListener('click', () => openCustomFieldsModal());
  container.querySelector('#inv-btn-excel-out')?.addEventListener('click', () => {
    exportInventoryToExcel(INV_STATE.items, INV_STATE.categories, INV_STATE.customFields);
  });
  container.querySelector('#inv-btn-excel-in')?.addEventListener('click', () => {
    openExcelImportModal({
      categories: INV_STATE.categories,
      items: INV_STATE.items,
      customFields: INV_STATE.customFields
    });
  });
  container.querySelector('#inv-btn-prep-ai')?.addEventListener('click', () => openPrepAssistantModal());
  container.querySelector('#inv-btn-batch-tag')?.addEventListener('click', () => runBatchAiTagging(container));

  // الاستماع اللحظي لقواعد البيانات
  cleanupInventoryListeners();

  unsubSchema = onSnapshot(doc(db, 'system', 'inventorySchema'), (snap) => {
    INV_STATE.customFields = snap.exists() ? (snap.data().customFields || []) : [];
    renderItemsGrid(container);
  }, () => {});

  unsubCats = onSnapshot(collection(db, 'categories'), (snap) => {
    INV_STATE.categories = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
    renderStatsAndCategories(container);
    renderItemsGrid(container);
  }, () => { if (!APP_STATE.user) return; showToast('تعذر تحميل الأقسام — تأكد من نشر قواعد Firestore.', 'error') });

  unsubItems = onSnapshot(collection(db, 'inventory'), (snap) => {
    INV_STATE.items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
    renderStatsAndCategories(container);
    renderItemsGrid(container);
  }, () => { if (!APP_STATE.user) return; showToast('تعذر تحميل العناصر — تأكد من نشر قواعد Firestore.', 'error') });
}

function renderStatsAndCategories(container) {
  const statsEl = container.querySelector('#inv-stats');
  const catsEl = container.querySelector('#inv-cats-bar');
  if (!statsEl || !catsEl) return;

  const totalItems = INV_STATE.items.length;
  const totalPieces = INV_STATE.items.reduce((s, it) => s + Number(it.quantity || 0), 0);
  const maintPieces = INV_STATE.items.reduce((s, it) => s + Number(it.maintenanceQty || 0), 0);

  statsEl.innerHTML = `
    <div class="bg-[#EBF3FF]/70 rounded-2xl p-3 border border-[#C5D7F5]/60">
      <p class="text-[11px] font-bold text-slate-500">الأقسام</p>
      <p class="text-lg font-black text-[#0B2A5B]">${INV_STATE.categories.length}</p>
    </div>
    <div class="bg-slate-50 rounded-2xl p-3 border border-slate-200/80">
      <p class="text-[11px] font-bold text-slate-500">الأصناف المسجلة</p>
      <p class="text-lg font-black text-[#0B2A5B]">${totalItems}</p>
    </div>
    <div class="bg-emerald-50/70 rounded-2xl p-3 border border-emerald-200/70">
      <p class="text-[11px] font-bold text-emerald-700">إجمالي القطع المتاحة</p>
      <p class="text-lg font-black text-emerald-800">${Math.max(0, totalPieces - maintPieces)} <span class="text-xs font-bold text-emerald-600">/ ${totalPieces}</span></p>
    </div>
    <div class="bg-amber-50/70 rounded-2xl p-3 border border-amber-200/70">
      <p class="text-[11px] font-bold text-amber-700">تحت الصيانة</p>
      <p class="text-lg font-black text-amber-800">${maintPieces}</p>
    </div>
  `;

  const countByCat = {};
  for (const it of INV_STATE.items) {
    const cid = it.categoryId || '__none__';
    countByCat[cid] = (countByCat[cid] || 0) + 1;
  }

  const canAddEdit = hasPerm('inventory', 'addEdit');
  const canDelete = hasPerm('inventory', 'delete');

  const allActive = INV_STATE.selectedCatId === 'all';
  catsEl.innerHTML = `
    <button data-cat-id="all" class="px-3.5 py-2 rounded-xl text-xs font-extrabold transition flex items-center gap-1.5 ${allActive ? 'bg-[#0B2A5B] text-white shadow' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}">
      الكل
      <span class="px-1.5 py-0.5 rounded-full text-[10px] ${allActive ? 'bg-white/20 text-white' : 'bg-white text-slate-600'}">${totalItems}</span>
    </button>
    ${INV_STATE.categories.map((c) => {
      const active = INV_STATE.selectedCatId === c.id;
      const cnt = countByCat[c.id] || 0;
      return `
        <div class="inline-flex items-center rounded-xl border transition ${active ? 'bg-[#0B2A5B] text-white border-[#0B2A5B] shadow' : 'bg-white text-slate-700 border-slate-200 hover:border-[#2563EB]'}">
          <button data-cat-id="${c.id}" class="px-3 py-2 text-xs font-extrabold flex items-center gap-1.5">
            <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${escapeHtml(c.color || '#2563EB')}"></span>
            <span>${escapeHtml(c.name)}</span>
            ${c.codePrefix ? `<span class="px-1.5 py-0.5 rounded-md text-[10px] font-black tracking-wider ${active ? 'bg-white/25 text-white' : 'bg-[#EBF3FF] text-[#0B2A5B]'}">${escapeHtml(c.codePrefix)}</span>` : ''}
            <span class="px-1.5 py-0.5 rounded-full text-[10px] ${active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}">${cnt}</span>
          </button>
          ${canAddEdit ? `<button data-edit-cat="${c.id}" class="px-1.5 py-2 opacity-70 hover:opacity-100" title="خصائص القسم وبادئة الكود وإعادة الترقيم"><i data-lucide="pencil" class="w-3 h-3"></i></button>` : ''}
          ${canDelete ? `<button data-del-cat="${c.id}" class="pl-2 pr-1 py-2 opacity-70 hover:opacity-100 hover:text-red-400" title="حذف القسم"><i data-lucide="trash-2" class="w-3 h-3"></i></button>` : ''}
        </div>
      `;
    }).join('')}
  `;

  catsEl.querySelectorAll('[data-cat-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      INV_STATE.selectedCatId = btn.dataset.catId;
      renderStatsAndCategories(container);
      renderItemsGrid(container);
    });
  });

  catsEl.querySelectorAll('[data-edit-cat]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const cat = INV_STATE.categories.find((c) => c.id === btn.dataset.editCat);
      if (cat) openCategoryModal(cat);
    });
  });

  catsEl.querySelectorAll('[data-del-cat]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!requireOnline()) return;
      const cat = INV_STATE.categories.find((c) => c.id === btn.dataset.delCat);
      if (!cat) return;
      if (!confirm(`هل أنت متأكد من حذف قسم "${cat.name}"؟ (العناصر بداخله لن تُحذف وستظهر تحت الكل)`)) return;
      await deleteDoc(doc(db, 'categories', cat.id));
      if (INV_STATE.selectedCatId === cat.id) INV_STATE.selectedCatId = 'all';
      showToast('تم حذف القسم.', 'info');
    });
  });

  if (window.lucide) window.lucide.createIcons();
}

function renderItemsGrid(container) {
  const grid = container.querySelector('#inv-items-grid');
  if (!grid) return;

  const catMap = Object.fromEntries(INV_STATE.categories.map((c) => [c.id, c]));
  const qNorm = normalizeArabic(INV_STATE.searchQuery);

  const filtered = INV_STATE.items.filter((it) => {
    if (INV_STATE.selectedCatId !== 'all' && it.categoryId !== INV_STATE.selectedCatId) return false;

    const avail = Math.max(0, Number(it.quantity || 0) - Number(it.maintenanceQty || 0));
    if (INV_STATE.filterMode === 'available' && avail <= 0) return false;
    if (INV_STATE.filterMode === 'maintenance' && Number(it.maintenanceQty || 0) <= 0) return false;
    if (INV_STATE.filterMode === 'no_image' && getImagesList(it).length > 0) return false;
    if (INV_STATE.filterMode === 'no_tags' && it.tags && it.tags.length > 0) return false;

    if (qNorm) {
      const cfText = Object.values(it.customFields || {}).join(' ');
      const hay = normalizeArabic(
        `${it.name || ''} ${it.code || ''} ${catMap[it.categoryId]?.name || ''} ${it.description || ''} ${(it.tags || []).join(' ')} ${cfText}`
      );
      if (!qNorm.split(' ').every((w) => hay.includes(w))) return false;
    }
    return true;
  });

  if (!filtered.length) {
    grid.innerHTML = `
      <div class="col-span-full bg-white rounded-3xl p-10 text-center border border-slate-200/80">
        <div class="w-14 h-14 mx-auto mb-3 rounded-2xl bg-[#EBF3FF] text-[#0B2A5B] flex items-center justify-center">
          <i data-lucide="package-open" class="w-7 h-7"></i>
        </div>
        <p class="font-black text-[#0B2A5B] text-base">لا توجد عناصر مطابقة حالياً</p>
        <p class="text-xs text-slate-500 mt-1">ابدأ بإضافة أول عنصر أو استيراد شيت إكسيل جاهز.</p>
      </div>
    `;
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  const canAddEdit = hasPerm('inventory', 'addEdit');
  const canDelete = hasPerm('inventory', 'delete');
  const canMaint = hasPerm('inventory', 'maintenance');

  grid.innerHTML = filtered.map((it) => {
    const cat = catMap[it.categoryId];
    const qty = Number(it.quantity || 0);
    const maint = Number(it.maintenanceQty || 0);
    const avail = Math.max(0, qty - maint);

    const customChips = INV_STATE.customFields
      .filter((cf) => it.customFields?.[cf.key])
      .slice(0, 3)
      .map((cf) => `<span class="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[10px] font-bold">${escapeHtml(cf.label)}: ${escapeHtml(it.customFields[cf.key])}</span>`)
      .join('');

    const tagChips = (it.tags || [])
      .slice(0, 4)
      .map((t) => `<span class="px-2 py-0.5 rounded-full bg-[#EBF3FF] text-[#2563EB] text-[10px] font-bold">#${escapeHtml(t)}</span>`)
      .join('');

    return `
      <div class="bg-white rounded-3xl border border-slate-200/90 shadow-xs hover:shadow-md transition overflow-hidden flex flex-col">
        <!-- صورة العنصر -->
        <div data-view-item="${it.id}" class="relative h-44 bg-gradient-to-br from-[#EBF3FF] to-slate-100 cursor-pointer overflow-hidden group">
          ${(() => {
            const imgs = getImagesList(it);
            if (!imgs.length) {
              return `<div class="w-full h-full flex flex-col items-center justify-center text-slate-400">
                 <i data-lucide="image" class="w-9 h-9 opacity-50 mb-1"></i>
                 <span class="text-[11px] font-bold">بدون صورة</span>
               </div>`;
            }
            return `<img src="${imgs[0]}" alt="${escapeHtml(it.name)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" />` +
              (imgs.length > 1 ? `<span class="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-full text-[10px] font-black bg-black/70 text-white shadow flex items-center gap-1"><i data-lucide="images" class="w-3 h-3"></i>${imgs.length}</span>` : '');
          })()}
          <span class="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-[#0B2A5B]/90 text-white shadow">
            ${escapeHtml(it.code || '—')}
          </span>
          ${cat ? `
            <span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold text-white shadow" style="background:${escapeHtml(cat.color || '#2563EB')}">
              ${escapeHtml(cat.name)}
            </span>
          ` : ''}
          ${maint > 0 ? `
            <span class="absolute bottom-2.5 left-2.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-500 text-white shadow flex items-center gap-1">
              <i data-lucide="wrench" class="w-3 h-3"></i>
              صيانة: ${maint}
            </span>
          ` : ''}
        </div>

        <!-- التفاصيل -->
        <div class="p-4 flex-1 flex flex-col gap-2.5">
          <div class="flex items-start justify-between gap-2">
            <h4 class="font-black text-[#0B2A5B] text-sm sm:text-base leading-snug">${escapeHtml(it.name)}</h4>
            <span class="shrink-0 px-2.5 py-1 rounded-xl text-xs font-black ${avail > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}">
              متاح ${avail}/${qty}
            </span>
          </div>

          ${it.description ? `<p class="text-xs text-slate-500 line-clamp-2 leading-relaxed">${escapeHtml(it.description)}</p>` : ''}

          <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
            ${Number(it.price || 0) > 0 ? `<span class="px-2 py-0.5 rounded-lg bg-blue-50 text-[#0B2A5B]">كنيستنا: ${it.price} ج</span>` : `<span class="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-500">بدون رسوم</span>`}
            ${Number(it.externalPrice || 0) > 0 ? `<span class="px-2 py-0.5 rounded-lg bg-teal-50 text-teal-800">خارجي: ${it.externalPrice} ج</span>` : ''}
          </div>

          ${customChips ? `<div class="flex flex-wrap gap-1">${customChips}</div>` : ''}
          ${tagChips ? `<div class="flex flex-wrap gap-1 pt-0.5">${tagChips}</div>` : ''}

          <!-- أزرار التحكم -->
          <div class="mt-auto pt-3 border-t border-slate-100 flex items-center justify-between gap-1.5">
            <button data-view-item="${it.id}" class="text-xs font-extrabold text-[#2563EB] hover:underline">التفاصيل</button>
            <div class="flex items-center gap-1.5">
              ${canMaint ? `<button data-maint-item="${it.id}" class="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-bold flex items-center gap-1"><i data-lucide="wrench" class="w-3.5 h-3.5"></i>صيانة</button>` : ''}
              ${canAddEdit ? `<button data-edit-item="${it.id}" class="px-2.5 py-1.5 rounded-xl bg-[#EBF3FF] hover:bg-[#C5D7F5] text-[#0B2A5B] text-[11px] font-bold flex items-center gap-1"><i data-lucide="pencil" class="w-3.5 h-3.5"></i>تعديل</button>` : ''}
              ${canDelete ? `<button data-del-item="${it.id}" class="p-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600" title="حذف"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>` : ''}
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('[data-view-item]').forEach((el) => {
    el.addEventListener('click', () => {
      const it = INV_STATE.items.find((x) => x.id === el.dataset.viewItem);
      if (it) openItemDetailsModal(it);
    });
  });

  grid.querySelectorAll('[data-edit-item]').forEach((el) => {
    el.addEventListener('click', () => {
      const it = INV_STATE.items.find((x) => x.id === el.dataset.editItem);
      if (it) openItemModal(it);
    });
  });

  grid.querySelectorAll('[data-maint-item]').forEach((el) => {
    el.addEventListener('click', () => {
      const it = INV_STATE.items.find((x) => x.id === el.dataset.maintItem);
      if (it) openMaintenanceModal(it);
    });
  });

  grid.querySelectorAll('[data-del-item]').forEach((el) => {
    el.addEventListener('click', async () => {
      if (!requireOnline()) return;
      const it = INV_STATE.items.find((x) => x.id === el.dataset.delItem);
      if (!it) return;
      if (!confirm(`هل أنت متأكد من حذف "${it.name}" نهائياً؟`)) return;
      await deleteDoc(doc(db, 'inventory', it.id));
      showToast('تم حذف العنصر.', 'info');
    });
  });

  if (window.lucide) window.lucide.createIcons();
}

// ===================== نافذة خصائص القسم (الاسم + اللون + بادئة الكود + إعادة الترقيم) =====================
function sortItemsForRenumber(list, orderMode = 'current_code') {
  const copy = [...list];
  if (orderMode === 'name_asc') {
    copy.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
  } else {
    copy.sort((a, b) => {
      const na = extractNumericSuffix(a.code || '');
      const nb = extractNumericSuffix(b.code || '');
      if (na !== nb) return na - nb;
      return (a.name || '').localeCompare(b.name || '', 'ar');
    });
  }
  return copy;
}

function buildRenumberPlan(catItems, allItems, targetPrefix, orderMode = 'current_code', catId = null) {
  const p = normalizeCodePrefix(targetPrefix);
  if (!isValidCodePrefix(p) || !catItems.length) return [];
  const otherUsed = new Set(
    allItems
      .filter((it) => it && it.categoryId !== catId)
      .map((it) => normalizeCode(it.code))
      .filter(Boolean)
  );
  const sorted = sortItemsForRenumber(catItems, orderMode);
  const usedInBatch = new Set();
  let seq = 1;
  return sorted.map((it) => {
    let candidate = `${p}-${String(seq).padStart(3, '0')}`;
    while (otherUsed.has(normalizeCode(candidate)) || usedInBatch.has(normalizeCode(candidate))) {
      seq++;
      candidate = `${p}-${String(seq).padStart(3, '0')}`;
    }
    usedInBatch.add(normalizeCode(candidate));
    seq++;
    return {
      id: it.id,
      name: it.name || '',
      oldCode: it.code || '—',
      newCode: candidate
    };
  });
}

function openCategoryModal(existingCat) {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  const selectedColor = existingCat?.color || CAT_COLORS[INV_STATE.categories.length % CAT_COLORS.length];
  const usedPrefixes = new Set(
    INV_STATE.categories
      .filter((c) => c.id !== existingCat?.id)
      .map((c) => normalizeCodePrefix(c.codePrefix || ''))
      .filter(Boolean)
  );
  const originalPrefix = normalizeCodePrefix(existingCat?.codePrefix || '');
  const initialPrefix = existingCat
    ? (originalPrefix || suggestCategoryPrefix(existingCat.name || '', usedPrefixes))
    : '';
  const catItems = existingCat ? INV_STATE.items.filter((it) => it.categoryId === existingCat.id) : [];

  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between shrink-0">
        <div>
          <h3 class="font-black text-base">${existingCat ? 'خصائص القسم وبادئة الكود' : 'إضافة قسم جديد'}</h3>
          <p class="text-[11px] text-[#C5D7F5]">يمكنك تحديد بادئة من حرفين إنجليزيين لتكويد عناصر القسم تلقائياً</p>
        </div>
        <button type="button" class="cat-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <form id="cat-form" class="p-5 overflow-y-auto space-y-4 flex-1">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1.5">اسم القسم *</label>
          <input id="cat-name" type="text" required value="${escapeHtml(existingCat?.name || '')}"
            placeholder="مثال: عرايس، ملابس، المسرح الأسود، ألعاب..."
            class="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:border-[#2563EB] outline-none text-sm font-bold" />
        </div>

        <div class="bg-[#EBF3FF]/55 border border-[#C5D7F5] rounded-2xl p-3.5 space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <label class="text-xs font-black text-[#0B2A5B]">بادئة كود القسم (حرفين إنجليزيين أو أكثر) *</label>
            <button type="button" id="cat-prefix-suggest" class="text-[11px] font-extrabold text-[#2563EB] hover:underline">اقتراح تلقائي</button>
          </div>
          <div class="flex items-center gap-3">
            <input id="cat-prefix" type="text" required maxlength="5" dir="ltr" value="${escapeHtml(initialPrefix)}"
              placeholder="CL"
              class="w-28 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white focus:border-[#2563EB] outline-none text-base font-black text-center uppercase tracking-widest text-[#0B2A5B]" />
            <div class="text-xs text-slate-600 leading-snug flex-1">
              <span class="block font-bold text-[#0B2A5B]">شكل الأكواد:</span>
              <span id="cat-prefix-preview" class="font-black text-[#2563EB]" dir="ltr">—</span>
            </div>
          </div>
          <p id="cat-prefix-err" class="hidden text-[11px] text-red-600 font-extrabold"></p>
          <p class="text-[10px] text-slate-500 font-semibold">تبدأ بحرفين إنجليزيين مثل: <strong>CL</strong> (ملابس)، <strong>BS</strong> (مسرح أسود)، <strong>GM</strong> (ألعاب)، وحتى 5 أحرف أو أرقام.</p>
        </div>

        ${existingCat && catItems.length > 0 ? `
          <div class="bg-amber-50/75 border border-amber-200 rounded-2xl p-3.5 space-y-2.5">
            <label class="flex items-start gap-2.5 cursor-pointer">
              <input id="cat-renumber" type="checkbox" ${!originalPrefix ? 'checked' : ''} class="w-4 h-4 mt-0.5 accent-amber-600 shrink-0" />
              <div class="text-xs">
                <strong class="block text-amber-950">إعادة ترقيم جميع عناصر هذا القسم تلقائياً (${catItems.length} عنصر)</strong>
                <span class="text-amber-800/90 text-[11px]">سيتم تحديث أكواد كل عناصر القسم لتبدأ بالبادئة الجديدة بالتسلسل (001، 002، ...).</span>
              </div>
            </label>

            <div id="cat-renumber-opts" class="${!originalPrefix ? '' : 'hidden'} space-y-2 pt-1">
              <div>
                <label class="block text-[11px] font-bold text-amber-900 mb-1">ترتيب إعادة الترقيم:</label>
                <select id="cat-renumber-order" class="w-full px-3 py-2 rounded-xl border border-amber-200 bg-white text-xs font-bold text-[#0B2A5B]">
                  <option value="current_code">حسب ترتيب الأكواد/الأرقام الحالية</option>
                  <option value="name_asc">حسب الترتيب الأبجدي لأسماء العناصر</option>
                </select>
              </div>
              <div id="cat-renumber-preview" class="bg-white/90 border border-amber-200/80 rounded-xl p-2.5 text-[11px] space-y-1 text-slate-700"></div>
              <p class="text-[10px] text-amber-900/80">الحجوزات القديمة تظل مرتبطة بالعنصر عبر معرّفه الداخلي ولن تتعطل، بينما تتحدث الأكواد الجديدة في المخزون والصيانة واللينكات فوراً.</p>
            </div>
          </div>
        ` : ''}

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-2">لون مميز للقسم</label>
          <div class="flex flex-wrap gap-2.5">
            ${CAT_COLORS.map((col) => `
              <label class="cursor-pointer">
                <input type="radio" name="cat-color" value="${col}" ${col === selectedColor ? 'checked' : ''} class="sr-only peer" />
                <span class="block w-8 h-8 rounded-full border-2 border-transparent peer-checked:ring-2 peer-checked:ring-offset-2 peer-checked:ring-[#0B2A5B]" style="background:${col}"></span>
              </label>
            `).join('')}
          </div>
        </div>
      </form>
      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2 shrink-0">
        <button type="button" class="cat-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
        <button type="submit" form="cat-form" id="cat-save-btn" class="px-6 py-2 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-extrabold shadow">حفظ القسم</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  modal.querySelectorAll('.cat-close').forEach((b) => (b.onclick = () => modal.remove()));

  const nameInp = modal.querySelector('#cat-name');
  const prefixInp = modal.querySelector('#cat-prefix');
  const prefixErr = modal.querySelector('#cat-prefix-err');
  const prefixPrev = modal.querySelector('#cat-prefix-preview');
  const saveBtn = modal.querySelector('#cat-save-btn');
  const renumChk = modal.querySelector('#cat-renumber');
  const renumOpts = modal.querySelector('#cat-renumber-opts');
  const renumOrder = modal.querySelector('#cat-renumber-order');
  const renumPrev = modal.querySelector('#cat-renumber-preview');

  let prefixTouched = Boolean(existingCat);

  const refreshRenumberPreview = () => {
    if (!renumChk || !renumOpts || !renumPrev) return;
    renumOpts.classList.toggle('hidden', !renumChk.checked);
    if (!renumChk.checked) return;
    const p = normalizeCodePrefix(prefixInp.value);
    if (!isValidCodePrefix(p)) {
      renumPrev.innerHTML = `<span class="text-slate-400">أدخل بادئة صحيحة لعرض معاينة الترقيم.</span>`;
      return;
    }
    const plan = buildRenumberPlan(catItems, INV_STATE.items, p, renumOrder?.value || 'current_code', existingCat?.id);
    const sample = plan.slice(0, 4);
    renumPrev.innerHTML = `
      <p class="font-black text-[#0B2A5B] mb-1">معاينة الترقيم الجديد:</p>
      ${sample.map((s) => `<div class="flex items-center justify-between gap-2"><span class="truncate">${escapeHtml(s.name)}</span><span class="shrink-0 font-black" dir="ltr"><span class="text-slate-400 line-through">${escapeHtml(s.oldCode)}</span> → <span class="text-emerald-700">${escapeHtml(s.newCode)}</span></span></div>`).join('')}
      ${plan.length > 4 ? `<p class="text-[10px] text-slate-500 pt-0.5">+ ${plan.length - 4} عناصر أخرى بالتسلسل...</p>` : ''}
    `;
  };

  const validatePrefix = (autoToggleRenumber = false) => {
    const cleaned = normalizeCodePrefix(prefixInp.value);
    if (prefixInp.value !== cleaned) prefixInp.value = cleaned;

    if (!cleaned) {
      prefixPrev.textContent = '—';
      prefixErr.textContent = 'أدخل بادئة من حرفين إنجليزيين على الأقل (مثال: CL).';
      prefixErr.classList.remove('hidden');
      prefixInp.classList.add('border-red-500', 'bg-red-50');
      saveBtn.disabled = true;
      refreshRenumberPreview();
      return false;
    }
    if (!isValidCodePrefix(cleaned)) {
      prefixPrev.textContent = `${cleaned}-001`;
      prefixErr.textContent = 'البادئة يجب أن تبدأ بحرفين إنجليزيين على الأقل (A-Z)، مثل: CL أو BS أو GM1.';
      prefixErr.classList.remove('hidden');
      prefixInp.classList.add('border-red-500', 'bg-red-50');
      saveBtn.disabled = true;
      refreshRenumberPreview();
      return false;
    }
    const dupCat = findDuplicatePrefixCategory(cleaned, INV_STATE.categories, existingCat?.id || null);
    if (dupCat) {
      prefixPrev.textContent = `${cleaned}-001`;
      prefixErr.textContent = `البادئة "${cleaned}" مستخدمة بالفعل في قسم: "${dupCat.name}"`;
      prefixErr.classList.remove('hidden');
      prefixInp.classList.add('border-red-500', 'bg-red-50');
      saveBtn.disabled = true;
      refreshRenumberPreview();
      return false;
    }
    if (cleaned === 'IT') {
      prefixPrev.textContent = `IT-001`;
      prefixErr.textContent = 'البادئة "IT" محجوزة للترقيم العام (بدون قسم) — اختر بادئة أخرى مثل: CL أو PP.';
      prefixErr.classList.remove('hidden');
      prefixInp.classList.add('border-red-500', 'bg-red-50');
      saveBtn.disabled = true;
      refreshRenumberPreview();
      return false;
    }

    prefixPrev.textContent = `${cleaned}-001 , ${cleaned}-002 , ${cleaned}-003`;
    prefixErr.classList.add('hidden');
    prefixInp.classList.remove('border-red-500', 'bg-red-50');
    saveBtn.disabled = false;

    if (autoToggleRenumber && renumChk && cleaned !== originalPrefix) {
      renumChk.checked = true;
    }
    refreshRenumberPreview();
    return true;
  };

  nameInp.addEventListener('input', () => {
    if (!existingCat && !prefixTouched && nameInp.value.trim().length >= 2) {
      prefixInp.value = suggestCategoryPrefix(nameInp.value.trim(), usedPrefixes);
      validatePrefix(false);
    }
  });
  prefixInp.addEventListener('input', () => {
    prefixTouched = true;
    validatePrefix(true);
  });
  modal.querySelector('#cat-prefix-suggest').onclick = () => {
    prefixTouched = false;
    prefixInp.value = suggestCategoryPrefix(nameInp.value.trim() || 'CAT', usedPrefixes);
    validatePrefix(true);
  };
  renumChk?.addEventListener('change', refreshRenumberPreview);
  renumOrder?.addEventListener('change', refreshRenumberPreview);

  if (existingCat) validatePrefix(false);

  modal.querySelector('#cat-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    const name = nameInp.value.trim();
    const color = modal.querySelector('input[name="cat-color"]:checked')?.value || '#2563EB';
    const codePrefix = normalizeCodePrefix(prefixInp.value);
    if (!name || !validatePrefix(false)) return;

    const dupCat = INV_STATE.categories.find(
      (c) => c.id !== existingCat?.id && normalizeArabic(c.name) === normalizeArabic(name)
    );
    if (dupCat) {
      showToast(`اسم القسم "${name}" موجود بالفعل، اختر اسماً مختلفاً.`, 'error');
      return;
    }

    const shouldRenumber = Boolean(existingCat && catItems.length > 0 && renumChk?.checked);
    saveBtn.disabled = true;
    saveBtn.textContent = shouldRenumber ? 'جاري الحفظ وإعادة الترقيم...' : 'جاري الحفظ...';

    try {
      if (existingCat) {
        await updateDoc(doc(db, 'categories', existingCat.id), {
          name,
          color,
          codePrefix,
          updatedAt: serverTimestamp()
        });

        if (shouldRenumber) {
          const plan = buildRenumberPlan(catItems, INV_STATE.items, codePrefix, renumOrder?.value || 'current_code', existingCat.id);
          const CHUNK = 200;
          for (let i = 0; i < plan.length; i += CHUNK) {
            const batch = writeBatch(db);
            for (const entry of plan.slice(i, i + CHUNK)) {
              batch.update(doc(db, 'inventory', entry.id), {
                code: entry.newCode,
                updatedAt: serverTimestamp()
              });
            }
            await batch.commit();
          }
          showToast(`تم حفظ خصائص "${name}" (${codePrefix}) وإعادة ترقيم ${plan.length} عنصر بنجاح!`, 'success');
        } else {
          showToast(`تم حفظ خصائص قسم "${name}" (${codePrefix}).`, 'success');
        }
      } else {
        await addDoc(collection(db, 'categories'), {
          name,
          color,
          codePrefix,
          createdAt: serverTimestamp()
        });
        showToast(`تم إضافة قسم "${name}" ببادئة (${codePrefix}) بنجاح.`, 'success');
      }
      modal.remove();
    } catch (err) {
      console.error(err);
      showToast('فشل حفظ خصائص القسم — تأكد من الاتصال وصلاحياتك.', 'error');
      saveBtn.disabled = false;
      saveBtn.textContent = 'حفظ القسم';
    }
  };
}

// ===================== نافذة إضافة/تعديل عنصر مع ضغط الصور =====================
function openItemModal(existingItem) {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';

  const getCatPrefix = (catId) => {
    const c = INV_STATE.categories.find((x) => x.id === catId);
    return normalizeCodePrefix(c?.codePrefix || '') || 'IT';
  };
  const initialCatId = existingItem?.categoryId ?? (INV_STATE.selectedCatId !== 'all' ? INV_STATE.selectedCatId : '');
  const autoCode = existingItem?.code || generateNextUniqueCode(INV_STATE.items, getCatPrefix(initialCatId));
  let currentImages = getImagesList(existingItem);
  const canAiTag = hasPerm('inventory', 'aiTag') && APP_STATE.systemConfig.aiEnabled !== false;

  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <h3 class="font-black text-base">${existingItem ? 'تعديل بيانات العنصر' : 'إضافة عنصر جديد'}</h3>
        <button class="it-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <form id="item-form" class="p-5 overflow-y-auto space-y-4 flex-1">
        <!-- رفع وتصوير عدة صور (اتجاهات متعددة أو صفحات مجلد) -->
        <div id="it-multi-img-mount"></div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold text-slate-700 mb-1">اسم العنصر *</label>
            <input id="it-name" type="text" required value="${escapeHtml(existingItem?.name || '')}"
              placeholder="مثال: عروسة داود الراعي"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:border-[#2563EB] outline-none text-sm font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">الكود (فريد غير مكرر) *</label>
            <div class="flex gap-1.5">
              <input id="it-code" type="text" required dir="ltr" value="${escapeHtml(autoCode)}"
                class="flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-200 focus:border-[#2563EB] outline-none text-sm font-black uppercase" />
              <button type="button" id="it-code-regen" title="توليد كود تلقائي حسب بادئة القسم"
                class="px-2.5 rounded-xl bg-[#EBF3FF] hover:bg-[#C5D7F5] text-[#0B2A5B] text-xs font-black shrink-0">↻</button>
            </div>
            <p id="it-code-err" class="hidden text-[11px] text-red-600 font-extrabold mt-1"></p>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">القسم</label>
            <select id="it-cat" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-bold">
              <option value="">بدون قسم</option>
              ${INV_STATE.categories.map((c) => `
                <option value="${c.id}" ${initialCatId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}${c.codePrefix ? ` (${escapeHtml(c.codePrefix)})` : ''}</option>
              `).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">العدد الإجمالي *</label>
            <input id="it-qty" type="number" min="0" required value="${existingItem?.quantity ?? 1}"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">السعر لكنيستنا (جنيه)</label>
            <input id="it-price" type="number" min="0" step="any" value="${existingItem?.price ?? 0}"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">سعر/تبرع مقترح للكنائس التانية (اختياري)</label>
            <input id="it-ext-price" type="number" min="0" step="any" value="${existingItem?.externalPrice ?? 0}"
```[cite: 70]
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold" />
          </div>
          <div class="flex flex-col justify-center gap-1.5 pt-2 text-xs font-bold text-slate-700">
            <label class="flex items-center gap-2 cursor-pointer">
              <input id="it-show-price" type="checkbox" ${existingItem?.showPriceInInternal !== false ? 'checked' : ''} class="w-4 h-4" />
              إظهار السعر في لينك حجز كنيستنا
            </label>
            <div class="flex gap-4">
              <label class="flex items-center gap-1.5 cursor-pointer">
                <input id="it-vis-in" type="checkbox" ${existingItem?.visibleInInternal !== false ? 'checked' : ''} class="w-4 h-4" />
                متاح لكنيستنا
              </label>
              <label class="flex items-center gap-1.5 cursor-pointer">
                <input id="it-vis-ext" type="checkbox" ${existingItem?.visibleInExternal !== false ? 'checked' : ''} class="w-4 h-4" />
                متاح للكنائس التانية
              </label>
            </div>
          </div>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">الوصف والتفاصيل</label>
          <textarea id="it-desc" rows="2" placeholder="المقاس، الخامة، ملاحظات الاستخدام..."
            class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm">${escapeHtml(existingItem?.description || '')}</textarea>
        </div>

        <!-- الكلمات المفتاحية + التصنيف الذكي -->
        <div>
          <div class="flex items-center justify-between mb-1">
            <label class="text-xs font-bold text-slate-700">الكلمات المفتاحية للبحث الذكي (مفصولة بفاصلة)</label>
            ${canAiTag ? `
              <button type="button" id="it-btn-ai-tags" class="text-[11px] font-extrabold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-lg flex items-center gap-1 transition">
                <i data-lucide="sparkles" class="w-3.5 h-3.5"></i>
                توليد بالذكاء الاصطناعي
              </button>
            ` : ''}
          </div>
          <input id="it-tags" type="text" value="${escapeHtml((existingItem?.tags || []).join('، '))}"
            placeholder="مثال: داود، العهد القديم، شجاعة، ابتدائي، عرايس"
            class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm" />
        </div>

        <!-- الخانات المخصصة الديناميكية -->
        ${INV_STATE.customFields.length ? `
          <div class="bg-[#EBF3FF]/50 border border-[#C5D7F5] rounded-2xl p-4 space-y-3">
            <p class="text-xs font-black text-[#0B2A5B]">الخانات المخصصة</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              ${INV_STATE.customFields.map((cf) => `
                <div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">${escapeHtml(cf.label)}</label>
                  <input type="text" data-cf-key="${cf.key}" value="${escapeHtml(existingItem?.customFields?.[cf.key] || '')}"
                    class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold" />
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </form>

      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" class="it-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs sm:text-sm font-bold">إلغاء</button>
        <button type="submit" form="item-form" id="it-save-btn" class="px-6 py-2 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs sm:text-sm font-extrabold shadow">
          حفظ العنصر
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  if (window.lucide) window.lucide.createIcons();

  modal.querySelectorAll('.it-close').forEach((b) => (b.onclick = () => modal.remove()));

  // فحص فوري لمنع تكرار الكود أثناء الكتابة
  const codeInp = modal.querySelector('#it-code');
  const codeErr = modal.querySelector('#it-code-err');
  const saveBtnRef = modal.querySelector('#it-save-btn');
  const checkCodeUnique = () => {
    const val = codeInp.value.trim();
    if (!val) {
      codeErr.textContent = 'برجاء إدخال كود للصنف.';
      codeErr.classList.remove('hidden');
      codeInp.classList.add('border-red-500', 'bg-red-50');
      saveBtnRef.disabled = true;
      return false;
    }
    const dup = findDuplicateCodeItem(val, INV_STATE.items, existingItem?.id || null);
    if (dup) {
      codeErr.textContent = `هذا الكود مستخدم بالفعل في عنصر: "${dup.name}"`;
      codeErr.classList.remove('hidden');
      codeInp.classList.add('border-red-500', 'bg-red-50');
      saveBtnRef.disabled = true;
      return false;
    }
    codeErr.classList.add('hidden');
    codeInp.classList.remove('border-red-500', 'bg-red-50');
    saveBtnRef.disabled = false;
    return true;
  };
  let codeManuallyEdited = Boolean(existingItem);
  const catSel = modal.querySelector('#it-cat');
  const regenCodeForCat = () => {
    const prefix = getCatPrefix(catSel.value);
    codeInp.value = generateNextUniqueCode(INV_STATE.items, prefix);
    checkCodeUnique();
  };
  catSel.addEventListener('change', () => {
    if (!codeManuallyEdited) regenCodeForCat();
  });
  modal.querySelector('#it-code-regen').onclick = () => {
    codeManuallyEdited = false;
    regenCodeForCat();
  };
  codeInp.addEventListener('input', () => {
    codeManuallyEdited = true;
    checkCodeUnique();
  });
  checkCodeUnique();

  const uploader = mountMultiImageUploader(modal.querySelector('#it-multi-img-mount'), {
    initialImages: currentImages,
    maxImages: 12,
    maxTotalChars: 780000,
    maxDim: 560,
    quality: 0.70,
    targetMaxChars: 68000,
    title: 'صور العنصر (يمكنك تصوير أكثر من اتجاه أو كل صفحات المجلد)',
    onChange: (imgs) => { currentImages = imgs; }
  });

  // زر التصنيف الذكي لعنصر واحد
  modal.querySelector('#it-btn-ai-tags')?.addEventListener('click', async () => {
    const name = modal.querySelector('#it-name').value.trim();
    if (!name) {
      showToast('اكتب اسم العنصر الأول قبل التصنيف الذكي.', 'warning');
      return;
    }
    const btn = modal.querySelector('#it-btn-ai-tags');
    btn.disabled = true;
    btn.textContent = 'جاري التوليد...';
    const catId = modal.querySelector('#it-cat').value;
    const catName = INV_STATE.categories.find((c) => c.id === catId)?.name || '';
    const desc = modal.querySelector('#it-desc').value.trim();

    const res = await generateTagsForItems([{ id: 'single', name, category: catName, description: desc }]);
    const tags = res.results?.[0]?.tags || [];
    if (tags.length) {
      modal.querySelector('#it-tags').value = tags.join('، ');
      showToast(
        res.missingKey
          ? (isSuperAdmin() ? 'تم استخراج كلمات محلية — التفاصيل في قسم الملاحظات.' : 'تم استخراج كلمات مفتاحية تلقائية محلية.')
          : 'تم توليد الكلمات المفتاحية بالذكاء الاصطناعي!',
        res.missingKey ? 'warning' : 'success'
      );
    }
    btn.disabled = false;
    btn.innerHTML = `<i data-lucide="sparkles" class="w-3.5 h-3.5"></i> توليد بالذكاء الاصطناعي`;
    if (window.lucide) window.lucide.createIcons();
  });

  // حفظ العنصر
  modal.querySelector('#item-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    if (!checkCodeUnique()) {
      showToast('لا يمكن الحفظ لأن الكود مكرر — اختر كوداً غير مستخدم.', 'error');
      return;
    }

    const saveBtn = modal.querySelector('#it-save-btn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'جاري الحفظ...';

    const customValues = {};
    modal.querySelectorAll('[data-cf-key]').forEach((inp) => {
      if (inp.value.trim()) customValues[inp.dataset.cfKey] = inp.value.trim();
    });

    const tagsRaw = modal.querySelector('#it-tags').value;
    const tags = tagsRaw.split(/[،,؛;]/).map((t) => t.trim()).filter(Boolean);
    const quantity = Math.max(0, Number(modal.querySelector('#it-qty').value || 0));
    const maint = Math.min(quantity, Number(existingItem?.maintenanceQty || 0));

    const payload = {
      name: modal.querySelector('#it-name').value.trim(),
      code: normalizeCode(modal.querySelector('#it-code').value) || autoCode,
      categoryId: modal.querySelector('#it-cat').value,
      quantity,
      maintenanceQty: maint,
      maintenanceNote: existingItem?.maintenanceNote || '',
      price: Math.max(0, Number(modal.querySelector('#it-price').value || 0)),
      externalPrice: Math.max(0, Number(modal.querySelector('#it-ext-price').value || 0)),
      showPriceInInternal: modal.querySelector('#it-show-price').checked,
      visibleInInternal: modal.querySelector('#it-vis-in').checked,
      visibleInExternal: modal.querySelector('#it-vis-ext').checked,
      description: modal.querySelector('#it-desc').value.trim(),
      tags,
      image: uploader.getImages()[0] || '',
      images: uploader.getImages(),
      customFields: customValues,
      updatedAt: serverTimestamp()
    };

    try {
      if (existingItem) {
        await updateDoc(doc(db, 'inventory', existingItem.id), payload);
        showToast('تم تحديث العنصر بنجاح.', 'success');
      } else {
        await addDoc(collection(db, 'inventory'), { ...payload, createdAt: serverTimestamp() });
        showToast('تم إضافة العنصر بنجاح.', 'success');
      }
      modal.remove();
    } catch {
      showToast('تعذر حفظ العنصر — تأكد من الاتصال وصلاحياتك.', 'error');
      saveBtn.disabled = false;
      saveBtn.textContent = 'حفظ العنصر';
    }
  };
}

// ===================== نافذة إدارة الصيانة السريعة =====================
function openMaintenanceModal(item) {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4';
  const qty = Number(item.quantity || 0);

  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-amber-600 text-white flex items-center justify-between">
        <h3 class="font-black text-base flex items-center gap-2">
          <i data-lucide="wrench" class="w-5 h-5"></i>
          إدارة الصيانة: ${escapeHtml(item.name)}
        </h3>
        <button class="m-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <form id="maint-form" class="p-5 space-y-4">
        <p class="text-xs text-slate-600 bg-amber-50 border border-amber-200 rounded-xl p-3">
          القطع المسجلة "تحت الصيانة" تُخصم تلقائياً من العدد المتاح في لينكات الحجز حتى يتم إصلاحها وإرجاع العدد لصفر.
        </p>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">عدد القطع تحت الصيانة (من إجمالي ${qty})</label>
          <input id="m-qty" type="number" min="0" max="${qty}" value="${item.maintenanceQty ?? 0}"
            class="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-black text-[#0B2A5B]" />
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">ملاحظة الصيانة (سبب العطل أو المطلوب)</label>
          <textarea id="m-note" rows="2" placeholder="مثال: محتاج خياطة / ناقص جزء..."
            class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm">${escapeHtml(item.maintenanceNote || '')}</textarea>
        </div>
        <div class="flex justify-end gap-2">
          <button type="button" class="m-close px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">إلغاء</button>
          <button type="submit" class="px-5 py-2 rounded-xl bg-amber-600 text-white text-xs font-extrabold">حفظ حالة الصيانة</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(modal);
  if (window.lucide) window.lucide.createIcons();

  modal.querySelectorAll('.m-close').forEach((b) => (b.onclick = () => modal.remove()));
  modal.querySelector('#maint-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    const oldMaint = Number(item.maintenanceQty || 0);
    const mQty = Math.max(0, Math.min(qty, Number(modal.querySelector('#m-qty').value || 0)));
    const mNote = modal.querySelector('#m-note').value.trim();
    await updateDoc(doc(db, 'inventory', item.id), {
      maintenanceQty: mQty,
      maintenanceNote: mQty > 0 ? mNote : '',
      updatedAt: serverTimestamp()
    });
    const delta = mQty - oldMaint;
    if (delta !== 0) {
      await addDoc(collection(db, 'maintenanceLogs'), {
        itemId: item.id,
        itemCode: item.code || '',
        itemName: item.name || '',
        action: delta > 0 ? 'entered' : 'repaired',
        qty: Math.abs(delta),
        remainingQuantity: qty,
        remainingMaintQty: mQty,
        performedBy: APP_STATE.profile?.name || '',
        recordedBy: APP_STATE.profile?.name || '',
        note: mNote || (delta > 0 ? 'تحويل للصيانة من قسم المحتويات' : 'فك صيانة من قسم المحتويات'),
        source: 'inventory',
        createdAt: serverTimestamp()
      }).catch(() => {});
    }
    showToast('تم تحديث حالة الصيانة وتسميعها في قسم الصيانة.', 'success');
    modal.remove();
  };
}

// ===================== نافذة عرض تفاصيل العنصر =====================
function openItemDetailsModal(item) {
  const cat = INV_STATE.categories.find((c) => c.id === item.categoryId);
  const qty = Number(item.quantity || 0);
  const maint = Number(item.maintenanceQty || 0);
  const avail = Math.max(0, qty - maint);

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl">
      <div id="det-gallery-box" class="relative bg-[#EBF3FF]"></div>
      <div class="p-5 space-y-3.5">
        <div class="flex items-start justify-between gap-2">
          <div>
            <span class="text-[11px] font-extrabold text-[#2563EB]">${escapeHtml(item.code || '')} ${cat ? `• ${escapeHtml(cat.name)}` : ''}</span>
            <h3 class="text-xl font-black text-[#0B2A5B]">${escapeHtml(item.name)}</h3>
          </div>
          <span class="px-3 py-1 rounded-xl text-xs font-black ${avail > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}">
            متاح ${avail} من ${qty}
          </span>
        </div>

        ${item.description ? `<p class="text-sm text-slate-600 leading-relaxed">${escapeHtml(item.description)}</p>` : ''}

        ${maint > 0 ? `
          <div class="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-xs text-amber-900">
            <strong>تحت الصيانة:</strong> ${maint} قطعة ${item.maintenanceNote ? `— ${escapeHtml(item.maintenanceNote)}` : ''}
          </div>
        ` : ''}

        <div class="grid grid-cols-2 gap-2.5 text-xs">
          <div class="bg-slate-50 p-3 rounded-2xl border border-slate-200">
            <span class="text-slate-500 block">السعر لكنيستنا</span>
            <strong class="text-[#0B2A5B] text-sm">${Number(item.price || 0) > 0 ? `${item.price} جنيه` : 'بدون رسوم'}</strong>
          </div>
          <div class="bg-slate-50 p-3 rounded-2xl border border-slate-200">
            <span class="text-slate-500 block">للكنائس التانية</span>
            <strong class="text-[#0B2A5B] text-sm">${Number(item.externalPrice || 0) > 0 ? `${item.externalPrice} جنيه` : 'حسب البركة'}</strong>
          </div>
        </div>

        ${INV_STATE.customFields.some((cf) => item.customFields?.[cf.key]) ? `
          <div class="bg-[#EBF3FF]/60 rounded-2xl p-3.5 space-y-1.5 text-xs">
            <p class="font-black text-[#0B2A5B] mb-1">بيانات إضافية:</p>
            ${INV_STATE.customFields
              .filter((cf) => item.customFields?.[cf.key])
              .map((cf) => `<div class="flex justify-between"><span class="text-slate-500 font-bold">${escapeHtml(cf.label)}</span><span class="font-extrabold text-[#0B2A5B]">${escapeHtml(item.customFields[cf.key])}</span></div>`)
              .join('')}
          </div>
        ` : ''}

        ${(item.tags || []).length ? `
          <div class="flex flex-wrap gap-1.5 pt-1">
            ${item.tags.map((t) => `<span class="px-2.5 py-1 rounded-full bg-[#EBF3FF] text-[#2563EB] text-[11px] font-bold">#${escapeHtml(t)}</span>`).join('')}
          </div>
        ` : ''}
      </div>
    </div>
  `;
  const detImgs = getImagesList(item);
  let detIdx = 0;
  const renderDetGallery = () => {
    const box = modal.querySelector('#det-gallery-box');
    if (!detImgs.length) {
      box.innerHTML = `
        <div class="h-44 flex items-center justify-center text-slate-400"><i data-lucide="image" class="w-12 h-12 opacity-40"></i></div>
        <button class="det-close absolute top-3 left-3 w-9 h-9 rounded-full bg-[#0B2A5B]/80 text-white font-bold flex items-center justify-center">✕</button>
      `;
      if (window.lucide) window.lucide.createIcons();
      return;
    }
    box.innerHTML = `
      <div class="relative">
        <img id="det-active-img" src="${detImgs[detIdx]}" class="w-full max-h-72 object-contain bg-slate-900/5 cursor-pointer" title="اضغط للتكبير" />
        <button class="det-close absolute top-3 left-3 w-9 h-9 rounded-full bg-[#0B2A5B]/80 text-white font-bold flex items-center justify-center">✕</button>
        ${detImgs.length > 1 ? `
          <button type="button" id="det-prev" class="absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#0B2A5B]/75 text-white font-black text-lg flex items-center justify-center shadow">›</button>
          <button type="button" id="det-next" class="absolute left-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#0B2A5B]/75 text-white font-black text-lg flex items-center justify-center shadow">‹</button>
          <span class="absolute bottom-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-black/70 text-white text-[11px] font-black">${detIdx + 1} / ${detImgs.length}</span>
        ` : ''}
      </div>
      ${detImgs.length > 1 ? `
        <div class="flex gap-1.5 overflow-x-auto p-2 bg-white border-b border-slate-100">
          ${detImgs.map((src, i) => `
            <button type="button" data-det-thumb="${i}" class="w-12 h-12 rounded-xl overflow-hidden shrink-0 border-2 transition ${i === detIdx ? 'border-[#0B2A5B] ring-2 ring-[#C5D7F5]' : 'border-slate-200 opacity-70 hover:opacity-100'}">
              <img src="${src}" class="w-full h-full object-cover" />
            </button>
          `).join('')}
        </div>
      ` : ''}
    `;
    box.querySelector('#det-active-img')?.addEventListener('click', () => openGalleryLightbox(detImgs, item.name, detIdx));
    box.querySelector('#det-prev')?.addEventListener('click', () => { detIdx = (detIdx - 1 + detImgs.length) % detImgs.length; renderDetGallery(); });
    box.querySelector('#det-next')?.addEventListener('click', () => { detIdx = (detIdx + 1) % detImgs.length; renderDetGallery(); });
    box.querySelectorAll('[data-det-thumb]').forEach((b) => { b.onclick = () => { detIdx = Number(b.dataset.detThumb); renderDetGallery(); }; });
  };
  document.body.appendChild(modal);
  renderDetGallery();
  if (window.lucide) window.lucide.createIcons();
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('.det-close')) modal.remove();
  });
}

// ===================== نافذة إدارة الخانات المخصصة =====================
function openCustomFieldsModal() {
  const fields = JSON.parse(JSON.stringify(INV_STATE.customFields));
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4';

  function renderModalBody() {
    modal.innerHTML = `
      <div class="bg-white rounded-3xl max-w-lg w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
        <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
          <div>
            <h3 class="font-black text-base">إدارة الخانات المخصصة</h3>
            <p class="text-[11px] text-[#C5D7F5]">أضف خانات مثل: رقم الدولاب، المقاس، المرحلة العمرية...</p>
          </div>
          <button class="cf-close p-1 rounded-lg hover:bg-white/15">✕</button>
        </div>

        <div class="p-5 overflow-y-auto space-y-4 flex-1">
          <div class="flex gap-2">
            <input id="cf-new-label" type="text" placeholder="اسم الخانة الجديدة (مثال: رقم الرف)"
              class="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold" />
            <button id="cf-add-btn" class="px-4 py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-extrabold shrink-0">إضافة</button>
          </div>

          <div class="space-y-2">
            ${fields.length ? fields.map((cf, i) => `
              <div class="flex items-center justify-between gap-2 bg-slate-50 px-3.5 py-2.5 rounded-xl border border-slate-200">
                <span class="text-xs font-extrabold text-[#0B2A5B]">${escapeHtml(cf.label)}</span>
                <div class="flex items-center gap-3">
                  <label class="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 cursor-pointer">
                    <input type="checkbox" data-cf-vis="${i}" ${cf.showInBooking !== false ? 'checked' : ''} />
                    يظهر في الحجز
                  </label>
                  <button data-cf-del="${i}" class="text-red-500 hover:text-red-700 text-xs font-bold">حذف</button>
                </div>
              </div>
            `).join('') : `<p class="text-center text-xs text-slate-400 py-5">لا توجد خانات مخصصة بعد.</p>`}
          </div>
        </div>

        <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
          <button class="cf-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
          <button id="cf-save-all" class="px-5 py-2 rounded-xl bg-[#0B2A5B] text-white text-xs font-extrabold">حفظ التعديلات</button>
        </div>
      </div>
    `;

    modal.querySelectorAll('.cf-close').forEach((b) => (b.onclick = () => modal.remove()));
    modal.querySelector('#cf-add-btn').onclick = () => {
      const inp = modal.querySelector('#cf-new-label');
      const label = inp.value.trim();
      if (!label) return;
      if (fields.some((f) => normalizeArabic(f.label) === normalizeArabic(label))) {
        showToast('اسم الخانة المخصصة مكرر بالفعل.', 'error');
        return;
      }
      const key = 'cf_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 99);
      fields.push({ key, label, showInBooking: true });
      renderModalBody();
    };
    modal.querySelectorAll('[data-cf-vis]').forEach((chk) => {
      chk.onchange = () => { fields[Number(chk.dataset.cfVis)].showInBooking = chk.checked; };
    });
    modal.querySelectorAll('[data-cf-del]').forEach((btn) => {
      btn.onclick = () => { fields.splice(Number(btn.dataset.cfDel), 1); renderModalBody(); };
    });
    modal.querySelector('#cf-save-all').onclick = async () => {
      if (!requireOnline()) return;
      await setDoc(doc(db, 'system', 'inventorySchema'), { customFields: fields }, { merge: true });
      showToast('تم حفظ الخانات المخصصة.', 'success');
      modal.remove();
    };
  }

  document.body.appendChild(modal);
  renderModalBody();
}

// ===================== التصنيف الذكي الجماعي =====================
async function runBatchAiTagging(container) {
  if (!requireOnline()) return;
  const untagged = INV_STATE.items.filter((it) => !it.tags || it.tags.length === 0);
  if (!untagged.length) {
    showToast('كل العناصر المسجلة لها كلمات مفتاحية بالفعل!', 'info');
    return;
  }
  if (!confirm(`سيتم تشغيل التصنيف الذكي لـ ${untagged.length} عنصر بدون كلمات مفتاحية. هل تريد المتابعة؟`)) return;

  const btn = container.querySelector('#inv-btn-batch-tag');
  if (btn) { btn.disabled = true; btn.textContent = 'جاري التصنيف الذكي...'; }

  const catMap = Object.fromEntries(INV_STATE.categories.map((c) => [c.id, c.name]));
  let doneCount = 0;
  let missingKeyFlag = false;

  try {
    const CHUNK = 10;
    for (let i = 0; i < untagged.length; i += CHUNK) {
      const slice = untagged.slice(i, i + CHUNK).map((it) => ({
        id: it.id,
        name: it.name,
        category: catMap[it.categoryId] || '',
        description: it.description || ''
      }));
      const res = await generateTagsForItems(slice);
      if (res.missingKey) missingKeyFlag = true;
      for (const r of (res.results || [])) {
        if (r.id && Array.isArray(r.tags) && r.tags.length) {
          await updateDoc(doc(db, 'inventory', r.id), { tags: r.tags });
          doneCount++;
        }
      }
    }
    showToast(
      missingKeyFlag
        ? (isSuperAdmin() ? `تم تصنيف ${doneCount} عنصر محلياً — التفاصيل في قسم الملاحظات.` : `تم تصنيف ${doneCount} عنصر تلقائياً.`)
        : `تم التصنيف الذكي لـ ${doneCount} عنصر بنجاح!`,
      missingKeyFlag ? 'warning' : 'success'
    );
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<i data-lucide="wand-2" class="w-4 h-4"></i> تصنيف ذكي للكل`;
      if (window.lucide) window.lucide.createIcons();
    }
  }
}

// ===================== مساعد التحضير الذكي للخدام =====================
function openPrepAssistantModal() {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';

  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-indigo-200">
      <div class="px-5 py-4 bg-gradient-to-l from-[#0B2A5B] to-indigo-700 text-white flex items-center justify-between">
        <div class="flex items-center gap-2.5">
          <i data-lucide="sparkles" class="w-5 h-5 text-amber-300"></i>
          <div>
            <h3 class="font-black text-base">مساعد التحضير الذكي</h3>
            <p class="text-[11px] text-indigo-100">اكتب موضوع الدرس أو القصة وسأرشح لك أنسب وسائل الإيضاح المتوفرة في المركز</p>
          </div>
        </div>
        <button class="ai-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <div class="p-5 overflow-y-auto space-y-4 flex-1">
        <form id="prep-form" class="flex gap-2">
          <input id="prep-input" type="text" required
            placeholder="مثال: درس عن الشجاعة لثالثة ابتدائي، أو قصة يونان، أو الميلاد..."
            class="flex-1 px-4 py-3 rounded-2xl border border-slate-200 focus:border-indigo-600 outline-none text-sm font-semibold" />
          <button type="submit" id="prep-submit" class="px-5 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-extrabold shrink-0">
            اقترح لي
          </button>
        </form>

        <div id="prep-results" class="space-y-3">
          <div class="text-center py-8 text-slate-400 text-xs font-bold">
            اكتب فكرة درسك أو المرحلة العمرية واضغط "اقترح لي" ✨
          </div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  if (window.lucide) window.lucide.createIcons();

  modal.querySelector('.ai-close').onclick = () => modal.remove();
  modal.querySelector('#prep-form').onsubmit = async (e) => {
    e.preventDefault();
    const prompt = modal.querySelector('#prep-input').value.trim();
    if (!prompt) return;

    const btn = modal.querySelector('#prep-submit');
    const resultsEl = modal.querySelector('#prep-results');
    btn.disabled = true;
    btn.textContent = 'جاري التفكير...';
    resultsEl.innerHTML = `<div class="py-8 text-center text-indigo-600 text-sm font-bold animate-pulse">جاري البحث في محتويات مركز أم النور...</div>`;

    const catMap = Object.fromEntries(INV_STATE.categories.map((c) => [c.id, c.name]));
    const compact = INV_STATE.items.map((it) => ({
      id: it.id,
      code: it.code,
      name: it.name,
      category: catMap[it.categoryId] || '',
      description: it.description || '',
      tags: it.tags || [],
      availableQty: Math.max(0, Number(it.quantity || 0) - Number(it.maintenanceQty || 0))
    }));

    const res = await askPrepAssistant(prompt, compact);
    const itemsById = Object.fromEntries(INV_STATE.items.map((it) => [it.id, it]));

    const recCards = (res.recommended || [])
      .map((rec) => {
        const it = itemsById[rec.id];
        if (!it) return '';
        const avail = Math.max(0, Number(it.quantity || 0) - Number(it.maintenanceQty || 0));
        return `
          <div data-open-det="${it.id}" class="flex items-center gap-3 p-3 rounded-2xl border border-slate-200 hover:border-indigo-400 bg-slate-50/70 cursor-pointer transition">
            <div class="w-14 h-14 rounded-xl bg-[#EBF3FF] overflow-hidden shrink-0 flex items-center justify-center">
              ${(() => { const im = getImagesList(it)[0]; return im ? `<img src="${im}" class="w-full h-full object-cover" />` : `<i data-lucide="box" class="w-6 h-6 text-[#0B2A5B]/40"></i>`; })()}
            </div>
            <div class="flex-1 min-w-0">
              <div class="flex items-center justify-between gap-2">
                <p class="font-black text-[#0B2A5B] text-sm truncate">${escapeHtml(it.name)}</p>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${avail > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}">متاح ${avail}</span>
              </div>
              <p class="text-xs text-slate-600 mt-0.5 leading-snug">${escapeHtml(rec.reason || '')}</p>
            </div>
          </div>
        `;
      })
      .filter(Boolean)
      .join('');

    resultsEl.innerHTML = `
      ${res.advice ? `
        <div class="bg-indigo-50 border border-indigo-200 rounded-2xl p-4 text-xs sm:text-sm text-indigo-950 leading-relaxed">
          <strong class="block text-indigo-700 mb-1">💡 فكرة التحضير:</strong>
          ${escapeHtml(res.advice)}
        </div>
      ` : ''}
      ${recCards ? `<div class="space-y-2">${recCards}</div>` : `<p class="text-center text-xs text-slate-500 py-4">لم يتم العثور على عناصر مقترحة في المخزون الحالي.</p>`}
    `;

    resultsEl.querySelectorAll('[data-open-det]').forEach((el) => {
      el.onclick = () => {
        const it = itemsById[el.dataset.openDet];
        if (it) openItemDetailsModal(it);
      };
    });

    btn.disabled = false;
    btn.textContent = 'اقترح لي';
    if (window.lucide) window.lucide.createIcons();
  };
}
