import {
  collection,
  doc,
  setDoc,
  addDoc,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import { escapeHtml, normalizeArabic, normalizeDigits, requireOnline, showToast } from "./state.js";

const BASE_FIELD_OPTIONS = [
  { value: 'name', label: 'اسم العنصر (مطلوب)' },
  { value: 'code', label: 'الكود / الرمز' },
  { value: 'category', label: 'القسم / التصنيف' },
  { value: 'quantity', label: 'العدد / الكمية' },
  { value: 'maintenanceQty', label: 'عدد تحت الصيانة' },
  { value: 'price', label: 'السعر (لكنيستنا)' },
  { value: 'externalPrice', label: 'السعر (الكنائس التانية)' },
  { value: 'description', label: 'الوصف / التفاصيل' },
  { value: 'tags', label: 'كلمات مفتاحية (مفصولة بفاصلة)' }
];

// ربط ذكي تلقائي لأسماء الأعمدة الشائعة بالعربي والإنجليزي
function guessColumnMapping(header, existingCustomFields = []) {
  const h = normalizeArabic(header);
  if (!h) return 'ignore';

  // مطابقة خانة مخصصة موجودة بالفعل
  const matchedCustom = existingCustomFields.find(
    (cf) => normalizeArabic(cf.label) === h || normalizeArabic(cf.key) === h
  );
  if (matchedCustom) return `custom:${matchedCustom.key}`;

  if (/(كود|رمز|code|sku|id|رقم الصنف)/.test(h)) return 'code';
  if (/(اسم|صنف|عنصر|وسيله|منتج|اداه|name|item|title)/.test(h)) return 'name';
  if (/(قسم|تصنيف|فئه|مجموعه|نوع|category|group)/.test(h)) return 'category';
  if (/(صيانه|تالف|معطل|maintenance|broken)/.test(h)) return 'maintenanceQty';
  if (/(عدد|كميه|مخزون|رصيد|qty|quantity|count|stock)/.test(h)) return 'quantity';
  if (/(خارج|كنايس|كنائس|external)/.test(h) && /(سعر|تكلفه|ايجار|بركه|price)/.test(h)) return 'externalPrice';
  if (/(سعر|تكلفه|ايجار|رسوم|قيمه|price|cost)/.test(h)) return 'price';
  if (/(وصف|تفاصيل|بيان|ملاحظات|شرح|desc|note)/.test(h)) return 'description';
  if (/(كلمات|وسوم|تاج|بحث|tags|keywords)/.test(h)) return 'tags';

  // أي عمود إضافي غير معروف يُقترح تلقائياً كخانة مخصصة جديدة!
  return '__new_custom__';
}

function makeFieldKey(label) {
  const clean = normalizeArabic(label).replace(/[^a-z0-9\u0600-\u06FF]+/g, '_').replace(/^_|_$/g, '');
  return `cf_${clean || Math.random().toString(36).slice(2, 7)}`;
}

function parseNumber(val, fallback = 0) {
  const clean = normalizeDigits(String(val ?? '')).replace(/[^0-9.-]/g, '');
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function downloadInventoryTemplate(customFields = []) {
  if (!window.XLSX) {
    showToast('مكتبة الإكسيل لم تتحمل بعد، أعد تحميل الصفحة.', 'error');
    return;
  }
  const headers = [
    'الكود',
    'اسم العنصر',
    'القسم',
    'العدد',
    'تحت الصيانة',
    'السعر لكنيستنا',
    'السعر للكنائس التانية',
    'الوصف',
    'كلمات مفتاحية',
    ...customFields.map((cf) => cf.label)
  ];

  const sample1 = [
    'PUP-001',
    'عروسة داود الراعي',
    'عرايس',
    3,
    0,
    20,
    50,
    'عروسة يد قماش لقصص العهد القديم',
    'داود، جليات، العهد القديم، شجاعة، ابتدائي',
    ...customFields.map(() => '')
  ];
  const sample2 = [
    'COS-010',
    'طقم ملابس ملاك أبيض',
    'ملابس',
    5,
    1,
    30,
    70,
    'مقاس أطفال من 6 إلى 10 سنوات مع أجنحة',
    'ملاك، الميلاد، القيامة، مسرح، أطفال',
    ...customFields.map(() => '')
  ];

  const ws = window.XLSX.utils.aoa_to_sheet([headers, sample1, sample2]);
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(h.length + 6, 16) }));
  const wb = window.XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  window.XLSX.utils.book_append_sheet(wb, ws, 'المحتويات');
  window.XLSX.writeFile(wb, 'نموذج_محتويات_مركز_ام_النور.xlsx');
  showToast('تم تحميل نموذج الإكسيل الجاهز.', 'success');
}

