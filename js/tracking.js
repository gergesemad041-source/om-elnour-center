import {
  collection,
  doc,
  addDoc,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import {
  APP_STATE,
  hasPerm,
  escapeHtml,
  normalizeArabic,
  normalizeDigits,
  requireOnline,
  showToast,
  openArabicPrintReport
} from "./state.js";
import { getTodayISO, addDaysISO, formatArabicDate } from "./booking-utils.js";

let unsubUsers = null;
let unsubManual = null;
let unsubLogs = null;
let unsubQuizScores = null;

const TR_FIELDS = [
  { key: 'service', label: 'حضور الخدمة', activeCls: 'bg-emerald-100 border-emerald-300 text-emerald-900' },
  { key: 'liturgy', label: 'القداس', activeCls: 'bg-blue-100 border-blue-300 text-blue-900' },
  { key: 'communion', label: 'التناول', activeCls: 'bg-violet-100 border-violet-300 text-violet-900' },
  { key: 'confession', label: 'الاعتراف', activeCls: 'bg-amber-100 border-amber-300 text-amber-900' }
];

const TR_STATE = {
  registeredUsers: [],
  manualServants: [],
  logsByDate: {},
  quizScoresByUid: {},
  activeTab: 'daily',
  selectedDate: getTodayISO(),
  draftTitle: '',
  draftEntries: {},
  searchQuery: '',
  reportMode: 'range',
  reportSingleDate: getTodayISO(),
  reportFrom: addDaysISO(getTodayISO(), -30),
  reportTo: getTodayISO(),
  reportScatteredDates: new Set()
};

export function cleanupTrackingListeners() {
  if (unsubUsers) { unsubUsers(); unsubUsers = null; }
  if (unsubManual) { unsubManual(); unsubManual = null; }
  if (unsubLogs) { unsubLogs(); unsubLogs = null; }
  if (unsubQuizScores) { unsubQuizScores(); unsubQuizScores = null; }
}

function getAllRosterMembers() {
  const map = new Map();
  for (const u of TR_STATE.registeredUsers) {
    if (u.status !== 'active' || u.hiddenFromLists) continue;
    map.set(u.id, {
      id: u.id,
      name: u.name || 'خادم',
      phone: u.phone || '',
      tag: u.role === 'manager' ? 'مسؤول مركز' : 'حساب مسجل',
      source: 'user',
      quizPoints: TR_STATE.quizScoresByUid[u.id] || 0
    });
  }
  for (const m of TR_STATE.manualServants) {
    const key = `m_${m.id}`;
    map.set(key, {
      id: key,
      rawId: m.id,
      name: m.name || '',
      phone: m.phone || '',
      tag: m.service || 'قائمة المتابعة',
      source: 'manual',
      quizPoints: 0
    });
  }
  return Array.from(map.values()).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
}

function loadDraftForSelectedDate() {
  const rec = TR_STATE.logsByDate[TR_STATE.selectedDate];
  TR_STATE.draftTitle = rec?.title || '';
  TR_STATE.draftEntries = JSON.parse(JSON.stringify(rec?.entries || {}));
}

export function renderTrackingView(container) {
  const canView = hasPerm('tracking', 'view') || hasPerm('tracking', 'edit');
  if (!canView) {
    container.innerHTML = `<div class="bg-amber-50 text-amber-800 p-6 rounded-2xl font-bold text-center">لا تملك صلاحية عرض قسم متابعة الخدام.</div>`;
    return;
  }

  container.innerHTML = `
    <div class="space-y-5">
      <div class="bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-[#C5D7F5]/70 space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 class="text-xl font-black text-[#0B2A5B] flex items-center gap-2">
              <i data-lucide="clipboard-check" class="w-6 h-6 text-violet-600"></i>
              متابعة خدام المركز
            </h2>
            <p class="text-xs text-slate-500 mt-0.5">تسجيل الحضور والقداس والتناول والاعتراف، مع الربط التلقائي بدرجات المسابقة وتقارير Excel و PDF.</p>
          </div>
          <div id="tr-top-kpis" class="flex flex-wrap gap-2"></div>
        </div>
      </div>

      <div class="grid grid-cols-3 bg-white p-1.5 rounded-2xl shadow-xs border border-slate-200">
        <button data-tr-tab="daily" class="py-2.5 rounded-xl text-xs sm:text-sm font-black transition">تسجيل المتابعة</button>
        <button data-tr-tab="reports" class="py-2.5 rounded-xl text-xs sm:text-sm font-black transition">التقارير (Excel / PDF)</button>
        <button data-tr-tab="roster" class="py-2.5 rounded-xl text-xs sm:text-sm font-black transition">قائمة الخدام</button>
      </div>

      <div id="tr-body"></div>
    </div>
  `;

  container.querySelectorAll('[data-tr-tab]').forEach((btn) => {
    btn.onclick = () => {
      TR_STATE.activeTab = btn.dataset.trTab;
      renderTrTab(container);
    };
  });

  cleanupTrackingListeners();

  unsubUsers = onSnapshot(query(collection(db, 'users'), where('hiddenFromLists', '==', false)), (snap) => {
    TR_STATE.registeredUsers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderTrTopKpis(container);
    renderTrTab(container);
  }, () => {});

  unsubManual = onSnapshot(collection(db, 'trackingServants'), (snap) => {
    TR_STATE.manualServants = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderTrTopKpis(container);
    renderTrTab(container);
  }, () => {});

  unsubLogs = onSnapshot(collection(db, 'trackingLogs'), (snap) => {
    const map = {};
    snap.docs.forEach((d) => { map[d.id] = { id: d.id, ...d.data() }; });
    TR_STATE.logsByDate = map;
    loadDraftForSelectedDate();
    renderTrTopKpis(container);
    renderTrTab(container);
  }, () => { if (!APP_STATE.user) return; showToast('تعذر تحميل سجلات المتابعة — تأكد من نشر قواعد Firestore.', 'error') });

  unsubQuizScores = onSnapshot(collection(db, 'quizScores'), (snap) => {
    const totals = {};
    snap.docs.forEach((d) => {
      const s = d.data();
      if (s.userId) totals[s.userId] = (totals[s.userId] || 0) + Number(s.totalScore || 0);
    });
    TR_STATE.quizScoresByUid = totals;
    renderTrTab(container);
  }, () => {});

  loadDraftForSelectedDate();
  renderTrTopKpis(container);
  renderTrTab(container);
}

function renderTrTopKpis(container) {
  const el = container.querySelector('#tr-top-kpis');
  if (!el) return;
  const membersCnt = getAllRosterMembers().length;
  const daysCnt = Object.keys(TR_STATE.logsByDate).length;
  el.innerHTML = `
    <span class="px-3 py-1.5 rounded-xl bg-violet-50 border border-violet-200 text-violet-900 text-xs font-extrabold">عدد الخدام: ${membersCnt}</span>
    <span class="px-3 py-1.5 rounded-xl bg-[#EBF3FF] border border-[#C5D7F5] text-[#0B2A5B] text-xs font-extrabold">أيام مسجلة: ${daysCnt}</span>
  `;
}

function renderTrTab(container) {
  container.querySelectorAll('[data-tr-tab]').forEach((btn) => {
    const active = btn.dataset.trTab === TR_STATE.activeTab;
    btn.className = `py-2.5 rounded-xl text-xs sm:text-sm font-black transition ${active ? 'bg-violet-700 text-white shadow' : 'text-slate-600 hover:text-violet-700'}`;
  });

  const body = container.querySelector('#tr-body');
  if (!body) return;

  if (TR_STATE.activeTab === 'daily') renderDailyTab(body, container);
  else if (TR_STATE.activeTab === 'reports') renderReportsTab(body);
  else renderRosterTab(body);

  if (window.lucide) window.lucide.createIcons();
}

function renderDailyTab(body, rootContainer) {
  const canEdit = hasPerm('tracking', 'edit');
  const members = getAllRosterMembers();
  const recordedDates = Object.keys(TR_STATE.logsByDate).sort().reverse();
  const hasSavedLog = Boolean(TR_STATE.logsByDate[TR_STATE.selectedDate]);

  body.innerHTML = `
    <div class="space-y-4">
      <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-xs space-y-3.5">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">تاريخ المتابعة</label>
            <input id="tr-date-input" type="date" value="${TR_STATE.selectedDate}"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-black text-[#0B2A5B]" />
          </div>
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold text-slate-600 mb-1">عنوان اليوم / الاجتماع (اختياري)</label>
            <input id="tr-day-title" type="text" value="${escapeHtml(TR_STATE.draftTitle)}" ${canEdit ? '' : 'disabled'}
              placeholder="مثال: اجتماع الخدمة الأسبوعي / يوم روحي"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold" />
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2.5 py-1 rounded-full text-[11px] font-extrabold ${hasSavedLog ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
              ${hasSavedLog ? 'تم حفظ هذا اليوم (يمكنك التعديل)' : 'يوم جديد لم يُحفظ بعد (غير المحدد = غائب)'}
            </span>
            ${canEdit && members.length ? `
              <button type="button" id="tr-mark-all-present" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0B2A5B] text-xs font-bold">
                تحديد الكل حاضر بالخدمة
              </button>
            ` : ''}
          </div>
          <div class="flex items-center gap-2">
            ${canEdit && hasSavedLog ? `
              <button type="button" id="tr-delete-day" class="px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 text-xs font-extrabold">
                حذف اليوم
              </button>
            ` : ''}
            ${canEdit ? `
              <button type="button" id="tr-save-day" class="px-6 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs sm:text-sm font-black shadow flex items-center gap-1.5">
                <i data-lucide="save" class="w-4 h-4"></i>
                حفظ متابعة اليوم
              </button>
            ` : ''}
          </div>
        </div>
      </div>

      <div class="relative">
        <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2"></i>
        <input id="tr-search" type="search" value="${escapeHtml(TR_STATE.searchQuery)}"
          placeholder="ابحث باسم الخادم..."
          class="w-full pr-10 pl-4 py-2.5 rounded-2xl bg-white border border-slate-200 text-sm font-semibold outline-none focus:border-violet-600" />
      </div>

      <div id="tr-checklist-wrap"></div>

      ${recordedDates.length ? `
        <div class="bg-white rounded-3xl p-4 border border-slate-200 space-y-2.5">
          <p class="text-xs font-black text-[#0B2A5B]">الأيام المسجلة سابقاً (اضغط على أي يوم لعرضه أو تعديله):</p>
          <div class="flex flex-wrap gap-2">
            ${recordedDates.slice(0, 20).map((d) => {
              const log = TR_STATE.logsByDate[d];
              const presentCnt = Object.values(log.entries || {}).filter((e) => e.service).length;
              const active = d === TR_STATE.selectedDate;
              return `
                <button data-tr-pick-date="${d}" class="px-3 py-1.5 rounded-xl text-xs font-extrabold border transition ${active ? 'bg-violet-700 text-white border-violet-700 shadow' : 'bg-slate-50 text-[#0B2A5B] border-slate-200 hover:border-violet-400'}">
                  ${formatArabicDate(d)} (${presentCnt} حاضر)
                </button>
              `;
            }).join('')}
          </div>
        </div>
      ` : ''}
    </div>
  `;

  body.querySelector('#tr-date-input').onchange = (e) => {
    TR_STATE.selectedDate = e.target.value || getTodayISO();
    loadDraftForSelectedDate();
    renderDailyTab(body, rootContainer);
    if (window.lucide) window.lucide.createIcons();
  };

  body.querySelector('#tr-day-title').oninput = (e) => { TR_STATE.draftTitle = e.target.value; };
  body.querySelector('#tr-search').oninput = (e) => {
    TR_STATE.searchQuery = e.target.value;
    renderDailyChecklist(body.querySelector('#tr-checklist-wrap'), canEdit);
  };

  body.querySelector('#tr-mark-all-present')?.addEventListener('click', () => {
    for (const m of members) {
      if (!TR_STATE.draftEntries[m.id]) TR_STATE.draftEntries[m.id] = {};
      TR_STATE.draftEntries[m.id].service = true;
    }
    renderDailyChecklist(body.querySelector('#tr-checklist-wrap'), canEdit);
  });

  body.querySelector('#tr-save-day')?.addEventListener('click', async () => {
    if (!requireOnline()) return;
    const cleanEntries = {};
    for (const m of members) {
      const e = TR_STATE.draftEntries[m.id] || {};
      cleanEntries[m.id] = {
        name: m.name,
        service: Boolean(e.service),
        liturgy: Boolean(e.liturgy),
        communion: Boolean(e.communion),
        confession: Boolean(e.confession),
        note: String(e.note || '').trim()
      };
    }
    try {
      await setDoc(doc(db, 'trackingLogs', TR_STATE.selectedDate), {
        date: TR_STATE.selectedDate,
        title: TR_STATE.draftTitle.trim(),
        entries: cleanEntries,
        updatedBy: APP_STATE.profile?.name || '',
        updatedAt: serverTimestamp()
      }, { merge: true });
      showToast(`تم حفظ متابعة يوم ${formatArabicDate(TR_STATE.selectedDate)} بنجاح.`, 'success');
    } catch {
      showToast('فشل حفظ المتابعة — تأكد من صلاحيات Firestore.', 'error');
    }
  });

  body.querySelector('#tr-delete-day')?.addEventListener('click', async () => {
    if (!requireOnline()) return;
    if (!confirm(`هل أنت متأكد من حذف سجل يوم ${formatArabicDate(TR_STATE.selectedDate)} بالكامل؟`)) return;
    await deleteDoc(doc(db, 'trackingLogs', TR_STATE.selectedDate));
    TR_STATE.draftTitle = '';
    TR_STATE.draftEntries = {};
    showToast('تم حذف سجل اليوم.', 'warning');
  });

  body.querySelectorAll('[data-tr-pick-date]').forEach((btn) => {
    btn.onclick = () => {
      TR_STATE.selectedDate = btn.dataset.trPickDate;
      loadDraftForSelectedDate();
      renderDailyTab(body, rootContainer);
      if (window.lucide) window.lucide.createIcons();
    };
  });

  renderDailyChecklist(body.querySelector('#tr-checklist-wrap'), canEdit);
}

