import {
  collection,
  doc,
  updateDoc,
  deleteDoc,
  writeBatch,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import {
  isSuperAdmin,
  escapeHtml,
  formatDateTimeAr,
  getImagesList,
  requireOnline,
  showToast
} from "./state.js";
import { checkGeminiHealth } from "./ai-helper.js";
import {
  NOTE_SOURCE_LABELS,
  NOTE_SEVERITY_META,
  reportSystemNote
} from "./system-notes.js";

let unsubNotes = null;
let unsubInv = null;
let unsubCats = null;

const NOTES_STATE = {
  notes: [],
  items: [],
  categories: [],
  statusFilter: 'open', // open | resolved | all
  sourceFilter: 'all',
  aiStatus: { checking: true, ok: false, configured: false, tested: false, message: 'جاري الفحص...' },
  showSuspicious: false
};

export function cleanupNotesListeners() {
  if (unsubNotes) { unsubNotes(); unsubNotes = null; }
  if (unsubInv) { unsubInv(); unsubInv = null; }
  if (unsubCats) { unsubCats(); unsubCats = null; }
}

// تجميع الملاحظات المتكررة (نفس fingerprint ونفس الحالة) في كارت واحد أنيق
function groupNotes(rawNotes) {
  const map = new Map();
  for (const n of rawNotes) {
    const key = `${n.status || 'open'}|${n.fingerprint || n.id}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        latest: n,
        ids: [n.id],
        count: 1,
        sources: new Set([n.source || 'internal_app'])
      });
    } else {
      const g = map.get(key);
      g.ids.push(n.id);
      g.count++;
      g.sources.add(n.source || 'internal_app');
      const curMs = Number(n.createdAtMs || (n.createdAt?.seconds || 0) * 1000);
      const bestMs = Number(g.latest.createdAtMs || (g.latest.createdAt?.seconds || 0) * 1000);
      if (curMs > bestMs) g.latest = n;
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const msA = Number(a.latest.createdAtMs || (a.latest.createdAt?.seconds || 0) * 1000);
    const msB = Number(b.latest.createdAtMs || (b.latest.createdAt?.seconds || 0) * 1000);
    return msB - msA;
  });
}

function isSuspiciousItemName(name = '') {
  const clean = String(name || '').trim();
  if (!clean) return true;
  if (clean.length <= 2) return true;
  // أسماء عبارة عن أرقام وحروف إنجليزية مختصرة فقط مثل 45x أو 12
  if (/^[0-9xX\-\s.]+$/.test(clean)) return true;
  return false;
}

export function renderNotesView(container) {
  if (!isSuperAdmin()) {
    container.innerHTML = `<div class="bg-red-50 text-red-700 p-6 rounded-2xl font-bold text-center">هذه الصفحة مخصصة لأدمن النظام فقط.</div>`;
    return;
  }

  container.innerHTML = `
    <div class="space-y-5">
      <div class="bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-[#C5D7F5]/70 space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 class="text-xl font-black text-[#0B2A5B] flex items-center gap-2">
              <i data-lucide="bell-ring" class="w-6 h-6 text-rose-600"></i>
              الملاحظات وتنبيهات النظام
            </h2>
            <p class="text-xs text-slate-500 mt-0.5">أي ملاحظة تقنية أو خطأ يحدث في لينكات الحجز أو التطبيق يظهر هنا لك وحدك بصمت بدون ما يشوفه الزائر.</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button id="nt-btn-add" class="px-4 py-2.5 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-black shadow flex items-center gap-1.5">
              <i data-lucide="plus" class="w-4 h-4"></i>
              إضافة ملاحظة
            </button>
            <button id="nt-btn-resolve-all" class="px-3.5 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-extrabold">
              تحديد الكل كمحلول
            </button>
            <button id="nt-btn-clear-resolved" class="px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-red-50 text-slate-700 hover:text-red-600 text-xs font-bold">
              مسح المحلولة
            </button>
          </div>
        </div>

        <div id="nt-kpis" class="grid grid-cols-2 sm:grid-cols-4 gap-2.5"></div>
      </div>

      <!-- لوحة الفحص المباشر لحالة الذكاء الاصطناعي وسلامة بيانات المخزون (للقراءة فقط) -->
      <div id="nt-diagnostics" class="grid grid-cols-1 lg:grid-cols-2 gap-4"></div>

      <!-- فلاتر السجل -->
      <div class="bg-white rounded-3xl p-4 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap gap-2">
          ${[
            ['open', 'مفتوحة'],
            ['resolved', 'تم حلها'],
            ['all', 'الكل']
          ].map(([k, lbl]) => `<button data-nt-status="${k}" class="px-4 py-2 rounded-xl text-xs font-black transition">${lbl}</button>`).join('')}
        </div>
        <select id="nt-source-filter" class="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-[#0B2A5B]">
          <option value="all">كل المصادر</option>
          <option value="book_internal">لينك حجز كنيستنا</option>
          <option value="book_external">لينك حجز الكنائس التانية</option>
          <option value="ai_assistant">الذكاء الاصطناعي</option>
          <option value="internal_app">التطبيق الداخلي</option>
          <option value="manual">ملاحظات يدوية</option>
        </select>
      </div>

      <div id="nt-list" class="space-y-3"></div>
    </div>
  `;

  container.querySelector('#nt-btn-add').onclick = () => openAddManualNoteModal();
  container.querySelector('#nt-btn-resolve-all').onclick = () => resolveAllOpenNotes();
  container.querySelector('#nt-btn-clear-resolved').onclick = () => clearResolvedNotes();

  container.querySelectorAll('[data-nt-status]').forEach((b) => {
    b.onclick = () => {
      NOTES_STATE.statusFilter = b.dataset.ntStatus;
      paintAll(container);
    };
  });
  container.querySelector('#nt-source-filter').onchange = (e) => {
    NOTES_STATE.sourceFilter = e.target.value;
    paintAll(container);
  };

  cleanupNotesListeners();

  unsubNotes = onSnapshot(collection(db, 'systemNotes'), (snap) => {
    NOTES_STATE.notes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    paintAll(container);
  }, () => {
    showToast('تعذر تحميل الملاحظات — تأكد من نشر قواعد Firestore الجديدة (v5.3).', 'error');
  });

  // قراءة فقط لعمل فحص سلامة البيانات بدون تعديل أو حذف أي عنصر
  unsubInv = onSnapshot(collection(db, 'inventory'), (snap) => {
    NOTES_STATE.items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderDiagnostics(container);
  }, () => {});

  unsubCats = onSnapshot(collection(db, 'categories'), (snap) => {
    NOTES_STATE.categories = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderDiagnostics(container);
  }, () => {});

  runAiHealthCheck(container, false);
  paintAll(container);
}

async function runAiHealthCheck(container, testConnection = false) {
  NOTES_STATE.aiStatus = {
    checking: true,
    ok: false,
    configured: NOTES_STATE.aiStatus.configured,
    tested: testConnection,
    message: testConnection ? 'جاري اختبار الاتصال الفعلي بـ Gemini...' : 'جاري فحص حالة المفتاح...'
  };
  renderDiagnostics(container);

  const res = await checkGeminiHealth({ testConnection });
  NOTES_STATE.aiStatus = {
    checking: false,
    ok: Boolean(res.ok),
    configured: Boolean(res.configured),
    tested: Boolean(res.tested),
    model: res.model || '',
    message: res.message || res.error || (res.missingKey ? 'مفتاح GEMINI_API_KEY غير مضاف في Vercel.' : 'تعذر الفحص.')
  };
  renderDiagnostics(container);
}

function renderDiagnostics(container) {
  const wrap = container.querySelector('#nt-diagnostics');
  if (!wrap) return;

  const ai = NOTES_STATE.aiStatus;
  const aiCardCls = ai.checking
    ? 'border-slate-200 bg-slate-50'
    : ai.ok
    ? 'border-emerald-200 bg-emerald-50/55'
    : 'border-amber-300 bg-amber-50/70';

  const noImgCnt = NOTES_STATE.items.filter((it) => getImagesList(it).length === 0).length;
  const noTagsCnt = NOTES_STATE.items.filter((it) => !Array.isArray(it.tags) || it.tags.length === 0).length;
  const noCatCnt = NOTES_STATE.items.filter((it) => !it.categoryId).length;
  const noPrefixCats = NOTES_STATE.categories.filter((c) => !c.codePrefix);
  const suspicious = NOTES_STATE.items.filter((it) => isSuspiciousItemName(it.name));

  wrap.innerHTML = `
    <!-- فحص الذكاء الاصطناعي -->
    <div class="rounded-3xl p-4 sm:p-5 border ${aiCardCls} space-y-3">
      <div class="flex items-start justify-between gap-2">
        <div>
          <h3 class="font-black text-[#0B2A5B] text-sm flex items-center gap-1.5">
            <i data-lucide="sparkles" class="w-4 h-4 text-indigo-600"></i>
            حالة مساعد التحضير الذكي (Gemini API)
          </h3>
          <p class="text-xs font-bold mt-1 ${ai.ok ? 'text-emerald-800' : 'text-amber-900'}">${escapeHtml(ai.message)}</p>
        </div>
        <span class="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-black ${ai.checking ? 'bg-slate-200 text-slate-600' : ai.ok ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-white'}">
          ${ai.checking ? 'فحص...' : ai.ok ? 'مفعّل' : 'يحتاج إعداد'}
        </span>
      </div>

      ${!ai.ok && !ai.checking ? `
        <div class="bg-white/90 border border-amber-200 rounded-2xl p-3 text-[11px] text-slate-700 leading-relaxed space-y-1">
          <p class="font-black text-[#0B2A5B]">خطوات التفعيل السريعة (مرة واحدة فقط):</p>
          <p>1. أنشئ مفتاح API مجاني من <strong>Google AI Studio</strong> (<span dir="ltr">aistudio.google.com/apikey</span>).</p>
          <p>2. في Vercel ← المشروع ← <strong>Settings</strong> ← <strong>Environment Variables</strong> أضف متغيراً باسم <strong dir="ltr">GEMINI_API_KEY</strong> وضع المفتاح في Value.</p>
          <p>3. اضغط <strong>Save</strong> ثم من تبويب <strong>Deployments</strong> اعمل <strong>Redeploy</strong> لآخر نسخة.</p>
        </div>
      ` : ''}

      <div class="flex flex-wrap gap-2">
        <button type="button" id="nt-btn-test-ai" class="px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-[#0B2A5B] text-xs font-extrabold">
          اختبار الاتصال الفعلي بـ Gemini
        </button>
      </div>
    </div>

    <!-- فحص سلامة البيانات (للقراءة فقط) -->
    <div class="rounded-3xl p-4 sm:p-5 border border-[#C5D7F5] bg-white space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h3 class="font-black text-[#0B2A5B] text-sm flex items-center gap-1.5">
          <i data-lucide="scan-search" class="w-4 h-4 text-[#2563EB]"></i>
          فحص سريع لسلامة المحتويات (${NOTES_STATE.items.length} صنف)
        </h3>
        <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">قراءة فقط</span>
      </div>

      <div class="grid grid-cols-2 gap-2 text-xs">
        <div class="bg-slate-50 rounded-2xl p-2.5 border border-slate-200 flex items-center justify-between">
          <span class="font-bold text-slate-600">بدون صورة</span>
          <strong class="font-black ${noImgCnt ? 'text-amber-700' : 'text-emerald-700'}">${noImgCnt}</strong>
        </div>
        <div class="bg-slate-50 rounded-2xl p-2.5 border border-slate-200 flex items-center justify-between">
          <span class="font-bold text-slate-600">بدون كلمات مفتاحية</span>
          <strong class="font-black ${noTagsCnt ? 'text-amber-700' : 'text-emerald-700'}">${noTagsCnt}</strong>
        </div>
        <div class="bg-slate-50 rounded-2xl p-2.5 border border-slate-200 flex items-center justify-between">
          <span class="font-bold text-slate-600">بدون قسم</span>
          <strong class="font-black ${noCatCnt ? 'text-amber-700' : 'text-emerald-700'}">${noCatCnt}</strong>
        </div>
        <div class="bg-slate-50 rounded-2xl p-2.5 border border-slate-200 flex items-center justify-between">
          <span class="font-bold text-slate-600">أقسام بدون بادئة</span>
          <strong class="font-black ${noPrefixCats.length ? 'text-amber-700' : 'text-emerald-700'}">${noPrefixCats.length}</strong>
        </div>
      </div>

      ${suspicious.length ? `
        <div class="bg-rose-50 border border-rose-200 rounded-2xl p-3 space-y-2 text-xs">
          <div class="flex items-center justify-between gap-2">
            <span class="font-black text-rose-800">عناصر بأسماء غير واضحة أو قصيرة (${suspicious.length})</span>
            <button type="button" id="nt-toggle-susp" class="text-[11px] font-extrabold text-rose-700 hover:underline">
              ${NOTES_STATE.showSuspicious ? 'إخفاء' : 'عرض القائمة'}
            </button>
          </div>
          ${NOTES_STATE.showSuspicious ? `
            <div class="space-y-1 max-h-40 overflow-y-auto pt-1">
              ${suspicious.map((it) => `
                <div class="bg-white rounded-xl px-3 py-1.5 flex items-center justify-between gap-2 border border-rose-100">
                  <span class="font-bold text-[#0B2A5B] truncate">${escapeHtml(it.name || '(فارغ)')}</span>
                  <span class="text-[11px] font-black text-slate-500 shrink-0" dir="ltr">${escapeHtml(it.code || '—')}</span>
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
      ` : `<p class="text-[11px] text-emerald-700 font-bold">✓ جميع أسماء العناصر المسجلة واضحة وسليمة.</p>`}
    </div>
  `;

  wrap.querySelector('#nt-btn-test-ai')?.addEventListener('click', () => runAiHealthCheck(container, true));
  wrap.querySelector('#nt-toggle-susp')?.addEventListener('click', () => {
    NOTES_STATE.showSuspicious = !NOTES_STATE.showSuspicious;
    renderDiagnostics(container);
  });
  if (window.lucide) window.lucide.createIcons();
}

function paintAll(container) {
  const openGroups = groupNotes(NOTES_STATE.notes.filter((n) => (n.status || 'open') === 'open'));
  const resolvedGroups = groupNotes(NOTES_STATE.notes.filter((n) => n.status === 'resolved'));
  const errorOpenCount = openGroups.filter((g) => g.latest.severity === 'error').length;
  const portalOpenCount = openGroups.filter((g) => g.latest.source === 'book_internal' || g.latest.source === 'book_external').length;

  const kpisEl = container.querySelector('#nt-kpis');
  if (kpisEl) {
    kpisEl.innerHTML = `
      <div class="bg-rose-50 border border-rose-200 rounded-2xl p-3">
        <p class="text-[11px] font-bold text-rose-700">ملاحظات مفتوحة</p>
        <p class="text-xl font-black text-rose-800">${openGroups.length}</p>
      </div>
      <div class="bg-red-50 border border-red-200 rounded-2xl p-3">
        <p class="text-[11px] font-bold text-red-700">أخطاء تقنية مفتوحة</p>
        <p class="text-xl font-black text-red-800">${errorOpenCount}</p>
      </div>
      <div class="bg-amber-50 border border-amber-200 rounded-2xl p-3">
        <p class="text-[11px] font-bold text-amber-800">من لينكات الحجز</p>
        <p class="text-xl font-black text-amber-900">${portalOpenCount}</p>
      </div>
      <div class="bg-emerald-50 border border-emerald-200 rounded-2xl p-3">
        <p class="text-[11px] font-bold text-emerald-700">تم حلها</p>
        <p class="text-xl font-black text-emerald-800">${resolvedGroups.length}</p>
      </div>
    `;
  }

  container.querySelectorAll('[data-nt-status]').forEach((btn) => {
    const active = btn.dataset.ntStatus === NOTES_STATE.statusFilter;
    btn.className = `px-4 py-2 rounded-xl text-xs font-black transition ${active ? 'bg-[#0B2A5B] text-white shadow' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`;
  });

  const filteredRaw = NOTES_STATE.notes.filter((n) => {
    const st = n.status || 'open';
    if (NOTES_STATE.statusFilter !== 'all' && st !== NOTES_STATE.statusFilter) return false;
    if (NOTES_STATE.sourceFilter !== 'all' && n.source !== NOTES_STATE.sourceFilter) return false;
    return true;
  });

  const groups = groupNotes(filteredRaw);
  const listEl = container.querySelector('#nt-list');
  if (!listEl) return;

  if (!groups.length) {
    listEl.innerHTML = `
      <div class="bg-white rounded-3xl p-10 text-center border border-slate-200 space-y-2">
        <div class="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
          <i data-lucide="check-circle-2" class="w-7 h-7"></i>
        </div>
        <p class="font-black text-[#0B2A5B]">لا توجد ملاحظات في هذا العرض حالياً</p>
        <p class="text-xs text-slate-500">أي خطأ أو تنبيه يحدث في لينكات الحجز أو مساعد التحضير سيصل هنا تلقائياً.</p>
      </div>
    `;
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  listEl.innerHTML = groups.map((g) => {
    const n = g.latest;
    const isResolved = n.status === 'resolved';
    const sev = NOTE_SEVERITY_META[n.severity] || NOTE_SEVERITY_META.info;
    const sourceLabels = Array.from(g.sources).map((s) => NOTE_SOURCE_LABELS[s] || s).join(' • ');

    return `
      <div class="bg-white rounded-3xl p-4 sm:p-5 border ${isResolved ? 'border-slate-200 opacity-75' : n.severity === 'error' ? 'border-red-300' : 'border-amber-200'} shadow-xs space-y-2.5">
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
          <div class="space-y-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2.5 py-0.5 rounded-full border text-[11px] font-extrabold ${sev.badgeClass}">${sev.label}</span>
              <span class="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold">${escapeHtml(sourceLabels)}</span>
              ${g.count > 1 ? `<span class="px-2 py-0.5 rounded-full bg-[#0B2A5B] text-white text-[10px] font-black">تكرر × ${g.count}</span>` : ''}
              ${isResolved ? `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">✓ تم الحل</span>` : ''}
            </div>
            <h4 class="font-black text-[#0B2A5B] text-sm sm:text-base">${escapeHtml(n.title)}</h4>
          </div>
          <span class="text-[11px] text-slate-400 font-bold shrink-0">${escapeHtml(formatDateTimeAr(n.createdAt || n.createdAtMs))}</span>
        </div>

        ${n.details ? `<p class="text-xs text-slate-700 leading-relaxed whitespace-pre-line bg-slate-50 p-3 rounded-2xl border border-slate-200/70">${escapeHtml(n.details)}</p>` : ''}

        <div class="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-slate-100">
          <span class="text-[10px] text-slate-400 truncate max-w-xs" dir="ltr">${escapeHtml(n.pageUrl || '')}</span>
          <div class="flex gap-2">
            <button type="button" data-nt-toggle="${escapeHtml(g.ids.join(','))}" data-nt-next="${isResolved ? 'open' : 'resolved'}"
              class="px-3.5 py-1.5 rounded-xl ${isResolved ? 'bg-amber-100 text-amber-900' : 'bg-emerald-600 text-white hover:bg-emerald-700'} text-xs font-extrabold">
              ${isResolved ? 'إعادة فتح' : 'تحديد كتم الحل'}
            </button>
            <button type="button" data-nt-del="${escapeHtml(g.ids.join(','))}"
              class="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold">
              حذف
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('[data-nt-toggle]').forEach((b) => {
    b.onclick = async () => {
      if (!requireOnline()) return;
      const ids = b.dataset.ntToggle.split(',').filter(Boolean);
      const nextStatus = b.dataset.ntNext;
      try {
        const batch = writeBatch(db);
        for (const id of ids) batch.update(doc(db, 'systemNotes', id), { status: nextStatus });
        await batch.commit();
        showToast(nextStatus === 'resolved' ? 'تم تحديد الملاحظة كمحلولة.' : 'تمت إعادة فتح الملاحظة.', 'success');
      } catch {
        showToast('تعذر تحديث الملاحظة.', 'error');
      }
    };
  });

  listEl.querySelectorAll('[data-nt-del]').forEach((b) => {
    b.onclick = async () => {
      if (!requireOnline()) return;
      const ids = b.dataset.ntDel.split(',').filter(Boolean);
      if (!confirm(`هل تريد حذف هذه الملاحظة${ids.length > 1 ? ` (${ids.length} سجل مكرر)` : ''}؟`)) return;
      try {
        const batch = writeBatch(db);
        for (const id of ids) batch.delete(doc(db, 'systemNotes', id));
        await batch.commit();
        showToast('تم الحذف.', 'info');
      } catch {
        showToast('تعذر الحذف.', 'error');
      }
    };
  });

  if (window.lucide) window.lucide.createIcons();
}

async function resolveAllOpenNotes() {
  if (!requireOnline()) return;
  const open = NOTES_STATE.notes.filter((n) => (n.status || 'open') === 'open');
  if (!open.length) { showToast('لا توجد ملاحظات مفتوحة.', 'info'); return; }
  if (!confirm(`تحديد جميع الملاحظات المفتوحة (${open.length}) كمحلولة؟`)) return;
  const CHUNK = 200;
  for (let i = 0; i < open.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const n of open.slice(i, i + CHUNK)) {
      batch.update(doc(db, 'systemNotes', n.id), { status: 'resolved' });
    }
    await batch.commit();
  }
  showToast('تم تحديد جميع الملاحظات كمحلولة.', 'success');
}

async function clearResolvedNotes() {
  if (!requireOnline()) return;
  const resolved = NOTES_STATE.notes.filter((n) => n.status === 'resolved');
  if (!resolved.length) { showToast('لا توجد ملاحظات محلولة لمسحها.', 'info'); return; }
  if (!confirm(`حذف جميع الملاحظات المحلولة (${resolved.length}) نهائياً؟`)) return;
  const CHUNK = 200;
  for (let i = 0; i < resolved.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const n of resolved.slice(i, i + CHUNK)) {
      batch.delete(doc(db, 'systemNotes', n.id));
    }
    await batch.commit();
  }
  showToast('تم مسح الملاحظات المحلولة.', 'info');
}

function openAddManualNoteModal() {
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <h3 class="font-black text-base">إضافة ملاحظة جديدة</h3>
        <button type="button" class="nm-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>
      <form id="nm-form" class="p-5 space-y-3.5">
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">العنوان *</label>
          <input id="nm-title" type="text" required placeholder="مثال: مراجعة اسم العنصر GM-029"
            class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold" />
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">الأهمية</label>
          <select id="nm-sev" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold">
            <option value="info">ملاحظة</option>
            <option value="warning">تحذير</option>
            <option value="error">خطأ يحتاج إصلاح</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">التفاصيل</label>
          <textarea id="nm-details" rows="3" placeholder="اكتب تفاصيل الملاحظة..."
            class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm"></textarea>
        </div>
        <div class="flex justify-end gap-2">
          <button type="button" class="nm-close px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold">إلغاء</button>
          <button type="submit" class="px-6 py-2 rounded-xl bg-[#0B2A5B] text-white text-xs font-black">حفظ</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.nm-close').forEach((b) => (b.onclick = () => modal.remove()));

  modal.querySelector('#nm-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    const title = modal.querySelector('#nm-title').value.trim();
    const severity = modal.querySelector('#nm-sev').value;
    const details = modal.querySelector('#nm-details').value.trim();
    const ok = await reportSystemNote({
      source: 'manual',
      severity,
      category: 'manual',
      title,
      details,
      fingerprint: `manual:${Date.now()}`,
      bypassThrottle: true
    });
    if (ok) {
      showToast('تمت إضافة الملاحظة.', 'success');
      modal.remove();
    } else {
      showToast('تعذر حفظ الملاحظة — تأكد من نشر قواعد Firestore الجديدة.', 'error');
    }
  };
}