export function exportInventoryToExcel(items, categories, customFields = []) {
  if (!window.XLSX) {
    showToast('مكتبة الإكسيل غير متاحة حالياً.', 'error');
    return;
  }
  const catMap = Object.fromEntries(categories.map((c) => [c.id, c.name]));
  const rows = items.map((it) => {
    const row = {
      'الكود': it.code || '',
      'اسم العنصر': it.name || '',
      'القسم': catMap[it.categoryId] || 'بدون قسم',
      'العدد الإجمالي': it.quantity ?? 0,
      'تحت الصيانة': it.maintenanceQty ?? 0,
      'المتاح': Math.max(0, (it.quantity ?? 0) - (it.maintenanceQty ?? 0)),
      'السعر لكنيستنا': it.price ?? 0,
      'السعر للكنائس التانية': it.externalPrice ?? 0,
      'الوصف': it.description || '',
      'الكلمات المفتاحية': (it.tags || []).join('، ')
    };
    for (const cf of customFields) {
      row[cf.label] = it.customFields?.[cf.key] ?? '';
    }
    return row;
  });

  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  window.XLSX.utils.book_append_sheet(wb, ws, 'محتويات المركز');
  const today = new Date().toISOString().slice(0, 10);
  window.XLSX.writeFile(wb, `محتويات_مركز_ام_النور_${today}.xlsx`);
  showToast(`تم تصدير ${items.length} عنصر إلى ملف إكسيل.`, 'success');
}