function renderDailyChecklist(wrap, canEdit) {
  if (!wrap) return;
  const qNorm = normalizeArabic(TR_STATE.searchQuery);
  const members = getAllRosterMembers().filter((m) =>
    !qNorm || normalizeArabic(`${m.name} ${m.phone} ${m.tag}`).includes(qNorm)
  );

  if (!members.length) {
    wrap.innerHTML = `
      <div class="bg-white rounded-3xl p-8 text-center border border-slate-200 space-y-2">
        <p class="font-black text-[#0B2A5B]">لا يوجد خدام مسجلون في قائمة المتابعة بعد</p>
        <p class="text-xs text-slate-500">أضف أسماء الخدام من تبويب <strong>"قائمة الخدام"</strong> بالأعلى أو انتظر تفعيل حساباتهم.</p>
      </div>
    `;
    return;
  }

  wrap.innerHTML = `
    <div class="space-y-2.5">
      ${members.map((m) => {
        const e = TR_STATE.draftEntries[m.id] || {};
        return `
          <div class="bg-white rounded-2xl p-3.5 sm:p-4 border ${e.service ? 'border-emerald-300 bg-emerald-50/20' : 'border-slate-200'} shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div class="min-w-[200px]">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-black text-[#0B2A5B] text-sm">${escapeHtml(m.name)}</span>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">${escapeHtml(m.tag)}</span>
                ${m.quizPoints > 0 ? `<span class="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">🏆 ${m.quizPoints} نقطة مسابقة</span>` : ''}
              </div>
              ${m.phone ? `<p class="text-[11px] text-slate-400 mt-0.5">${escapeHtml(m.phone)}</p>` : ''}
            </div>

            <div class="flex flex-wrap items-center gap-2 sm:gap-2.5">
              ${TR_FIELDS.map((f) => `
                <label class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-extrabold cursor-pointer transition ${
                  e[f.key] ? f.activeCls : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                } ${canEdit ? '' : 'pointer-events-none opacity-80'}">
                  <input type="checkbox" data-tr-chk="${m.id}" data-tr-field="${f.key}" ${e[f.key] ? 'checked' : ''} ${canEdit ? '' : 'disabled'} class="w-4 h-4 accent-[#0B2A5B]" />
                  <span>${f.label}</span>
                </label>
              `).join('')}

              <input type="text" data-tr-note="${m.id}" value="${escapeHtml(e.note || '')}" ${canEdit ? '' : 'disabled'}
                placeholder="ملاحظة..."
                class="flex-1 min-w-[140px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50 focus:bg-white outline-none" />
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  wrap.querySelectorAll('[data-tr-chk]').forEach((chk) => {
    chk.onchange = () => {
      const id = chk.dataset.trChk;
      const field = chk.dataset.trField;
      if (!TR_STATE.draftEntries[id]) TR_STATE.draftEntries[id] = {};
      TR_STATE.draftEntries[id][field] = chk.checked;
      renderDailyChecklist(wrap, canEdit);
    };
  });

  wrap.querySelectorAll('[data-tr-note]').forEach((inp) => {
    inp.oninput = () => {
      const id = inp.dataset.trNote;
      if (!TR_STATE.draftEntries[id]) TR_STATE.draftEntries[id] = {};
      TR_STATE.draftEntries[id].note = inp.value;
    };
  });
}

