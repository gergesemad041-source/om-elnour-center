import {
  collection,
  doc,
  setDoc,
  addDoc,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import {
  escapeHtml,
  normalizeArabic,
  normalizeDigits,
  normalizeCode,
  normalizeCodePrefix,
  isValidCodePrefix,
  findDuplicatePrefixCategory,
  suggestCategoryPrefix,
  buildPrefixedCode,
  generateNextUniqueCode,
  getImagesList,
  requireOnline,
  showToast
} from "./state.js";

const BASE_FIELD_OPTIONS = [
  { value: 'name', label: 'اسم العنصر (مطلوب)' },
  { value: 'code', label: 'الكود / الرمز' },
  { value: 'category', label: 'القسم / التصنيف (من عمود)' },
  { value: 'quantity', label: 'العدد / الكمية' },
  { value: 'maintenanceQty', label: 'عدد تحت الصيانة' },
  { value: 'price', label: 'السعر (لكنيستنا)' },
  { value: 'externalPrice', label: 'السعر (الكنائس التانية)' },
  { value: 'description', label: 'الوصف / التفاصيل' },
  { value: 'tags', label: 'كلمات مفتاحية (مفصولة بفاصلة)' },
  { value: 'imageUrl', label: 'رابط صورة (URL إن وجد)' }
];

// ربط ذكي تلقائي لأسماء الأعمدة الشائعة بالعربي والإنجليزي (يعمل لكل شيت بشكل مستقل)
function guessColumnMapping(header, existingCustomFields = []) {
  const h = normalizeArabic(header);
  if (!h) return 'ignore';

  // تجاهل أعمدة الترقيم التسلسلي والصور المدمجة تلقائياً لمنع تضارب الأكواد أو إنشاء خانات مخصصة فارغة
  if (/^(مسلسل|ترتيب|م|رقم|#|\.|no|sn|s\.n|index)$/.test(h)) return 'ignore';
  if (/(صوره|صور|image|photo|pic|picture)/.test(h)) return 'ignore';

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
      'عدد الصور': getImagesList(it).length,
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
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-5xl w-full max-h-[93vh] flex flex-col overflow-hidden shadow-2xl border border-[#C5D7F5]">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between shrink-0">
        <div class="flex items-center gap-2.5">
          <i data-lucide="file-spreadsheet" class="w-5 h-5 text-[#C5D7F5]"></i>
          <div>
            <h3 class="font-black text-base">الاستيراد الذكي متعدد الشيتات من إكسيل</h3>
            <p class="text-[11px] text-[#C5D7F5]">يقرأ كل الشيتات السفلية ويضبط لكل شيت قسمه وبادئة الكود الخاصة به وأعمدته بشكل مستقل</p>
          </div>
        </div>
        <button id="xl-close" class="p-1.5 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <div id="xl-body" class="p-4 sm:p-5 overflow-y-auto space-y-5 flex-1">
        <!-- الخطوة 1: سحب وإفلات الملف -->
        <div id="xl-step-upload" class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3 bg-[#EBF3FF] border border-[#C5D7F5] rounded-2xl p-4">
            <div class="text-xs text-[#0B2A5B]">
              <p class="font-extrabold">ارفع ملف الإكسيل بتاعك كما هو حتى لو مقسّم لشيتات كتير من تحت!</p>
              <p class="text-slate-600 mt-0.5">هتقدر تختار الشيتات اللي عايز تستوردها، وتخلي اسم كل شيت يتسجل كـ "قسم"، وتربط أعمدة كل شيت لوحده.</p>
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
            <p class="text-xs text-slate-500 mt-1">أو اضغط لاختيار ملف من جهازك (يدعم .xlsx و .xls و .csv وملفات متعددة الشيتات)</p>
          </div>
        </div>

        <!-- الخطوة 2: اختيار الشيتات + ربط أعمدة كل شيت + المعاينة -->
        <div id="xl-step-map" class="hidden space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3">
            <div class="text-xs text-emerald-900 font-bold" id="xl-file-summary"></div>
            <button id="xl-btn-change-file" class="text-xs font-extrabold text-[#2563EB] hover:underline">اختيار ملف آخر</button>
          </div>

          <!-- 1) قائمة الشيتات داخل الملف -->
          <div class="space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div><h4 class="font-black text-[#0B2A5B] text-sm">1. اختر الشيتات المراد استيرادها وحدد بادئة الكود لكل قسم</h4><p class="text-[11px] text-slate-500 mt-0.5">لو عمود الكود فيه أرقام فقط (1..100) هتتحول تلقائياً لـ <strong dir="ltr">CL-001</strong> ببادئة الشيت، ولو اتجاهل العمود هيتولد الترقيم تلقائياً من 001.</p></div>
              <div class="flex gap-2">
                <button type="button" id="xl-select-all" class="px-2.5 py-1 rounded-lg bg-[#EBF3FF] text-[#0B2A5B] text-[11px] font-extrabold hover:bg-[#C5D7F5]">تحديد الكل</button>
                <button type="button" id="xl-select-none" class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-bold hover:bg-slate-200">إلغاء الكل</button>
              </div>
            </div>
            <div id="xl-sheets-list" class="grid grid-cols-1 md:grid-cols-2 gap-2.5"></div>
          </div>

          <!-- 2) ربط أعمدة الشيت النشط حالياً -->
          <div id="xl-active-sheet-panel" class="bg-slate-50/70 border border-[#C5D7F5] rounded-3xl p-4 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <div>
                <h4 class="font-black text-[#0B2A5B] text-sm" id="xl-active-sheet-title">2. ربط أعمدة الشيت</h4>
                <p class="text-[11px] text-slate-500">يمكنك التنقل بين الشيتات بالأعلى لتعديل ترتيب وربط أعمدة كل شيت بشكل مستقل.</p>
              </div>
              <button type="button" id="xl-copy-map-same" class="px-3 py-1.5 rounded-xl bg-white border border-indigo-200 text-indigo-700 hover:bg-indigo-50 text-[11px] font-extrabold">
                تطبيق نفس الربط على الشيتات المطابقة
              </button>
            </div>

            <div id="xl-photo-col-note" class="hidden bg-amber-50 border border-amber-200 rounded-2xl px-3.5 py-2.5 text-[11px] text-amber-900 font-bold">
              💡 ملاحظة: تم تجاهل عمود الصورة تلقائياً لأن الصور المدمجة داخل الإكسيل لا تُستورد كنصوص؛ بعد الاستيراد يمكنك تصوير أو رفع عدة صور لكل وسيلة مباشرة من كارتها داخل التطبيق.
            </div>

            <div id="xl-mapping-grid" class="grid grid-cols-1 md:grid-cols-2 gap-2.5"></div>

            <div>
              <h5 class="font-black text-[#0B2A5B] text-xs mb-2">معاينة أول 5 صفوف من هذا الشيت</h5>
              <div id="xl-preview-table" class="overflow-x-auto border border-slate-200 rounded-2xl bg-white"></div>
            </div>
          </div>

          <!-- 3) خيارات عامة للاستيراد -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
            <div>
              <p class="text-xs font-extrabold text-[#0B2A5B] mb-2">3. في حالة وجود "كود" مكرر مسجل بالفعل:</p>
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

      <div class="px-5 py-3.5 border-t bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <span id="xl-footer-hint" class="text-xs text-slate-500">الأقسام الجديدة ستُنشأ تلقائياً من أسماء الشيتات المحددة.</span>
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

  let sheets = [];
  let activeSheetIdx = 0;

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
    sheets = [];
    activeSheetIdx = 0;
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
        const catByNorm = new Map(categories.map((c) => [normalizeArabic(c.name), c]));
        const allocatedPrefixes = new Set(
          categories.map((c) => normalizeCodePrefix(c.codePrefix || '')).filter(Boolean)
        );

        sheets = wb.SheetNames.map((sheetName) => {
          const ws = wb.Sheets[sheetName];
          const matrix = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
          const nonEmpty = matrix.filter((r) => Array.isArray(r) && r.some((cell) => String(cell ?? '').trim() !== ''));

          if (nonEmpty.length < 2) {
            return {
              name: sheetName,
              headers: nonEmpty.length === 1 ? nonEmpty[0].map((h, i) => String(h ?? '').trim() || `عمود_${i + 1}`) : [],
              rows: [],
              mappings: {},
              selected: false,
              categoryMode: 'sheet_name',
              codePrefix: ''
            };
          }

          const rawHeaderRow = nonEmpty[0];
          const maxCols = nonEmpty.reduce((m, r) => Math.max(m, r.length), rawHeaderRow.length);
          const headers = [];
          const seenHeaders = new Map();
          for (let i = 0; i < maxCols; i++) {
            let h = String(rawHeaderRow[i] ?? '').trim();
            if (!h) {
              const hasAnyData = nonEmpty.slice(1).some((r) => String(r[i] ?? '').trim() !== '');
              if (!hasAnyData) continue;
              h = `عمود_${i + 1}`;
            }
            const count = seenHeaders.get(h) || 0;
            seenHeaders.set(h, count + 1);
            const finalH = count > 0 ? `${h} (${count + 1})` : h;
            headers.push({ colIdx: i, label: finalH });
          }

          const rows = nonEmpty.slice(1).map((row) => {
            const obj = {};
            for (const h of headers) obj[h.label] = String(row[h.colIdx] ?? '').trim();
            return obj;
          });

          const mappings = {};
          for (const h of headers) {
            mappings[h.label] = guessColumnMapping(h.label, customFields);
          }

          const matchedCat = catByNorm.get(normalizeArabic(sheetName));
          const hasNameMapped = Object.values(mappings).includes('name');
          const isPhotosOnlySheet = /^(صور|الصور|images|photos)$/i.test(sheetName.trim()) && !hasNameMapped;

          let autoPrefix = matchedCat ? normalizeCodePrefix(matchedCat.codePrefix || '') : '';
          if (!autoPrefix && rows.length > 0) {
            autoPrefix = suggestCategoryPrefix(sheetName, allocatedPrefixes);
            allocatedPrefixes.add(autoPrefix);
          }

          return {
            name: sheetName,
            headers: headers.map((h) => h.label),
            rows,
            mappings,
            selected: rows.length > 0 && !isPhotosOnlySheet,
            categoryMode: matchedCat ? `cat:${matchedCat.id}` : 'sheet_name',
            codePrefix: autoPrefix
          };
        });

        if (!sheets.some((s) => s.rows.length > 0)) {
          showToast('الملف لا يحتوي على صفوف بيانات صالحة في أي شيت.', 'error');
          return;
        }

        const firstWithData = sheets.findIndex((s) => s.selected);
        activeSheetIdx = firstWithData >= 0 ? firstWithData : Math.max(0, sheets.findIndex((s) => s.rows.length > 0));

        renderMappingStep(file.name);
      } catch (err) {
        console.error(err);
        showToast('تعذر قراءة الملف — تأكد إنه ملف إكسيل أو CSV سليم.', 'error');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function getSheetPrefixError(s) {
    if (!s.selected || !s.rows.length) return '';
    if (s.categoryMode === 'none') return '';
    const p = normalizeCodePrefix(s.codePrefix || '');
    if (!isValidCodePrefix(p)) return 'حرفين إنجليزيين على الأقل';
    if (p === 'IT') return 'IT محجوز للعام';
    const targetCatId = s.categoryMode.startsWith('cat:') ? s.categoryMode.slice(4) : null;
    const dupCat = findDuplicatePrefixCategory(p, categories, targetCatId);
    if (dupCat && s.categoryMode !== `cat:${dupCat.id}`) {
      if (!(s.categoryMode === 'sheet_name' && normalizeArabic(dupCat.name) === normalizeArabic(s.name))) {
        return `مستخدمة في: ${dupCat.name}`;
      }
    }
    // تحقق من التكرار بين الشيتات المختارة
    for (const other of sheets) {
      if (other === s || !other.selected || !other.rows.length) continue;
      if (other.categoryMode === 'none') continue;
      if (s.categoryMode.startsWith('cat:') && other.categoryMode === s.categoryMode) continue;
      if (s.categoryMode === 'sheet_name' && other.categoryMode === 'sheet_name' && normalizeArabic(s.name) === normalizeArabic(other.name)) continue;
      if (normalizeCodePrefix(other.codePrefix || '') === p) {
        return `مكررة مع شيت: ${other.name}`;
      }
    }
    return '';
  }

  function updateSummaryAndFooter() {
    const selectedSheets = sheets.filter((s) => s.selected && s.rows.length > 0);
    const totalRows = selectedSheets.reduce((sum, s) => sum + s.rows.length, 0);
    const missingName = selectedSheets.filter((s) => !Object.values(s.mappings).includes('name'));
    const prefixErrors = selectedSheets.map((s) => ({ s, err: getSheetPrefixError(s) })).filter((x) => x.err);
    const startBtn = modal.querySelector('#xl-start-import');
    if (startBtn) {
      startBtn.textContent = selectedSheets.length
        ? `استيراد ${totalRows} صف من ${selectedSheets.length} شيت`
        : 'اختر شيتاً واحداً على الأقل';
      startBtn.disabled = selectedSheets.length === 0 || prefixErrors.length > 0;
    }
    const hint = modal.querySelector('#xl-footer-hint');
    if (hint) {
      if (prefixErrors.length) {
        hint.className = 'text-xs text-red-600 font-extrabold';
        hint.textContent = `صحح بادئة الكود في شيت "${prefixErrors[0].s.name}" (${prefixErrors[0].err}).`;
      } else if (missingName.length) {
        hint.className = 'text-xs text-red-600 font-extrabold';
        hint.textContent = `تنبيه: اربط "اسم العنصر" في الشيت: ${missingName.map((s) => s.name).join('، ')}`;
      } else {
        hint.className = 'text-xs text-slate-500';
        hint.textContent = 'الأقسام الجديدة وبادئات الأكواد ستُحفظ تلقائياً من الشيتات المحددة.';
      }
    }
  }

  function renderSheetsList() {
    const wrap = modal.querySelector('#xl-sheets-list');
    wrap.innerHTML = sheets.map((s, idx) => {
      const isEmpty = s.rows.length === 0;
      const isActive = idx === activeSheetIdx;
      const hasName = Object.values(s.mappings).includes('name');
      const statusBadge = isEmpty
        ? `<span class="px-2 py-0.5 rounded-full bg-slate-200 text-slate-500 text-[10px] font-bold">فارغ</span>`
        : !s.selected
        ? `<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-bold">${s.rows.length} صف (متخطى)</span>`
        : hasName
        ? `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">✓ ${s.rows.length} صف جاهز</span>`
        : `<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-extrabold">⚠ اربط الاسم</span>`;

      return `
        <div class="rounded-2xl p-3 border transition flex flex-col gap-2 ${
          isActive
            ? 'border-[#2563EB] bg-[#EBF3FF]/70 ring-2 ring-[#C5D7F5]'
            : s.selected
            ? 'border-slate-200 bg-white hover:border-[#2563EB]/50'
            : 'border-slate-200 bg-slate-50 opacity-75'
        }">
          <div class="flex items-center justify-between gap-2">
            <label class="flex items-center gap-2 cursor-pointer min-w-0">
              <input type="checkbox" data-sh-chk="${idx}" ${s.selected ? 'checked' : ''} ${isEmpty ? 'disabled' : ''} class="w-4 h-4 accent-[#0B2A5B] shrink-0" />
              <button type="button" data-sh-open="${idx}" class="font-black text-xs sm:text-sm text-[#0B2A5B] truncate text-right hover:underline">
                ${escapeHtml(s.name)}
              </button>
            </label>
            <div class="flex items-center gap-1.5 shrink-0">
              ${statusBadge}
              ${!isEmpty ? `<button type="button" data-sh-open="${idx}" class="px-2 py-0.5 rounded-lg ${isActive ? 'bg-[#0B2A5B] text-white' : 'bg-slate-100 text-slate-700'} text-[10px] font-bold">ربط الأعمدة</button>` : ''}
            </div>
          </div>

          ${!isEmpty ? (() => {
            const pErr = getSheetPrefixError(s);
            const hidePrefix = s.categoryMode === 'none';
            const cleanP = normalizeCodePrefix(s.codePrefix || '');
            return `
              <div class="flex flex-wrap items-center gap-2 text-[11px]">
                <div class="flex items-center gap-1.5 flex-1 min-w-[160px]">
                  <span class="font-bold text-slate-500 shrink-0">القسم:</span>
                  <select data-sh-cat="${idx}" class="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white font-bold text-[#0B2A5B] text-[11px]">
                    <option value="sheet_name" ${s.categoryMode === 'sheet_name' ? 'selected' : ''}>باسم الشيت: "${escapeHtml(s.name)}"</option>
                    <option value="column" ${s.categoryMode === 'column' ? 'selected' : ''}>من عمود داخل الشيت</option>
                    <option value="none" ${s.categoryMode === 'none' ? 'selected' : ''}>بدون قسم (IT)</option>
                    ${categories.map((c) => `
                      <option value="cat:${c.id}" ${s.categoryMode === `cat:${c.id}` ? 'selected' : ''}>قسم حالي: ${escapeHtml(c.name)}${c.codePrefix ? ` (${escapeHtml(c.codePrefix)})` : ''}</option>
                    `).join('')}
                  </select>
                </div>
                ${!hidePrefix ? `
                  <div class="flex items-center gap-1.5 shrink-0" title="حرفين إنجليزيين لتكويد عناصر هذا القسم (مثال: CL-001)">
                    <span class="font-bold text-slate-500">البادئة:</span>
                    <input type="text" maxlength="5" dir="ltr" data-sh-prefix="${idx}" value="${escapeHtml(s.codePrefix || '')}" placeholder="CL"
                      class="w-16 px-2 py-1 rounded-lg border ${pErr ? 'border-red-500 bg-red-50 text-red-700' : 'border-slate-300 bg-white text-[#0B2A5B]'} font-black text-center uppercase tracking-wider text-[11px]" />
                    <span class="text-[10px] font-bold text-slate-400 hidden sm:inline" dir="ltr">${isValidCodePrefix(cleanP) ? `${cleanP}-001` : 'IT-001'}</span>
                  </div>
                ` : ''}
              </div>
              ${pErr ? `<p class="text-[10px] text-red-600 font-extrabold">⚠ ${escapeHtml(pErr)}</p>` : ''}
            `;
          })() : ''}
        </div>
      `;
    }).join('');

    wrap.querySelectorAll('[data-sh-chk]').forEach((chk) => {
      chk.onchange = () => {
        const idx = Number(chk.dataset.shChk);
        sheets[idx].selected = chk.checked;
        if (chk.checked && sheets[idx].rows.length > 0) activeSheetIdx = idx;
        renderSheetsList();
        renderActiveSheetPanel();
        updateSummaryAndFooter();
      };
    });

    wrap.querySelectorAll('[data-sh-open]').forEach((btn) => {
      btn.onclick = () => {
        activeSheetIdx = Number(btn.dataset.shOpen);
        renderSheetsList();
        renderActiveSheetPanel();
      };
    });

    wrap.querySelectorAll('[data-sh-cat]').forEach((sel) => {
      sel.onchange = () => {
        const idx = Number(sel.dataset.shCat);
        const s = sheets[idx];
        s.categoryMode = sel.value;
        if (sel.value.startsWith('cat:')) {
          const cat = categories.find((c) => c.id === sel.value.slice(4));
          if (cat?.codePrefix) s.codePrefix = normalizeCodePrefix(cat.codePrefix);
          else if (!s.codePrefix) {
            const used = new Set([
              ...categories.map((c) => c.codePrefix).filter(Boolean),
              ...sheets.filter((o, oi) => oi !== idx).map((o) => o.codePrefix).filter(Boolean)
            ]);
            s.codePrefix = suggestCategoryPrefix(cat?.name || s.name, used);
          }
        } else if (sel.value === 'sheet_name' && !s.codePrefix) {
          const used = new Set([
            ...categories.map((c) => c.codePrefix).filter(Boolean),
            ...sheets.filter((o, oi) => oi !== idx).map((o) => o.codePrefix).filter(Boolean)
          ]);
          s.codePrefix = suggestCategoryPrefix(s.name, used);
        }
        renderSheetsList();
        updateSummaryAndFooter();
      };
    });

    wrap.querySelectorAll('[data-sh-prefix]').forEach((inp) => {
      inp.oninput = () => {
        const idx = Number(inp.dataset.shPrefix);
        const cleaned = normalizeCodePrefix(inp.value);
        if (inp.value !== cleaned) inp.value = cleaned;
        sheets[idx].codePrefix = cleaned;
        updateSummaryAndFooter();
        // تحديث خفيف لمظهر الحقل عند وجود خطأ بدون سحب التركيز
        const pErr = getSheetPrefixError(sheets[idx]);
        inp.classList.toggle('border-red-500', Boolean(pErr));
        inp.classList.toggle('bg-red-50', Boolean(pErr));
        inp.classList.toggle('text-red-700', Boolean(pErr));
      };
      inp.onblur = () => {
        renderSheetsList();
        updateSummaryAndFooter();
      };
    });
  }

  function renderActiveSheetPanel() {
    const s = sheets[activeSheetIdx];
    const panel = modal.querySelector('#xl-active-sheet-panel');
    if (!s || !s.headers.length) {
      panel.classList.add('hidden');
      return;
    }
    panel.classList.remove('hidden');

    modal.querySelector('#xl-active-sheet-title').textContent =
      `2. ربط أعمدة شيت: "${s.name}" (${s.rows.length} صف • ${s.headers.length} عمود)`;

    const hasPhotoCol = s.headers.some((h) => /(صوره|صور|image|photo|pic)/i.test(normalizeArabic(h)) && s.mappings[h] === 'ignore');
    modal.querySelector('#xl-photo-col-note').classList.toggle('hidden', !hasPhotoCol);

    const grid = modal.querySelector('#xl-mapping-grid');
    grid.innerHTML = s.headers.map((h, idx) => {
      const sample = s.rows.find((r) => r[h])?.[h] || '—';
      const val = s.mappings[h];
      return `
        <div class="bg-white border ${val === 'name' ? 'border-emerald-400' : 'border-slate-200'} rounded-2xl p-3 flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-black text-[#0B2A5B] truncate" title="${escapeHtml(h)}">${escapeHtml(h)}</span>
            <span class="text-[11px] text-slate-400 truncate max-w-[140px]">مثال: ${escapeHtml(sample)}</span>
          </div>
          <select data-col-idx="${idx}" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700">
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
        const header = s.headers[Number(sel.dataset.colIdx)];
        s.mappings[header] = sel.value;
        renderSheetsList();
        renderPreviewTable();
        updateSummaryAndFooter();
      });
    });

    renderPreviewTable();
  }

  function renderPreviewTable() {
    const s = sheets[activeSheetIdx];
    const wrap = modal.querySelector('#xl-preview-table');
    if (!s) { wrap.innerHTML = ''; return; }
    const activeHeaders = s.headers.filter((h) => s.mappings[h] !== 'ignore');
    const preview = s.rows.slice(0, 5);

    if (!activeHeaders.length) {
      wrap.innerHTML = `<p class="p-4 text-center text-xs text-slate-400">لم يتم اختيار أي أعمدة للاستيراد في هذا الشيت.</p>`;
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

  function renderMappingStep(fileName) {
    modal.querySelector('#xl-step-upload').classList.add('hidden');
    modal.querySelector('#xl-step-map').classList.remove('hidden');
    modal.querySelector('#xl-start-import').classList.remove('hidden');

    const nonEmptyCount = sheets.filter((s) => s.rows.length > 0).length;
    const totalRows = sheets.reduce((sum, s) => sum + s.rows.length, 0);
    modal.querySelector('#xl-file-summary').textContent =
      `الملف: ${fileName} — تم اكتشاف ${sheets.length} شيت (${nonEmptyCount} شيت به بيانات، إجمالي ${totalRows} صف).`;

    modal.querySelector('#xl-select-all').onclick = () => {
      sheets.forEach((s) => { if (s.rows.length > 0) s.selected = true; });
      renderSheetsList();
      updateSummaryAndFooter();
    };
    modal.querySelector('#xl-select-none').onclick = () => {
      sheets.forEach((s) => { s.selected = false; });
      renderSheetsList();
      updateSummaryAndFooter();
    };
    modal.querySelector('#xl-copy-map-same').onclick = () => {
      const src = sheets[activeSheetIdx];
      if (!src) return;
      let copiedCnt = 0;
      sheets.forEach((tgt, i) => {
        if (i === activeSheetIdx || !tgt.headers.length) return;
        let touched = false;
        for (const h of tgt.headers) {
          const matchSrc = src.headers.find((sh) => normalizeArabic(sh) === normalizeArabic(h));
          if (matchSrc) {
            tgt.mappings[h] = src.mappings[matchSrc];
            touched = true;
          }
        }
        if (touched) copiedCnt++;
      });
      renderSheetsList();
      updateSummaryAndFooter();
      showToast(`تم تطبيق نفس ربط الأعمدة على ${copiedCnt} شيت.`, 'success');
    };

    renderSheetsList();
    renderActiveSheetPanel();
    updateSummaryAndFooter();
  }

  modal.querySelector('#xl-start-import').onclick = async () => {
    if (!requireOnline()) return;

    const selectedSheets = sheets.filter((s) => s.selected && s.rows.length > 0);
    if (!selectedSheets.length) {
      showToast('اختر شيتاً واحداً على الأقل للاستيراد.', 'error');
      return;
    }

    for (const s of selectedSheets) {
      if (!Object.values(s.mappings).includes('name')) {
        activeSheetIdx = sheets.indexOf(s);
        renderSheetsList();
        renderActiveSheetPanel();
        showToast(`يجب ربط عمود "اسم العنصر (مطلوب)" داخل شيت "${s.name}" قبل الاستيراد.`, 'error');
        return;
      }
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

      // 1) إنشاء الخانات المخصصة الجديدة (موحدة بين كل الشيتات بدون تكرار)
      const updatedCustomFields = [...customFields];
      const customKeyByNormLabel = new Map(updatedCustomFields.map((cf) => [normalizeArabic(cf.label), cf.key]));
      let schemaChanged = false;

      for (const s of selectedSheets) {
        for (const h of s.headers) {
          if (s.mappings[h] === '__new_custom__') {
            const normL = normalizeArabic(h);
            if (!customKeyByNormLabel.has(normL)) {
              let key = makeFieldKey(h);
              while (updatedCustomFields.some((cf) => cf.key === key)) {
                key += '_' + Math.floor(Math.random() * 90 + 10);
              }
              updatedCustomFields.push({ key, label: h, showInBooking: newCustomVisible });
              customKeyByNormLabel.set(normL, key);
              schemaChanged = true;
            }
          }
        }
      }

      if (schemaChanged) {
        await setDoc(doc(db, 'system', 'inventorySchema'), { customFields: updatedCustomFields }, { merge: true });
      }

      // 2) تجهيز وإنشاء الأقسام تلقائياً مع بادئة الكود الخاصة بكل قسم
      const catByNorm = new Map(categories.map((c) => [normalizeArabic(c.name), c.id]));
      const catPrefixById = new Map(categories.map((c) => [c.id, normalizeCodePrefix(c.codePrefix || '')]));
      const usedPrefixesLive = new Set(
        categories.map((c) => normalizeCodePrefix(c.codePrefix || '')).filter(Boolean)
      );
      const palette = ['#2563EB', '#0D9488', '#7C3AED', '#D97706', '#059669', '#DB2777', '#0B2A5B', '#DC2626'];
      let colorIdx = categories.length;

      const ensureCategory = async (catName, preferredPrefix = '') => {
        const clean = String(catName || '').trim();
        if (!clean) return '';
        const norm = normalizeArabic(clean);
        const wantedP = isValidCodePrefix(preferredPrefix) ? normalizeCodePrefix(preferredPrefix) : '';
        if (catByNorm.has(norm)) {
          const existingId = catByNorm.get(norm);
          const curP = catPrefixById.get(existingId) || '';
          if (wantedP && !curP && !usedPrefixesLive.has(wantedP)) {
            await setDoc(doc(db, 'categories', existingId), { codePrefix: wantedP, updatedAt: serverTimestamp() }, { merge: true });
            catPrefixById.set(existingId, wantedP);
            usedPrefixesLive.add(wantedP);
          }
          return existingId;
        }
        const finalPrefix = (wantedP && !usedPrefixesLive.has(wantedP))
          ? wantedP
          : suggestCategoryPrefix(clean, usedPrefixesLive);
        const ref = await addDoc(collection(db, 'categories'), {
          name: clean,
          color: palette[colorIdx++ % palette.length],
          codePrefix: finalPrefix,
          createdAt: serverTimestamp()
        });
        catByNorm.set(norm, ref.id);
        catPrefixById.set(ref.id, finalPrefix);
        usedPrefixesLive.add(finalPrefix);
        return ref.id;
      };

      const sheetDefaultCatId = new Map();
      for (const s of selectedSheets) {
        const sp = isValidCodePrefix(s.codePrefix) ? normalizeCodePrefix(s.codePrefix) : '';
        if (s.categoryMode === 'sheet_name') {
          sheetDefaultCatId.set(s.name, await ensureCategory(s.name, sp));
        } else if (s.categoryMode.startsWith('cat:')) {
          const cid = s.categoryMode.slice(4);
          sheetDefaultCatId.set(s.name, cid);
          if (sp && catPrefixById.get(cid) !== sp) {
            await setDoc(doc(db, 'categories', cid), { codePrefix: sp, updatedAt: serverTimestamp() }, { merge: true });
            catPrefixById.set(cid, sp);
            usedPrefixesLive.add(sp);
          }
        } else {
          sheetDefaultCatId.set(s.name, '');
        }
      }

      for (const s of selectedSheets) {
        const catHeader = s.headers.find((h) => s.mappings[h] === 'category');
        if (catHeader) {
          const uniqueCatNames = [...new Set(s.rows.map((r) => r[catHeader]).filter(Boolean))];
          for (const cName of uniqueCatNames) await ensureCategory(cName);
        }
      }

      // 3) فهرسة الأكواد الموجودة لمنع أي تكرار عبر كل الشيتات
      const existingByCode = new Map(
        items.filter((it) => it.code).map((it) => [normalizeCode(it.code), it])
      );
      const virtualItemsForAutoCode = [...items];

      const workQueue = [];
      for (const s of selectedSheets) {
        const nameHeader = s.headers.find((h) => s.mappings[h] === 'name');
        for (const row of s.rows) {
          workQueue.push({ sheet: s, row, nameHeader });
        }
      }

      let addedCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;

      const CHUNK = 40;
      for (let i = 0; i < workQueue.length; i += CHUNK) {
        const slice = workQueue.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        let opsInBatch = 0;

        for (const { sheet: s, row, nameHeader } of slice) {
          const name = (row[nameHeader] || '').trim();
          if (!name) {
            skippedCount++;
            continue;
          }

          let code = '';
          let categoryId = sheetDefaultCatId.get(s.name) || '';
          let quantity = 1;
          let maintenanceQty = 0;
          let price = 0;
          let externalPrice = 0;
          let description = '';
          let tags = [];
          let imageUrl = '';
          const rowCustom = {};

          for (const h of s.headers) {
            const mapTo = s.mappings[h];
            const val = row[h];
            if (mapTo === 'ignore' || !val) continue;
            if (mapTo === 'code') code = val;
            else if (mapTo === 'category') categoryId = catByNorm.get(normalizeArabic(val)) || categoryId;
            else if (mapTo === 'quantity') quantity = parseNumber(val, 1);
            else if (mapTo === 'maintenanceQty') maintenanceQty = parseNumber(val, 0);
            else if (mapTo === 'price') price = parseNumber(val, 0);
            else if (mapTo === 'externalPrice') externalPrice = parseNumber(val, 0);
            else if (mapTo === 'description') description = val;
            else if (mapTo === 'imageUrl' && /^https?:\/\//i.test(val.trim())) imageUrl = val.trim();
            else if (mapTo === 'tags') {
              tags = val.split(/[،,؛;]/).map((t) => t.trim()).filter(Boolean);
            } else if (mapTo.startsWith('custom:')) {
              rowCustom[mapTo.slice(7)] = val;
            } else if (mapTo === '__new_custom__') {
              const k = customKeyByNormLabel.get(normalizeArabic(h));
              if (k) rowCustom[k] = val;
            }
          }

          if (maintenanceQty > quantity) maintenanceQty = quantity;
          const resolvedPrefix = (categoryId && catPrefixById.get(categoryId))
            || (s.categoryMode !== 'none' && isValidCodePrefix(s.codePrefix) ? normalizeCodePrefix(s.codePrefix) : 'IT');
          const normCode = code ? buildPrefixedCode(code, resolvedPrefix, virtualItemsForAutoCode) : '';
          const existing = normCode ? existingByCode.get(normalizeCode(normCode)) : null;

          if (existing) {
            if (dupMode === 'skip') {
              skippedCount++;
              continue;
            }
            const ref = doc(db, 'inventory', existing.id);
            const existingImgs = getImagesList(existing);
            const nextImgs = imageUrl && !existingImgs.includes(imageUrl) ? [imageUrl, ...existingImgs] : existingImgs;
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
              image: nextImgs[0] || '',
              images: nextImgs,
              customFields: { ...(existing.customFields || {}), ...rowCustom },
              updatedAt: serverTimestamp()
            }, { merge: true });
            updatedCount++;
            opsInBatch++;
          } else {
            const ref = doc(collection(db, 'inventory'));
            const autoCode = normCode || generateNextUniqueCode(virtualItemsForAutoCode, resolvedPrefix);
            const imgs = imageUrl ? [imageUrl] : [];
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
              image: imgs[0] || '',
              images: imgs,
              customFields: rowCustom,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            });
            existingByCode.set(normalizeCode(autoCode), { id: ref.id, name, code: autoCode, image: imgs[0] || '', images: imgs });
            virtualItemsForAutoCode.push({ id: ref.id, name, code: autoCode });
            addedCount++;
            opsInBatch++;
          }
        }

        if (opsInBatch > 0) {
          await batch.commit();
        }
        const done = Math.min(i + slice.length, workQueue.length);
        const pct = workQueue.length ? Math.min(100, Math.round((done / workQueue.length) * 100)) : 100;
        progressBar.style.width = `${pct}%`;
        progressPct.textContent = `${pct}%`;
        progressLabel.textContent = `تمت معالجة ${done} من ${workQueue.length} صف عبر ${selectedSheets.length} شيت...`;
      }

      showToast(`تم الاستيراد بنجاح من ${selectedSheets.length} شيت: ${addedCount} جديد، ${updatedCount} محدّث، ${skippedCount} متخطى.`, 'success');
      if (onDone) onDone();
      close();
    } catch (err) {
      console.error('Excel import error:', err);
      const reason = err?.code || err?.message || 'خطأ غير متوقع';
      showToast(`حدث خطأ أثناء الاستيراد: ${reason}`, 'error');
      startBtn.disabled = false;
      updateSummaryAndFooter();
    }
  };
}