export function openExcelImportModal({ categories, items, customFields, onDone }) {
  const existingModal = document.getElementById('excel-import-modal');
  if (existingModal) existingModal.remove();

  const modal = document.createElement('div');
  modal.id = 'excel-import-modal';
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-[#C5D7F5]">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <div class="flex items-center gap-2.5">
          <i data-lucide="file-spreadsheet" class="w-5 h-5 text-[#C5D7F5]"></i>
          <div>
            <h3 class="font-black text-base">الاستيراد الذكي من شيت إكسيل</h3>
            <p class="text-[11px] text-[#C5D7F5]">سحب وإفلات + ربط تلقائي للأعمدة + إضافة خانات مخصصة</p>
          </div>
        </div>
        <button id="xl-close" class="p-1.5 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <div id="xl-body" class="p-5 overflow-y-auto space-y-5 flex-1">
        <!-- الخطوة 1: سحب وإفلات الملف -->
        <div id="xl-step-upload" class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3 bg-[#EBF3FF] border border-[#C5D7F5] rounded-2xl p-4">
            <div class="text-xs text-[#0B2A5B]">
              <p class="font-extrabold">تقدر ترفع شيت الإكسيل بتاعك مباشرة بأي ترتيب للأعمدة!</p>
              <p class="text-slate-600 mt-0.5">أو حمّل النموذج الجاهز لو لسه هتجهّز الشيت من الأول.</p>
            </div>
            <button id="xl-btn-template" class="px-4 py-2 rounded-xl bg-white border border-[#0B2A5B]/20 text-[#0B2A5B] text-xs font-extrabold hover:bg-[#0B2A5B] hover:text-white transition flex items-center gap-1.5">
              <i data-lucide="download" class="w-4 h-4"></i>
              تحميل نموذج إكسيل جاهز
            </button>
          </div>

          <div id="xl-dropzone" class="border-2 border-dashed border-[#2563EB]/50 hover:border-[#0B2A5B] bg-slate-50 hover:bg-[#EBF3FF]/50 rounded-3xl p-10 text-center cursor-pointer transition">
            <input id="xl-file-input" type="file" accept=".xlsx,.xls,.csv" class="hidden" />
            <div class="w-16 h-16 mx-auto mb-3 rounded-2xl bg-[#EBF3FF] text-[#2563EB] flex items-center justify-center">
              <i data-lucide="upload-cloud" class="w-8 h-8"></i>
            </div>
            <p class="font-black text-[#0B2A5B] text-base">اسحب ملف الإكسيل وأفلته هنا</p>
            <p class="text-xs text-slate-500 mt-1">أو اضغط لاختيار ملف من جهازك (يدعم .xlsx و .xls و .csv)</p>
          </div>
        </div>

        <!-- الخطوة 2: ربط الأعمدة والمعاينة -->
        <div id="xl-step-map" class="hidden space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3">
            <div class="text-xs text-emerald-900 font-bold" id="xl-file-summary"></div>
            <button id="xl-btn-change-file" class="text-xs font-extrabold text-[#2563EB] hover:underline">اختيار ملف آخر</button>
          </div>

          <div>
            <h4 class="font-black text-[#0B2A5B] text-sm mb-2">1. ربط أعمدة الشيت (تم التعرف عليها تلقائياً — يمكنك التعديل)</h4>
            <div id="xl-mapping-grid" class="grid grid-cols-1 md:grid-cols-2 gap-2.5"></div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
            <div>
              <p class="text-xs font-extrabold text-[#0B2A5B] mb-2">2. في حالة وجود "كود" مكرر مسجل بالفعل:</p>
              <div class="flex gap-4 text-xs font-bold text-slate-700">
                <label class="flex items-center gap-1.5 cursor-pointer">
                  <input type="radio" name="xl-dup" value="update" checked />
                  تحديث بياناته وعدده
                </label>
                <label class="flex items-center gap-1.5 cursor-pointer">
                  <input type="radio" name="xl-dup" value="skip" />
                  تخطي المكرر
                </label>
              </div>
            </div>
            <div class="flex items-center">
              <label class="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                <input type="checkbox" id="xl-custom-visible" checked class="w-4 h-4 rounded" />
                إظهار الخانات المخصصة الجديدة في لينكات الحجز تلقائياً
              </label>
            </div>
          </div>

          <div>
            <h4 class="font-black text-[#0B2A5B] text-sm mb-2">3. معاينة أول 5 صفوف قبل الرفع</h4>
            <div id="xl-preview-table" class="overflow-x-auto border border-slate-200 rounded-2xl"></div>
          </div>

          <div id="xl-progress-wrap" class="hidden space-y-1.5">
            <div class="flex justify-between text-xs font-bold text-[#0B2A5B]">
              <span id="xl-progress-label">جاري الاستيراد...</span>
              <span id="xl-progress-pct">0%</span>
            </div>
            <div class="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
              <div id="xl-progress-bar" class="h-full bg-[#2563EB] transition-all duration-200" style="width:0%"></div>
            </div>
          </div>
        </div>
      </div>

      <div class="px-5 py-3.5 border-t bg-slate-50 flex items-center justify-between gap-3">
        <span id="xl-footer-hint" class="text-xs text-slate-500">الأقسام الجديدة الموجودة في الشيت هتتعمل تلقائياً.</span>
        <div class="flex gap-2">
          <button id="xl-cancel" class="px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs sm:text-sm font-bold">إلغاء</button>
          <button id="xl-start-import" class="hidden px-6 py-2 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs sm:text-sm font-extrabold shadow">
            بدء الاستيراد والحفظ
          </button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  if (window.lucide) window.lucide.createIcons();

  let parsedHeaders = [];
  let parsedRows = [];
  let colMappings = {};

  const close = () => modal.remove();
  modal.querySelector('#xl-close').onclick = close;
  modal.querySelector('#xl-cancel').onclick = close;
  modal.querySelector('#xl-btn-template').onclick = () => downloadInventoryTemplate(customFields);

  const dropzone = modal.querySelector('#xl-dropzone');
  const fileInput = modal.querySelector('#xl-file-input');

  dropzone.onclick = () => fileInput.click();
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('border-[#0B2A5B]', 'bg-[#EBF3FF]');
  });
  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('border-[#0B2A5B]', 'bg-[#EBF3FF]');
  });
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('border-[#0B2A5B]', 'bg-[#EBF3FF]');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  });
  fileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  });

  modal.querySelector('#xl-btn-change-file').onclick = () => {
    fileInput.value = '';
    modal.querySelector('#xl-step-upload').classList.remove('hidden');
    modal.querySelector('#xl-step-map').classList.add('hidden');
    modal.querySelector('#xl-start-import').classList.add('hidden');
  };

  function handleFile(file) {
    if (!window.XLSX) {
      showToast('مكتبة قراءة الإكسيل غير محملة.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = window.XLSX.read(new Uint8Array(ev.target.result), { type: 'array' });
        const firstSheet = wb.Sheets[wb.SheetNames[0]];
        const matrix = window.XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
        const nonEmpty = matrix.filter((r) => r.some((cell) => String(cell ?? '').trim() !== ''));
        if (nonEmpty.length < 2) {
          showToast('الملف لا يحتوي على صفوف بيانات كافية.', 'error');
          return;
        }
        parsedHeaders = nonEmpty[0].map((h, i) => String(h ?? '').trim() || `عمود_${i + 1}`);
        parsedRows = nonEmpty.slice(1).map((row) => {
          const obj = {};
          parsedHeaders.forEach((h, i) => {
            obj[h] = String(row[i] ?? '').trim();
          });
          return obj;
        });

        colMappings = {};
        parsedHeaders.forEach((h) => {
          colMappings[h] = guessColumnMapping(h, customFields);
        });

        renderMappingStep(file.name);
      } catch {
        showToast('تعذر قراءة الملف — تأكد إنه ملف إكسيل أو CSV سليم.', 'error');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function renderMappingStep(fileName) {
    modal.querySelector('#xl-step-upload').classList.add('hidden');
    modal.querySelector('#xl-step-map').classList.remove('hidden');
    modal.querySelector('#xl-start-import').classList.remove('hidden');

    modal.querySelector('#xl-file-summary').textContent =
      `الملف: ${fileName} — تم قراءة ${parsedRows.length} صف و ${parsedHeaders.length} عمود بنجاح.`;

    const grid = modal.querySelector('#xl-mapping-grid');
    grid.innerHTML = parsedHeaders.map((h, idx) => {
      const sample = parsedRows.find((r) => r[h])?.[h] || '—';
      const val = colMappings[h];
      return `
        <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3 flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-black text-[#0B2A5B] truncate" title="${escapeHtml(h)}">${escapeHtml(h)}</span>
            <span class="text-[11px] text-slate-400 truncate max-w-[140px]">مثال: ${escapeHtml(sample)}</span>
          </div>
          <select data-col-idx="${idx}" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700">
            <option value="ignore" ${val === 'ignore' ? 'selected' : ''}>-- تجاهل هذا العمود --</option>
            ${BASE_FIELD_OPTIONS.map((o) => `
              <option value="${o.value}" ${val === o.value ? 'selected' : ''}>${o.label}</option>
            `).join('')}
            ${customFields.map((cf) => `
              <option value="custom:${cf.key}" ${val === `custom:${cf.key}` ? 'selected' : ''}>خانة مخصصة: ${escapeHtml(cf.label)}</option>
            `).join('')}
            <option value="__new_custom__" ${val === '__new_custom__' ? 'selected' : ''}>✨ إضافة كخانة مخصصة جديدة (${escapeHtml(h)})</option>
          </select>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('select[data-col-idx]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const header = parsedHeaders[Number(sel.dataset.colIdx)];
        colMappings[header] = sel.value;
        renderPreviewTable();
      });
    });

    renderPreviewTable();
  }

  function renderPreviewTable() {
    const activeHeaders = parsedHeaders.filter((h) => colMappings[h] !== 'ignore');
    const preview = parsedRows.slice(0, 5);
    const wrap = modal.querySelector('#xl-preview-table');

    if (!activeHeaders.length) {
      wrap.innerHTML = `<p class="p-4 text-center text-xs text-slate-400">لم يتم اختيار أي أعمدة للاستيراد.</p>`;
      return;
    }

    wrap.innerHTML = `
      <table class="w-full text-xs text-right">
        <thead class="bg-[#EBF3FF] text-[#0B2A5B]">
          <tr>
            ${activeHeaders.map((h) => `<th class="px-3 py-2 font-extrabold whitespace-nowrap">${escapeHtml(h)}</th>`).join('')}
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100">
          ${preview.map((r) => `
            <tr class="hover:bg-slate-50">
              ${activeHeaders.map((h) => `<td class="px-3 py-2 text-slate-700 whitespace-nowrap max-w-[180px] truncate">${escapeHtml(r[h] || '—')}</td>`).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  modal.querySelector('#xl-start-import').onclick = async () => {
    if (!requireOnline()) return;

    const nameHeader = parsedHeaders.find((h) => colMappings[h] === 'name');
    if (!nameHeader) {
      showToast('يجب ربط عمود واحد على الأقل بـ "اسم العنصر (مطلوب)".', 'error');
      return;
    }

    const startBtn = modal.querySelector('#xl-start-import');
    startBtn.disabled = true;
    startBtn.textContent = 'جاري الاستيراد...';

    const progressWrap = modal.querySelector('#xl-progress-wrap');
    const progressBar = modal.querySelector('#xl-progress-bar');
    const progressPct = modal.querySelector('#xl-progress-pct');
    const progressLabel = modal.querySelector('#xl-progress-label');
    progressWrap.classList.remove('hidden');

    try {
      const dupMode = modal.querySelector('input[name="xl-dup"]:checked')?.value || 'update';
      const newCustomVisible = modal.querySelector('#xl-custom-visible').checked;

      // 1) إنشاء الخانات المخصصة الجديدة في system/inventorySchema
      const updatedCustomFields = [...customFields];
      const newColToKey = {};
      for (const h of parsedHeaders) {
        if (colMappings[h] === '__new_custom__') {
          let key = makeFieldKey(h);
          while (updatedCustomFields.some((cf) => cf.key === key)) {
            key += '_' + Math.floor(Math.random() * 90 + 10);
          }
          updatedCustomFields.push({ key, label: h, showInBooking: newCustomVisible });
          newColToKey[h] = key;
        }
      }
      if (Object.keys(newColToKey).length > 0) {
        await setDoc(doc(db, 'system', 'inventorySchema'), { customFields: updatedCustomFields }, { merge: true });
      }

      // 2) تجهيز وإنشاء الأقسام الجديدة تلقائياً
      const catByNorm = new Map(categories.map((c) => [normalizeArabic(c.name), c.id]));
      const catHeader = parsedHeaders.find((h) => colMappings[h] === 'category');
      const palette = ['#2563EB', '#0D9488', '#7C3AED', '#D97706', '#059669', '#DB2777', '#0B2A5B'];
      let colorIdx = categories.length;

      if (catHeader) {
        const uniqueCatNames = [...new Set(parsedRows.map((r) => r[catHeader]).filter(Boolean))];
        for (const cName of uniqueCatNames) {
          const norm = normalizeArabic(cName);
          if (!catByNorm.has(norm)) {
            const ref = await addDoc(collection(db, 'categories'), {
              name: cName.trim(),
              color: palette[colorIdx++ % palette.length],
              createdAt: serverTimestamp()
            });
            catByNorm.set(norm, ref.id);
          }
        }
      }

      // 3) فهرسة الأكواد الموجودة لاكتشاف التكرار
      const existingByCode = new Map(
        items.filter((it) => it.code).map((it) => [normalizeCode(it.code), it])
      );
      const virtualItemsForAutoCode = [...items];

      let addedCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;

      // 4) رفع البيانات على دفعات (Batch) بسرعة وأمان
      const CHUNK = 40;
      for (let i = 0; i < parsedRows.length; i += CHUNK) {
        const slice = parsedRows.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        let opsInBatch = 0;

        for (const row of slice) {
          const name = (row[nameHeader] || '').trim();
          if (!name) {
            skippedCount++;
            continue;
          }

          let code = '';
          let categoryId = '';
          let quantity = 1;
          let maintenanceQty = 0;
          let price = 0;
          let externalPrice = 0;
          let description = '';
          let tags = [];
          const rowCustom = {};

          for (const h of parsedHeaders) {
            const mapTo = colMappings[h];
            const val = row[h];
            if (mapTo === 'ignore' || !val) continue;
            if (mapTo === 'code') code = val;
            else if (mapTo === 'category') categoryId = catByNorm.get(normalizeArabic(val)) || '';
            else if (mapTo === 'quantity') quantity = parseNumber(val, 1);
            else if (mapTo === 'maintenanceQty') maintenanceQty = parseNumber(val, 0);
            else if (mapTo === 'price') price = parseNumber(val, 0);
            else if (mapTo === 'externalPrice') externalPrice = parseNumber(val, 0);
            else if (mapTo === 'description') description = val;
            else if (mapTo === 'tags') {
              tags = val.split(/[،,؛;]/).map((t) => t.trim()).filter(Boolean);
            } else if (mapTo.startsWith('custom:')) {
              rowCustom[mapTo.slice(7)] = val;
            } else if (mapTo === '__new_custom__' && newColToKey[h]) {
              rowCustom[newColToKey[h]] = val;
            }
          }

          if (maintenanceQty > quantity) maintenanceQty = quantity;
          const normCode = code ? normalizeCode(code) : '';
          const existing = normCode ? existingByCode.get(normCode) : null;

          if (existing) {
            if (dupMode === 'skip') {
              skippedCount++;
              continue;
            }
            const ref = doc(db, 'inventory', existing.id);
            batch.set(ref, {
              name,
              code: normCode,
              categoryId: categoryId || existing.categoryId || '',
              quantity,
              maintenanceQty,
              price,
              externalPrice,
              description: description || existing.description || '',
              tags: tags.length ? tags : (existing.tags || []),
              customFields: { ...(existing.customFields || {}), ...rowCustom },
              updatedAt: serverTimestamp()
            }, { merge: true });
            updatedCount++;
            opsInBatch++;
          } else {
            const ref = doc(collection(db, 'inventory'));
            const autoCode = normCode || generateNextUniqueCode(virtualItemsForAutoCode, 'IT');
            batch.set(ref, {
              name,
              code: autoCode,
              categoryId,
              quantity,
              maintenanceQty,
              maintenanceNote: '',
              price,
              externalPrice,
              showPriceInInternal: true,
              visibleInInternal: true,
              visibleInExternal: true,
              description,
              tags,
              image: '',
              customFields: rowCustom,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            });
            existingByCode.set(normalizeCode(autoCode), { id: ref.id, name, code: autoCode });
            virtualItemsForAutoCode.push({ id: ref.id, name, code: autoCode });
            addedCount++;
            opsInBatch++;
          }
        }

        if (opsInBatch > 0) {
          await batch.commit();
        }
        const pct = Math.min(100, Math.round(((i + slice.length) / parsedRows.length) * 100));
        progressBar.style.width = `${pct}%`;
        progressPct.textContent = `${pct}%`;
        progressLabel.textContent = `تمت معالجة ${Math.min(i + slice.length, parsedRows.length)} من ${parsedRows.length} صف...`;
      }

      showToast(`تم الاستيراد بنجاح: ${addedCount} جديد، ${updatedCount} محدّث، ${skippedCount} متخطى.`, 'success');
      if (onDone) onDone();
      close();
    } catch (err) {
      console.error(err);
      showToast('حدث خطأ أثناء الاستيراد — تأكد من صلاحيات Firestore والإنترنت.', 'error');
      startBtn.disabled = false;
      startBtn.textContent = 'بدء الاستيراد والحفظ';
    }
  };
}