function renderRosterTab(body) {
  const canEdit = hasPerm('tracking', 'edit');
  const members = getAllRosterMembers();

  body.innerHTML = `
    <div class="space-y-4">
      ${canEdit ? `
        <form id="tr-add-member-form" class="bg-white rounded-3xl p-4 sm:p-5 border border-[#C5D7F5] shadow-xs space-y-3">
          <h3 class="font-black text-[#0B2A5B] text-sm">إضافة خادم لقائمة المتابعة (اختياري للخدام غير المسجلين بحساب بعد)</h3>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input id="tr-m-name" type="text" required placeholder="الاسم ثلاثي *" class="px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold" />
            <input id="tr-m-phone" type="tel" placeholder="رقم الموبايل (اختياري)" class="px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold" />
            <div class="flex gap-2">
              <input id="tr-m-service" type="text" placeholder="الدور / الخدمة" class="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold" />
              <button type="submit" class="px-5 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-black shrink-0">إضافة</button>
            </div>
          </div>
        </form>
      ` : ''}

      <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 space-y-2.5">
        <div class="flex items-center justify-between">
          <h3 class="font-black text-[#0B2A5B] text-sm">كل الخدام في قائمة المتابعة (${members.length})</h3>
          <span class="text-[11px] text-slate-400">الحسابات المفعّلة تظهر هنا تلقائياً</span>
        </div>
        ${members.length ? members.map((m) => `
          <div class="flex items-center justify-between gap-3 p-3 rounded-2xl border border-slate-200 bg-slate-50/60 text-xs">
            <div>
              <span class="font-black text-[#0B2A5B] text-sm">${escapeHtml(m.name)}</span>
              <span class="mr-2 px-2 py-0.5 rounded-full text-[10px] font-bold ${m.source === 'user' ? 'bg-emerald-100 text-emerald-800' : 'bg-violet-100 text-violet-800'}">${escapeHtml(m.tag)}</span>
              ${m.phone ? `<p class="text-slate-500 mt-0.5">${escapeHtml(m.phone)}</p>` : ''}
            </div>
            ${canEdit && m.source === 'manual' ? `
              <button data-tr-del-m="${m.rawId}" class="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 font-bold">حذف</button>
            ` : ''}
          </div>
        `).join('') : `<p class="text-center text-xs text-slate-400 py-6">لا يوجد خدام مضافون حالياً.</p>`}
      </div>
    </div>
  `;

  body.querySelector('#tr-add-member-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    const name = body.querySelector('#tr-m-name').value.trim();
    const phone = normalizeDigits(body.querySelector('#tr-m-phone').value);
    const service = body.querySelector('#tr-m-service').value.trim();
    if (!name) return;
    await addDoc(collection(db, 'trackingServants'), { name, phone, service, createdAt: serverTimestamp() });
    showToast(`تم إضافة ${name} لقائمة المتابعة.`, 'success');
    e.target.reset();
  });

  body.querySelectorAll('[data-tr-del-m]').forEach((btn) => {
    btn.onclick = async () => {
      if (!requireOnline()) return;
      if (!confirm('هل تريد حذف هذا الاسم من قائمة المتابعة؟')) return;
      await deleteDoc(doc(db, 'trackingServants', btn.dataset.trDelM));
      showToast('تم الحذف.', 'info');
    };
  });
}

function renderReportsTab(body) {
  const canExport = hasPerm('tracking', 'export');
  const allDates = Object.keys(TR_STATE.logsByDate).sort();

  let targetDates = [];
  let rangeSubtitle = '';
  if (TR_STATE.reportMode === 'single') {
    targetDates = TR_STATE.logsByDate[TR_STATE.reportSingleDate] ? [TR_STATE.reportSingleDate] : [];
    rangeSubtitle = `تقرير يوم: ${formatArabicDate(TR_STATE.reportSingleDate)}`;
  } else if (TR_STATE.reportMode === 'range') {
    targetDates = allDates.filter((d) => d >= TR_STATE.reportFrom && d <= TR_STATE.reportTo);
    rangeSubtitle = `تقرير الفترة من ${formatArabicDate(TR_STATE.reportFrom)} إلى ${formatArabicDate(TR_STATE.reportTo)}`;
  } else {
    targetDates = allDates.filter((d) => TR_STATE.reportScatteredDates.has(d));
    rangeSubtitle = `تقرير أيام متفرقة (${targetDates.length} أيام)`;
  }

  const members = getAllRosterMembers();
  const totalDays = targetDates.length;

  const summaryRows = members.map((m) => {
    let service = 0, liturgy = 0, communion = 0, confession = 0;
    const notes = [];
    for (const d of targetDates) {
      const e = TR_STATE.logsByDate[d]?.entries?.[m.id];
      if (!e) continue;
      if (e.service) service++;
      if (e.liturgy) liturgy++;
      if (e.communion) communion++;
      if (e.confession) confession++;
      if (e.note) notes.push(`${d}: ${e.note}`);
    }
    const pct = totalDays > 0 ? Math.round((service / totalDays) * 100) : 0;
    return { ...m, service, liturgy, communion, confession, pct, notes: notes.join(' | ') };
  });

  const avgPct = summaryRows.length
    ? Math.round(summaryRows.reduce((s, r) => s + r.pct, 0) / summaryRows.length)
    : 0;

  body.innerHTML = `
    <div class="space-y-4">
      <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap gap-2">
            ${[
              ['range', 'فترة (من — إلى)'],
              ['single', 'يوم واحد'],
              ['scattered', 'أيام متفرقة']
            ].map(([k, lbl]) => `
              <button data-rmode="${k}" class="px-3.5 py-2 rounded-xl text-xs font-extrabold transition ${TR_STATE.reportMode === k ? 'bg-[#0B2A5B] text-white shadow' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}">${lbl}</button>
            `).join('')}
          </div>

          ${canExport ? `
            <div class="flex gap-2">
              <button id="tr-export-excel" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-1.5">
                <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
                تصدير Excel
              </button>
              <button id="tr-export-pdf" class="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold flex items-center gap-1.5">
                <i data-lucide="printer" class="w-4 h-4"></i>
                تقرير PDF
              </button>
            </div>
          ` : ''}
        </div>

        ${TR_STATE.reportMode === 'single' ? `
          <div>
            <label class="block text-xs font-bold text-slate-500 mb-1">اختر اليوم</label>
            <input id="tr-rep-single" type="date" value="${TR_STATE.reportSingleDate}" class="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
          </div>
        ` : TR_STATE.reportMode === 'range' ? `
          <div class="flex flex-wrap gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-500 mb-1">من تاريخ</label>
              <input id="tr-rep-from" type="date" value="${TR_STATE.reportFrom}" class="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-500 mb-1">إلى تاريخ</label>
              <input id="tr-rep-to" type="date" value="${TR_STATE.reportTo}" class="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold" />
            </div>
          </div>
        ` : `
          <div class="space-y-2">
            <p class="text-xs font-bold text-slate-600">اختر الأيام المسجلة المطلوب تضمينها في التقرير:</p>
            <div class="flex flex-wrap gap-2">
              ${allDates.length ? allDates.map((d) => `
                <label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${TR_STATE.reportScatteredDates.has(d) ? 'bg-violet-100 border-violet-400 text-violet-900' : 'bg-slate-50 border-slate-200 text-slate-600'}">
                  <input type="checkbox" data-scat-date="${d}" ${TR_STATE.reportScatteredDates.has(d) ? 'checked' : ''} />
                  ${formatArabicDate(d)}
                </label>
              `).join('') : `<span class="text-xs text-slate-400">لا توجد أيام مسجلة بعد.</span>`}
            </div>
          </div>
        `}
      </div>

      <div class="grid grid-cols-3 gap-3">
        <div class="bg-white rounded-2xl p-3.5 border border-slate-200">
          <p class="text-[11px] font-bold text-slate-500">الأيام المشمولة</p>
          <p class="text-xl font-black text-[#0B2A5B]">${totalDays}</p>
        </div>
        <div class="bg-white rounded-2xl p-3.5 border border-slate-200">
          <p class="text-[11px] font-bold text-slate-500">عدد الخدام</p>
          <p class="text-xl font-black text-violet-700">${summaryRows.length}</p>
        </div>
        <div class="bg-white rounded-2xl p-3.5 border border-slate-200">
          <p class="text-[11px] font-bold text-slate-500">متوسط نسبة الحضور</p>
          <p class="text-xl font-black text-emerald-700">${avgPct}%</p>
        </div>
      </div>

      <div class="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-xs">
        <div class="overflow-x-auto">
          <table class="w-full text-xs text-right">
            <thead class="bg-[#0B2A5B] text-white">
              <tr>
                <th class="px-3.5 py-3 font-extrabold">الاسم</th>
                <th class="px-3 py-3 font-extrabold text-center">حضور الخدمة</th>
                <th class="px-3 py-3 font-extrabold text-center">القداس</th>
                <th class="px-3 py-3 font-extrabold text-center">التناول</th>
                <th class="px-3 py-3 font-extrabold text-center">الاعتراف</th>
                <th class="px-3 py-3 font-extrabold text-center">النسبة</th>
                <th class="px-3 py-3 font-extrabold text-center">نقاط المسابقة</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${summaryRows.length ? summaryRows.map((r) => `
                <tr class="hover:bg-slate-50">
                  <td class="px-3.5 py-2.5 font-black text-[#0B2A5B] whitespace-nowrap">${escapeHtml(r.name)}</td>
                  <td class="px-3 py-2.5 text-center font-bold">${r.service} / ${totalDays}</td>
                  <td class="px-3 py-2.5 text-center font-bold">${r.liturgy}</td>
                  <td class="px-3 py-2.5 text-center font-bold">${r.communion}</td>
                  <td class="px-3 py-2.5 text-center font-bold">${r.confession}</td>
                  <td class="px-3 py-2.5 text-center">
                    <span class="px-2 py-0.5 rounded-full text-[11px] font-black ${r.pct >= 75 ? 'bg-emerald-100 text-emerald-800' : r.pct >= 50 ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-700'}">${r.pct}%</span>
                  </td>
                  <td class="px-3 py-2.5 text-center font-black text-amber-700">${r.quizPoints}</td>
                </tr>
              `).join('') : `<tr><td colspan="7" class="p-8 text-center text-slate-400 font-bold">لا توجد بيانات للعرض.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  body.querySelectorAll('[data-rmode]').forEach((b) => {
    b.onclick = () => { TR_STATE.reportMode = b.dataset.rmode; renderReportsTab(body); if (window.lucide) window.lucide.createIcons(); };
  });
  body.querySelector('#tr-rep-single')?.addEventListener('change', (e) => { TR_STATE.reportSingleDate = e.target.value; renderReportsTab(body); });
  body.querySelector('#tr-rep-from')?.addEventListener('change', (e) => { TR_STATE.reportFrom = e.target.value; renderReportsTab(body); });
  body.querySelector('#tr-rep-to')?.addEventListener('change', (e) => { TR_STATE.reportTo = e.target.value; renderReportsTab(body); });
  body.querySelectorAll('[data-scat-date]').forEach((chk) => {
    chk.onchange = () => {
      if (chk.checked) TR_STATE.reportScatteredDates.add(chk.dataset.scatDate);
      else TR_STATE.reportScatteredDates.delete(chk.dataset.scatDate);
      renderReportsTab(body);
    };
  });

  body.querySelector('#tr-export-excel')?.addEventListener('click', () => {
    if (!window.XLSX) { showToast('مكتبة الإكسيل غير محملة.', 'error'); return; }
    const rows = summaryRows.map((r) => ({
      'الاسم': r.name,
      'الموبايل': r.phone,
      'حضور الخدمة': `${r.service} / ${totalDays}`,
      'القداس': r.liturgy,
      'التناول': r.communion,
      'الاعتراف': r.confession,
      'نسبة الحضور': `${r.pct}%`,
      'نقاط المسابقة': r.quizPoints,
      'ملاحظات': r.notes
    }));
    const ws = window.XLSX.utils.json_to_sheet(rows);
    const wb = window.XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    window.XLSX.utils.book_append_sheet(wb, ws, 'متابعة الخدام');
    window.XLSX.writeFile(wb, `متابعة_خدام_مركز_ام_النور_${getTodayISO()}.xlsx`);
    showToast('تم تصدير تقرير المتابعة إلى إكسيل.', 'success');
  });

  body.querySelector('#tr-export-pdf')?.addEventListener('click', () => {
    openArabicPrintReport({
      title: 'تقرير متابعة خدام مركز أم النور',
      subtitle: rangeSubtitle,
      kpis: [
        { label: 'عدد الأيام المشمولة', value: String(totalDays) },
        { label: 'عدد الخدام', value: String(summaryRows.length) },
        { label: 'متوسط نسبة الحضور', value: `${avgPct}%` }
      ],
      headers: ['الاسم', 'حضور الخدمة', 'القداس', 'التناول', 'الاعتراف', 'النسبة', 'نقاط المسابقة'],
      rows: summaryRows.map((r) => [
        r.name, `${r.service} / ${totalDays}`, String(r.liturgy), String(r.communion), String(r.confession), `${r.pct}%`, String(r.quizPoints)
      ])
    });
  });
}
