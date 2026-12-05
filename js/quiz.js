import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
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
  requireOnline,
  showToast,
  openArabicPrintReport
} from "./state.js";
import { getTodayISO } from "./booking-utils.js";

let unsubQuizzes = null;
let unsubScores = null;
let unsubMySubs = null;
let unsubAllSubs = null;
let activeTimerInterval = null;

const QZ_STATE = {
  quizzes: [],
  scores: [],
  mySubsByQuiz: {},
  allSubs: [],
  activeTab: 'play',
  lbQuizId: 'all',
  gradeQuizId: 'all',
  gradeStatusFilter: 'pending'
};

const Q_TYPES = {
  mcq: 'اختيار من متعدد (تصحيح تلقائي)',
  tf: 'صح أم خطأ (تصحيح تلقائي)',
  fill: 'أكمل (تلقائي + مراجعة)',
  essay: 'سؤال مقالي (تصحيح يدوي)'
};

export function cleanupQuizListeners() {
  if (unsubQuizzes) { unsubQuizzes(); unsubQuizzes = null; }
  if (unsubScores) { unsubScores(); unsubScores = null; }
  if (unsubMySubs) { unsubMySubs(); unsubMySubs = null; }
  if (unsubAllSubs) { unsubAllSubs(); unsubAllSubs = null; }
  if (activeTimerInterval) { clearInterval(activeTimerInterval); activeTimerInterval = null; }
}

export function renderQuizView(container) {
  const canPlay = hasPerm('quiz', 'participate');
  const canManage = hasPerm('quiz', 'manage');
  const canGrade = hasPerm('quiz', 'grade') || canManage;

  if (!canPlay && !canManage && !canGrade) {
    container.innerHTML = `<div class="bg-amber-50 text-amber-800 p-6 rounded-2xl font-bold text-center">لا تملك صلاحية الدخول لقسم المسابقة.</div>`;
    return;
  }

  const tabs = [
    { id: 'play', label: 'المسابقات', show: canPlay || canManage },
    { id: 'leaderboard', label: 'لوحة الشرف', show: true },
    { id: 'manage', label: 'إدارة المسابقات', show: canManage },
    { id: 'grade', label: 'التصحيح والنتائج', show: canGrade }
  ].filter((t) => t.show);

  if (!tabs.some((t) => t.id === QZ_STATE.activeTab)) {
    QZ_STATE.activeTab = tabs[0].id;
  }

  container.innerHTML = `
    <div class="space-y-5">
      <div class="bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-[#C5D7F5]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 class="text-xl font-black text-[#0B2A5B] flex items-center gap-2">
            <i data-lucide="trophy" class="w-6 h-6 text-amber-500"></i>
            مسابقات مركز أم النور
          </h2>
          <p class="text-xs text-slate-500 mt-0.5">اختبارات روحية وثقافية بتصحيح تلقائي ويدوي، ولوحة شرف مرتبطة بمتابعة الخدام.</p>
        </div>
        ${canManage ? `
          <button id="qz-btn-new" class="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-black shadow flex items-center gap-1.5 w-fit">
            <i data-lucide="plus" class="w-4 h-4"></i>
            إنشاء مسابقة جديدة
          </button>
        ` : ''}
      </div>

      <div class="grid bg-white p-1.5 rounded-2xl shadow-xs border border-slate-200 gap-1" style="grid-template-columns: repeat(${tabs.length}, minmax(0, 1fr))">
        ${tabs.map((t) => `
          <button data-qz-tab="${t.id}" class="py-2.5 rounded-xl text-xs sm:text-sm font-black transition relative">
            ${t.label}
            ${t.id === 'grade' ? '<span id="qz-grade-tab-badge" class="hidden mr-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px]">0</span>' : ''}
          </button>
        `).join('')}
      </div>

      <div id="qz-body"></div>
    </div>
  `;

  container.querySelector('#qz-btn-new')?.addEventListener('click', () => openQuizBuilderModal(null));
  container.querySelectorAll('[data-qz-tab]').forEach((b) => {
    b.onclick = () => {
      QZ_STATE.activeTab = b.dataset.qzTab;
      renderQzTab(container);
    };
  });

  cleanupQuizListeners();

  unsubQuizzes = onSnapshot(collection(db, 'quizzes'), (snap) => {
    QZ_STATE.quizzes = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    renderQzTab(container);
  }, () => { if (!APP_STATE.user) return; showToast('تعذر تحميل المسابقات — تأكد من نشر قواعد Firestore.', 'error') });

  unsubScores = onSnapshot(collection(db, 'quizScores'), (snap) => {
    QZ_STATE.scores = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderQzTab(container);
  }, () => {});

  const uid = APP_STATE.user?.uid;
  if (uid) {
    unsubMySubs = onSnapshot(query(collection(db, 'quizSubmissions'), where('userId', '==', uid)), (snap) => {
      const m = {};
      snap.docs.forEach((d) => { const s = { id: d.id, ...d.data() }; m[s.quizId] = s; });
      QZ_STATE.mySubsByQuiz = m;
      renderQzTab(container);
    }, () => {});
  }

  if (canGrade) {
    unsubAllSubs = onSnapshot(collection(db, 'quizSubmissions'), (snap) => {
      QZ_STATE.allSubs = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.submittedAt?.seconds || 0) - (a.submittedAt?.seconds || 0));
      const pendingCnt = QZ_STATE.allSubs.filter((s) => !s.fullyGraded).length;
      const badge = container.querySelector('#qz-grade-tab-badge');
      if (badge) {
        badge.textContent = pendingCnt;
        badge.classList.toggle('hidden', pendingCnt === 0);
      }
      renderQzTab(container);
    }, () => {});
  }

  renderQzTab(container);
}

function renderQzTab(container) {
  container.querySelectorAll('[data-qz-tab]').forEach((btn) => {
    const active = btn.dataset.qzTab === QZ_STATE.activeTab;
    btn.className = `py-2.5 rounded-xl text-xs sm:text-sm font-black transition relative ${active ? 'bg-[#0B2A5B] text-white shadow' : 'text-slate-600 hover:text-[#0B2A5B]'}`;
  });

  const body = container.querySelector('#qz-body');
  if (!body) return;

  if (QZ_STATE.activeTab === 'play') renderPlayTab(body);
  else if (QZ_STATE.activeTab === 'leaderboard') renderLeaderboardTab(body);
  else if (QZ_STATE.activeTab === 'manage') renderManageTab(body);
  else renderGradeTab(body);

  if (window.lucide) window.lucide.createIcons();
}

function renderPlayTab(body) {
  const canPlay = hasPerm('quiz', 'participate');
  const activeQuizzes = QZ_STATE.quizzes.filter((q) => q.active);

  if (!activeQuizzes.length) {
    body.innerHTML = `
      <div class="bg-white rounded-3xl p-10 text-center border border-slate-200">
        <div class="w-14 h-14 mx-auto mb-3 rounded-2xl bg-amber-50 text-amber-500 flex items-center justify-center">
          <i data-lucide="trophy" class="w-7 h-7"></i>
        </div>
        <p class="font-black text-[#0B2A5B]">لا توجد مسابقات مفتوحة حالياً</p>
        <p class="text-xs text-slate-500 mt-1">تابعنا قريباً عند فتح مسابقة جديدة من إدارة المركز.</p>
      </div>
    `;
    return;
  }

  body.innerHTML = `
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      ${activeQuizzes.map((q) => {
        const sub = QZ_STATE.mySubsByQuiz[q.id];
        const totalPts = (q.questions || []).reduce((s, x) => s + Number(x.points || 1), 0);
        return `
          <div class="bg-white rounded-3xl p-5 border border-slate-200/90 shadow-xs flex flex-col gap-3">
            <div class="flex items-start justify-between gap-2">
              <div>
                <h3 class="font-black text-[#0B2A5B] text-base">${escapeHtml(q.title)}</h3>
                ${q.description ? `<p class="text-xs text-slate-500 mt-1 leading-relaxed">${escapeHtml(q.description)}</p>` : ''}
              </div>
              <span class="shrink-0 px-2.5 py-1 rounded-xl bg-amber-100 text-amber-900 text-xs font-black">${totalPts} درجة</span>
            </div>

            <div class="flex flex-wrap gap-2 text-[11px] font-bold text-slate-600">
              <span class="px-2.5 py-1 rounded-lg bg-slate-100">${(q.questions || []).length} سؤال</span>
              <span class="px-2.5 py-1 rounded-lg bg-slate-100">${Number(q.durationMinutes || 0) > 0 ? `المدة: ${q.durationMinutes} دقيقة` : 'وقت مفتوح'}</span>
              ${sub ? `<span class="px-2.5 py-1 rounded-lg ${sub.fullyGraded ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
                ${sub.fullyGraded ? `درجتك: ${sub.totalScore} / ${sub.maxScore}` : `مبدئياً: ${sub.totalScore} / ${sub.maxScore} (بانتظار تصحيح المقالي)`}
              </span>` : ''}
            </div>

            <div class="mt-auto pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
              ${sub && q.showAnswersAfterSubmit ? `
                <button data-qz-review="${q.id}" class="px-4 py-2 rounded-xl bg-[#EBF3FF] text-[#0B2A5B] text-xs font-extrabold hover:bg-[#C5D7F5]">عرض إجاباتي</button>
              ` : ''}
              ${canPlay && (!sub || q.allowRetake) ? `
                <button data-qz-start="${q.id}" class="px-5 py-2.5 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-black shadow">
                  ${sub ? 'إعادة المحاولة' : 'بدء المسابقة الآن'}
                </button>
              ` : sub ? `<span class="text-xs font-bold text-emerald-700">✓ تم التسليم</span>` : ''}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  body.querySelectorAll('[data-qz-start]').forEach((b) => {
    b.onclick = () => openQuizRunnerModal(QZ_STATE.quizzes.find((x) => x.id === b.dataset.qzStart));
  });
  body.querySelectorAll('[data-qz-review]').forEach((b) => {
    b.onclick = () => {
      const q = QZ_STATE.quizzes.find((x) => x.id === b.dataset.qzReview);
      const s = QZ_STATE.mySubsByQuiz[b.dataset.qzReview];
      if (q && s) openSubmissionReviewModal(q, s, false);
    };
  });
}

function openQuizRunnerModal(quiz) {
  if (!quiz || !quiz.questions?.length) {
    showToast('هذه المسابقة لا تحتوي على أسئلة بعد.', 'warning');
    return;
  }

  let questions = quiz.questions.map((q, idx) => ({ ...q, _origIdx: idx }));
  if (quiz.shuffleQuestions) questions = questions.sort(() => Math.random() - 0.5);

  const durationSecs = Math.max(0, Number(quiz.durationMinutes || 0)) * 60;
  let remainingSecs = durationSecs;

  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4';
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-3xl w-full max-h-[94vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between gap-3">
        <div class="min-w-0">
          <h3 class="font-black text-base truncate">${escapeHtml(quiz.title)}</h3>
          <p class="text-[11px] text-[#C5D7F5]">${questions.length} سؤال — أجب بدقة ثم اضغط تسليم الإجابات</p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          ${durationSecs > 0 ? `<span id="qr-timer" class="px-3 py-1.5 rounded-xl bg-amber-400 text-[#0B2A5B] text-xs sm:text-sm font-black"></span>` : ''}
          <button type="button" id="qr-exit" class="p-1.5 rounded-lg hover:bg-white/15">✕</button>
        </div>
      </div>

      <form id="qr-form" class="p-5 overflow-y-auto space-y-4 flex-1">
        ${questions.map((q, i) => `
          <div class="bg-slate-50 rounded-2xl p-4 border border-slate-200 space-y-3">
            <div class="flex items-start justify-between gap-2">
              <p class="font-black text-[#0B2A5B] text-sm leading-relaxed">${i + 1}. ${escapeHtml(q.text)}</p>
              <span class="shrink-0 px-2 py-0.5 rounded-lg bg-[#EBF3FF] text-[#2563EB] text-[11px] font-black">${q.points || 1} د</span>
            </div>

            ${q.type === 'mcq' ? `
              <div class="space-y-2">
                ${(q.options || []).map((opt, oi) => `
                  <label class="flex items-center gap-2.5 p-2.5 rounded-xl bg-white border border-slate-200 hover:border-[#2563EB] cursor-pointer text-xs sm:text-sm font-bold text-slate-700">
                    <input type="radio" name="q_${q.id}" value="${oi}" class="w-4 h-4 accent-[#0B2A5B]" />
                    <span>${escapeHtml(opt)}</span>
                  </label>
                `).join('')}
              </div>
            ` : q.type === 'tf' ? `
              <div class="grid grid-cols-2 gap-2.5">
                <label class="flex items-center justify-center gap-2 p-3 rounded-xl bg-white border border-slate-200 hover:border-emerald-500 cursor-pointer text-sm font-black text-emerald-700">
                  <input type="radio" name="q_${q.id}" value="true" class="w-4 h-4 accent-emerald-600" />
                  صح ✓
                </label>
                <label class="flex items-center justify-center gap-2 p-3 rounded-xl bg-white border border-slate-200 hover:border-red-500 cursor-pointer text-sm font-black text-red-700">
                  <input type="radio" name="q_${q.id}" value="false" class="w-4 h-4 accent-red-600" />
                  خطأ ✕
                </label>
              </div>
            ` : q.type === 'fill' ? `
              <input type="text" name="q_${q.id}" placeholder="اكتب الإجابة المختصرة هنا..."
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-bold outline-none focus:border-[#2563EB]" />
            ` : `
              <textarea name="q_${q.id}" rows="3" placeholder="اكتب إجابتك بالتفصيل هنا (سيتم تصحيحها بواسطة المسؤول)..."
                class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-sm outline-none focus:border-[#2563EB]"></textarea>
            `}
          </div>
        `).join('')}
      </form>

      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" id="qr-cancel" class="px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
        <button type="submit" form="qr-form" id="qr-submit" class="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-black shadow">
          تسليم الإجابات
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  const stopTimer = () => { if (activeTimerInterval) { clearInterval(activeTimerInterval); activeTimerInterval = null; } };
  const closeModal = () => { stopTimer(); modal.remove(); };

  modal.querySelector('#qr-exit').onclick = () => { if (confirm('هل تريد الخروج قبل تسليم إجاباتك؟')) closeModal(); };
  modal.querySelector('#qr-cancel').onclick = () => { if (confirm('هل تريد إلغاء الحل؟')) closeModal(); };

  let submitted = false;
  async function submitAnswers(autoTriggered = false) {
    if (submitted) return;
    if (!requireOnline()) return;
    submitted = true;
    stopTimer();

    const submitBtn = modal.querySelector('#qr-submit');
    submitBtn.disabled = true;
    submitBtn.textContent = 'جاري التصحيح والحفظ...';

    const form = modal.querySelector('#qr-form');
    const answers = [];
    let totalScore = 0;
    let maxScore = 0;
    let needsManual = false;

    for (const q of quiz.questions) {
      const pts = Number(q.points || 1);
      maxScore += pts;
      let userAns = '';

      if (q.type === 'mcq' || q.type === 'tf') {
        const checked = form.querySelector(`input[name="q_${q.id}"]:checked`);
        userAns = checked ? checked.value : '';
      } else {
        const inp = form.querySelector(`[name="q_${q.id}"]`);
        userAns = inp ? inp.value.trim() : '';
      }

      let awarded = 0;
      let graded = true;

      if (q.type === 'mcq') {
        if (userAns !== '' && Number(userAns) === Number(q.correctIndex)) awarded = pts;
      } else if (q.type === 'tf') {
        if (userAns === String(q.correctBool)) awarded = pts;
      } else if (q.type === 'fill') {
        const accepted = String(q.modelAnswer || '').split(/[،,؛;|]/).map((s) => normalizeArabic(s)).filter(Boolean);
        if (accepted.length > 0) {
          if (accepted.includes(normalizeArabic(userAns))) {
            awarded = pts;
          } else if (userAns) {
            graded = false;
            needsManual = true;
          }
        } else {
          graded = false;
          needsManual = true;
        }
      } else {
        graded = false;
        needsManual = true;
      }

      totalScore += awarded;
      answers.push({
        questionId: q.id,
        type: q.type,
        userAnswer: userAns,
        pointsAwarded: awarded,
        maxPoints: pts,
        graded,
        graderComment: ''
      });
    }

    const uid = APP_STATE.user.uid;
    const subId = `${quiz.id}_${uid}`;
    const userName = APP_STATE.profile?.name || 'خادم';

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'quizSubmissions', subId), {
        quizId: quiz.id,
        quizTitle: quiz.title,
        userId: uid,
        userName,
        answers,
        totalScore,
        maxScore,
        fullyGraded: !needsManual,
        submittedAt: serverTimestamp()
      });
      batch.set(doc(db, 'quizScores', subId), {
        quizId: quiz.id,
        quizTitle: quiz.title,
        userId: uid,
        userName,
        totalScore,
        maxScore,
        fullyGraded: !needsManual,
        showOnLeaderboard: quiz.showLeaderboard !== false,
        submittedAt: serverTimestamp()
      });
      await batch.commit();
      closeModal();
      showToast(
        needsManual
          ? `${autoTriggered ? 'انتهى الوقت وتم التسليم! ' : ''}درجتك التلقائية ${totalScore} من ${maxScore}، والأسئلة المقالية بانتظار التصحيح.`
          : `${autoTriggered ? 'انتهى الوقت! ' : ''}تم التسليم بنجاح — درجتك النهائية: ${totalScore} من ${maxScore}!`,
        'success'
      );
    } catch {
      submitted = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'تسليم الإجابات';
      showToast('فشل تسليم الإجابات — تأكد من الاتصال بالإنترنت.', 'error');
    }
  }

  modal.querySelector('#qr-form').onsubmit = (e) => { e.preventDefault(); submitAnswers(false); };

  if (durationSecs > 0) {
    const timerEl = modal.querySelector('#qr-timer');
    const paintTimer = () => {
      const m = Math.floor(remainingSecs / 60);
      const s = remainingSecs % 60;
      timerEl.textContent = `⏱ ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      if (remainingSecs <= 60) timerEl.className = 'px-3 py-1.5 rounded-xl bg-red-600 text-white text-xs sm:text-sm font-black animate-pulse';
    };
    paintTimer();
    activeTimerInterval = setInterval(() => {
      remainingSecs--;
      if (remainingSecs <= 0) submitAnswers(true);
      else paintTimer();
    }, 1000);
  }
}

function renderLeaderboardTab(body) {
  const visibleQuizzes = QZ_STATE.quizzes.filter((q) => q.showLeaderboard !== false);
  const relevantScores = QZ_STATE.scores.filter((s) => {
    if (s.showOnLeaderboard === false) return false;
    if (QZ_STATE.lbQuizId !== 'all' && s.quizId !== QZ_STATE.lbQuizId) return false;
    return true;
  });

  const agg = new Map();
  for (const s of relevantScores) {
    const cur = agg.get(s.userId) || { userId: s.userId, userName: s.userName || 'خادم', score: 0, max: 0, count: 0 };
    cur.score += Number(s.totalScore || 0);
    cur.max += Number(s.maxScore || 0);
    cur.count += 1;
    agg.set(s.userId, cur);
  }
  const ranked = Array.from(agg.values()).sort((a, b) => b.score - a.score);

  body.innerHTML = `
    <div class="space-y-4">
      <div class="bg-white rounded-3xl p-4 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <h3 class="font-black text-[#0B2A5B] text-sm">ترتيب المتفوقين في المسابقات</h3>
        <select id="qz-lb-filter" class="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-[#0B2A5B]">
          <option value="all">الترتيب العام (كل المسابقات)</option>
          ${visibleQuizzes.map((q) => `<option value="${q.id}" ${QZ_STATE.lbQuizId === q.id ? 'selected' : ''}>${escapeHtml(q.title)}</option>`).join('')}
        </select>
      </div>

      ${ranked.length ? `
        <div class="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-xs divide-y divide-slate-100">
          ${ranked.map((r, idx) => {
            const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
            const highlight = idx < 3 ? 'bg-amber-50/40' : '';
            return `
              <div class="px-4 py-3.5 flex items-center justify-between gap-3 ${highlight}">
                <div class="flex items-center gap-3">
                  <span class="w-9 h-9 rounded-xl bg-[#EBF3FF] text-[#0B2A5B] font-black text-sm flex items-center justify-center shrink-0">${medal}</span>
                  <div>
                    <p class="font-black text-[#0B2A5B] text-sm">${escapeHtml(r.userName)}</p>
                    <p class="text-[11px] text-slate-500">شارك في ${r.count} مسابقة</p>
                  </div>
                </div>
                <div class="text-left">
                  <span class="px-3 py-1 rounded-xl bg-[#0B2A5B] text-white text-xs font-black">${r.score} / ${r.max}</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      ` : `<div class="bg-white rounded-3xl p-10 text-center border border-slate-200 text-xs text-slate-400 font-bold">لا توجد نتائج مسجلة بعد.</div>`}
    </div>
  `;

  body.querySelector('#qz-lb-filter').onchange = (e) => { QZ_STATE.lbQuizId = e.target.value; renderLeaderboardTab(body); };
}

function renderManageTab(body) {
  if (!QZ_STATE.quizzes.length) {
    body.innerHTML = `
      <div class="bg-white rounded-3xl p-10 text-center border border-slate-200">
        <p class="font-black text-[#0B2A5B]">لم يتم إنشاء أي مسابقة بعد</p>
        <p class="text-xs text-slate-500 mt-1">اضغط على زر "إنشاء مسابقة جديدة" بالأعلى لإضافة أول مسابقة.</p>
      </div>
    `;
    return;
  }

  body.innerHTML = `
    <div class="space-y-3">
      ${QZ_STATE.quizzes.map((q) => {
        const subsCount = QZ_STATE.allSubs.filter((s) => s.quizId === q.id).length;
        return `
          <div class="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h4 class="font-black text-[#0B2A5B] text-sm sm:text-base">${escapeHtml(q.title)}</h4>
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${q.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}">
                  ${q.active ? 'مفتوحة للخدام' : 'مغلقة / مسودة'}
                </span>
              </div>
              <p class="text-xs text-slate-500 mt-1">
                ${(q.questions || []).length} سؤال • ${Number(q.durationMinutes || 0) > 0 ? `${q.durationMinutes} دقيقة` : 'وقت مفتوح'} • ${subsCount} مشاركة
              </p>
            </div>
            <div class="flex flex-wrap gap-2">
              <button data-qm-toggle="${q.id}" class="px-3 py-1.5 rounded-xl ${q.active ? 'bg-amber-100 text-amber-900' : 'bg-emerald-600 text-white'} text-xs font-extrabold">
                ${q.active ? 'إغلاق المسابقة' : 'فتح ونشر'}
              </button>
              <button data-qm-edit="${q.id}" class="px-3 py-1.5 rounded-xl bg-[#EBF3FF] text-[#0B2A5B] text-xs font-extrabold">تعديل الأسئلة</button>
              <button data-qm-del="${q.id}" class="px-3 py-1.5 rounded-xl bg-red-50 text-red-600 text-xs font-bold">حذف</button>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  body.querySelectorAll('[data-qm-toggle]').forEach((b) => {
    b.onclick = async () => {
      if (!requireOnline()) return;
      const q = QZ_STATE.quizzes.find((x) => x.id === b.dataset.qmToggle);
      if (!q) return;
      await updateDoc(doc(db, 'quizzes', q.id), { active: !q.active, updatedAt: serverTimestamp() });
      showToast(q.active ? 'تم إغلاق المسابقة.' : 'تم نشر وفتح المسابقة للخدام!', 'success');
    };
  });
  body.querySelectorAll('[data-qm-edit]').forEach((b) => {
    b.onclick = () => openQuizBuilderModal(QZ_STATE.quizzes.find((x) => x.id === b.dataset.qmEdit));
  });
  body.querySelectorAll('[data-qm-del]').forEach((b) => {
    b.onclick = async () => {
      if (!requireOnline()) return;
      const q = QZ_STATE.quizzes.find((x) => x.id === b.dataset.qmDel);
      if (!q || !confirm(`هل أنت متأكد من حذف مسابقة "${q.title}"؟`)) return;
      await deleteDoc(doc(db, 'quizzes', q.id));
      showToast('تم حذف المسابقة.', 'warning');
    };
  });
}

function openQuizBuilderModal(existingQuiz) {
  let questions = JSON.parse(JSON.stringify(existingQuiz?.questions || []));
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4';

  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-3xl w-full max-h-[94vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <h3 class="font-black text-base">${existingQuiz ? 'تعديل المسابقة' : 'إنشاء مسابقة جديدة'}</h3>
        <button type="button" class="qb-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <form id="qb-form" class="p-5 overflow-y-auto space-y-4 flex-1">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold text-slate-700 mb-1">اسم المسابقة *</label>
            <input id="qb-title" type="text" required value="${escapeHtml(existingQuiz?.title || '')}" placeholder="مثال: مسابقة سفر أعمال الرسل"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">المدة بالدقائق (0 = مفتوح)</label>
            <input id="qb-dur" type="number" min="0" value="${existingQuiz?.durationMinutes ?? 0}"
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-black" />
          </div>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">وصف أو تعليمات المسابقة (اختياري)</label>
          <input id="qb-desc" type="text" value="${escapeHtml(existingQuiz?.description || '')}" placeholder="مثال: الإصحاحات من 1 إلى 5"
            class="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm" />
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 bg-slate-50 p-3.5 rounded-2xl border border-slate-200 text-xs font-bold text-slate-700">
          <label class="flex items-center gap-2 cursor-pointer"><input id="qb-active" type="checkbox" ${existingQuiz?.active !== false ? 'checked' : ''} class="w-4 h-4" /> نشر وفتح فوراً</label>
          <label class="flex items-center gap-2 cursor-pointer"><input id="qb-show-ans" type="checkbox" ${existingQuiz?.showAnswersAfterSubmit !== false ? 'checked' : ''} class="w-4 h-4" /> إظهار الإجابات بعد الحل</label>
          <label class="flex items-center gap-2 cursor-pointer"><input id="qb-lb" type="checkbox" ${existingQuiz?.showLeaderboard !== false ? 'checked' : ''} class="w-4 h-4" /> إظهار في لوحة الشرف</label>
          <label class="flex items-center gap-2 cursor-pointer"><input id="qb-retake" type="checkbox" ${existingQuiz?.allowRetake ? 'checked' : ''} class="w-4 h-4" /> السماح بإعادة الحل</label>
          <label class="flex items-center gap-2 cursor-pointer"><input id="qb-shuffle" type="checkbox" ${existingQuiz?.shuffleQuestions ? 'checked' : ''} class="w-4 h-4" /> ترتيب عشوائي للأسئلة</label>
        </div>

        <div class="space-y-3 pt-2 border-t border-slate-200">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="font-black text-[#0B2A5B] text-sm">الأسئلة (<span id="qb-q-count">0</span>)</h4>
            <div class="flex flex-wrap gap-1.5">
              <button type="button" data-add-q="mcq" class="px-3 py-1.5 rounded-xl bg-[#EBF3FF] text-[#0B2A5B] text-xs font-extrabold">+ اختياري</button>
              <button type="button" data-add-q="tf" class="px-3 py-1.5 rounded-xl bg-emerald-100 text-emerald-900 text-xs font-extrabold">+ صح/خطأ</button>
              <button type="button" data-add-q="fill" class="px-3 py-1.5 rounded-xl bg-amber-100 text-amber-900 text-xs font-extrabold">+ أكمل</button>
              <button type="button" data-add-q="essay" class="px-3 py-1.5 rounded-xl bg-violet-100 text-violet-900 text-xs font-extrabold">+ مقالي</button>
            </div>
          </div>
          <div id="qb-questions-list" class="space-y-3"></div>
        </div>
      </form>

      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" class="qb-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إلغاء</button>
        <button type="submit" form="qb-form" class="px-6 py-2.5 rounded-xl bg-[#0B2A5B] text-white text-xs sm:text-sm font-black shadow">حفظ المسابقة</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.qb-close').forEach((x) => (x.onclick = () => modal.remove()));

  function renderQuestionsEditor() {
    modal.querySelector('#qb-q-count').textContent = questions.length;
    const list = modal.querySelector('#qb-questions-list');
    if (!questions.length) {
      list.innerHTML = `<p class="text-center text-xs text-slate-400 py-6 border-2 border-dashed border-slate-200 rounded-2xl">اضغط على أحد أزرار إضافة الأسئلة بالأعلى لبدء بناء المسابقة.</p>`;
      return;
    }

    list.innerHTML = questions.map((q, idx) => `
      <div class="bg-slate-50 rounded-2xl p-4 border border-slate-200 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-black text-[#2563EB]">سؤال ${idx + 1} — ${Q_TYPES[q.type]}</span>
          <div class="flex items-center gap-2">
            <label class="text-[11px] font-bold text-slate-600 flex items-center gap-1">
              الدرجة:
              <input type="number" min="1" value="${q.points || 1}" data-q-pts="${idx}" class="w-14 px-2 py-1 rounded-lg border border-slate-300 bg-white text-center font-black" />
            </label>
            <button type="button" data-q-del="${idx}" class="text-xs font-bold text-red-600 hover:underline">حذف</button>
          </div>
        </div>

        <input type="text" data-q-text="${idx}" value="${escapeHtml(q.text || '')}" required placeholder="اكتب نص السؤال هنا..."
          class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm font-bold" />

        ${q.type === 'mcq' ? `
          <div class="space-y-1.5">
            <p class="text-[11px] text-slate-500 font-bold">حدد الدائرة جنب الإجابة الصحيحة:</p>
            ${(q.options || ['', '', '', '']).map((opt, oi) => `
              <div class="flex items-center gap-2">
                <input type="radio" name="qcorr_${idx}" value="${oi}" data-q-corr="${idx}" ${Number(q.correctIndex) === oi ? 'checked' : ''} class="w-4 h-4 accent-emerald-600" />
                <input type="text" data-q-opt="${idx}_${oi}" value="${escapeHtml(opt)}" placeholder="الاختيار ${oi + 1}"
                  class="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold" />
              </div>
            `).join('')}
          </div>
        ` : q.type === 'tf' ? `
          <div class="flex gap-4 text-xs font-bold">
            <label class="flex items-center gap-1.5 cursor-pointer"><input type="radio" name="qtf_${idx}" value="true" data-q-tf="${idx}" ${q.correctBool !== false ? 'checked' : ''} /> الإجابة الصحيحة: صح</label>
            <label class="flex items-center gap-1.5 cursor-pointer"><input type="radio" name="qtf_${idx}" value="false" data-q-tf="${idx}" ${q.correctBool === false ? 'checked' : ''} /> الإجابة الصحيحة: خطأ</label>
          </div>
        ` : q.type === 'fill' ? `
          <div>
            <label class="block text-[11px] font-bold text-slate-600 mb-1">الإجابات المقبولة للتصحيح التلقائي (افصل بينها بفاصلة — أو اتركها فارغة للتصحيح اليدوي)</label>
            <input type="text" data-q-model="${idx}" value="${escapeHtml(q.modelAnswer || '')}" placeholder="مثال: بطرس، سمعان بطرس"
              class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold" />
          </div>
        ` : `
          <p class="text-[11px] text-violet-700 font-bold">سيتم عرض إجابة الخادم في تبويب "التصحيح والنتائج" لتقييمها يدوياً.</p>
        `}
      </div>
    `).join('');

    list.querySelectorAll('[data-q-pts]').forEach((el) => { el.oninput = () => { questions[Number(el.dataset.qPts)].points = Math.max(1, Number(el.value || 1)); }; });
    list.querySelectorAll('[data-q-text]').forEach((el) => { el.oninput = () => { questions[Number(el.dataset.qText)].text = el.value; }; });
    list.querySelectorAll('[data-q-del]').forEach((el) => { el.onclick = () => { questions.splice(Number(el.dataset.qDel), 1); renderQuestionsEditor(); }; });
    list.querySelectorAll('[data-q-corr]').forEach((el) => { el.onchange = () => { questions[Number(el.dataset.qCorr)].correctIndex = Number(el.value); }; });
    list.querySelectorAll('[data-q-opt]').forEach((el) => {
      el.oninput = () => {
        const [qi, oi] = el.dataset.qOpt.split('_').map(Number);
        questions[qi].options[oi] = el.value;
      };
    });
    list.querySelectorAll('[data-q-tf]').forEach((el) => { el.onchange = () => { questions[Number(el.dataset.qTf)].correctBool = (el.value === 'true'); }; });
    list.querySelectorAll('[data-q-model]').forEach((el) => { el.oninput = () => { questions[Number(el.dataset.qModel)].modelAnswer = el.value; }; });
  }

  modal.querySelectorAll('[data-add-q]').forEach((btn) => {
    btn.onclick = () => {
      const type = btn.dataset.addQ;
      const baseQ = { id: 'q_' + Date.now().toString(36) + Math.floor(Math.random() * 999), type, text: '', points: 1 };
      if (type === 'mcq') { baseQ.options = ['', '', '', '']; baseQ.correctIndex = 0; }
      else if (type === 'tf') { baseQ.correctBool = true; }
      else if (type === 'fill') { baseQ.modelAnswer = ''; }
      questions.push(baseQ);
      renderQuestionsEditor();
    };
  });

  renderQuestionsEditor();

  modal.querySelector('#qb-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!requireOnline()) return;
    if (!questions.length) { showToast('أضف سؤالاً واحداً على الأقل قبل الحفظ.', 'error'); return; }

    const cleaned = questions.map((q) => (q.type === 'mcq' ? { ...q, options: (q.options || []).map((o) => o.trim()) } : q));
    const payload = {
      title: modal.querySelector('#qb-title').value.trim(),
      description: modal.querySelector('#qb-desc').value.trim(),
      durationMinutes: Math.max(0, Number(modal.querySelector('#qb-dur').value || 0)),
      active: modal.querySelector('#qb-active').checked,
      showAnswersAfterSubmit: modal.querySelector('#qb-show-ans').checked,
      showLeaderboard: modal.querySelector('#qb-lb').checked,
      allowRetake: modal.querySelector('#qb-retake').checked,
      shuffleQuestions: modal.querySelector('#qb-shuffle').checked,
      questions: cleaned,
      updatedAt: serverTimestamp()
    };

    try {
      if (existingQuiz) {
        await updateDoc(doc(db, 'quizzes', existingQuiz.id), payload);
        showToast('تم تحديث المسابقة بنجاح.', 'success');
      } else {
        await addDoc(collection(db, 'quizzes'), { ...payload, createdBy: APP_STATE.profile?.name || '', createdAt: serverTimestamp() });
        showToast('تم إنشاء المسابقة بنجاح!', 'success');
      }
      modal.remove();
    } catch {
      showToast('فشل حفظ المسابقة.', 'error');
    }
  };
}

function renderGradeTab(body) {
  const filtered = QZ_STATE.allSubs.filter((s) => {
    if (QZ_STATE.gradeQuizId !== 'all' && s.quizId !== QZ_STATE.gradeQuizId) return false;
    if (QZ_STATE.gradeStatusFilter === 'pending' && s.fullyGraded) return false;
    if (QZ_STATE.gradeStatusFilter === 'graded' && !s.fullyGraded) return false;
    return true;
  });

  body.innerHTML = `
    <div class="space-y-4">
      <div class="bg-white rounded-3xl p-4 border border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
        <div class="flex flex-wrap gap-2">
          <select id="qz-gr-quiz" class="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-[#0B2A5B]">
            <option value="all">كل المسابقات</option>
            ${QZ_STATE.quizzes.map((q) => `<option value="${q.id}" ${QZ_STATE.gradeQuizId === q.id ? 'selected' : ''}>${escapeHtml(q.title)}</option>`).join('')}
          </select>
          <select id="qz-gr-status" class="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-[#0B2A5B]">
            <option value="pending" ${QZ_STATE.gradeStatusFilter === 'pending' ? 'selected' : ''}>بانتظار التصحيح اليدوي</option>
            <option value="all" ${QZ_STATE.gradeStatusFilter === 'all' ? 'selected' : ''}>كل التسليمات</option>
            <option value="graded" ${QZ_STATE.gradeStatusFilter === 'graded' ? 'selected' : ''}>مكتملة التصحيح</option>
          </select>
        </div>

        <div class="flex gap-2">
          <button id="qz-exp-xl" class="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">تصدير Excel</button>
          <button id="qz-exp-pdf" class="px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-extrabold">تقرير PDF</button>
        </div>
      </div>

      ${filtered.length ? `
        <div class="space-y-2.5">
          ${filtered.map((s) => `
            <div class="bg-white rounded-2xl p-4 border ${s.fullyGraded ? 'border-slate-200' : 'border-amber-300 bg-amber-50/30'} flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-black text-[#0B2A5B] text-sm">${escapeHtml(s.userName)}</span>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ${s.fullyGraded ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
                    ${s.fullyGraded ? 'مكتمل التصحيح' : 'يحتاج تصحيح مقالي/أكمل'}
                  </span>
                </div>
                <p class="text-xs text-slate-500 mt-0.5">${escapeHtml(s.quizTitle || '')} • الدرجة: <strong>${s.totalScore} / ${s.maxScore}</strong></p>
              </div>
              <button data-qz-grade-sub="${s.id}" class="px-4 py-2 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-xs font-extrabold shrink-0">
                ${s.fullyGraded ? 'مراجعة / تعديل الدرجة' : 'تصحيح الآن'}
              </button>
            </div>
          `).join('')}
        </div>
      ` : `<div class="bg-white rounded-3xl p-10 text-center border border-slate-200 text-xs text-slate-400 font-bold">لا توجد تسليمات مطابقة للفلتر الحالي.</div>`}
    </div>
  `;

  body.querySelector('#qz-gr-quiz').onchange = (e) => { QZ_STATE.gradeQuizId = e.target.value; renderGradeTab(body); };
  body.querySelector('#qz-gr-status').onchange = (e) => { QZ_STATE.gradeStatusFilter = e.target.value; renderGradeTab(body); };
  body.querySelectorAll('[data-qz-grade-sub]').forEach((b) => {
    b.onclick = () => {
      const s = QZ_STATE.allSubs.find((x) => x.id === b.dataset.qzGradeSub);
      const q = QZ_STATE.quizzes.find((x) => x.id === s?.quizId);
      if (s && q) openSubmissionReviewModal(q, s, true);
    };
  });

  body.querySelector('#qz-exp-xl').onclick = () => {
    if (!window.XLSX) { showToast('مكتبة الإكسيل غير محملة.', 'error'); return; }
    const rows = filtered.map((s) => ({
      'الاسم': s.userName,
      'المسابقة': s.quizTitle,
      'الدرجة': s.totalScore,
      'النهاية العظمى': s.maxScore,
      'الحالة': s.fullyGraded ? 'مكتمل' : 'بانتظار التصحيح'
    }));
    const ws = window.XLSX.utils.json_to_sheet(rows);
    const wb = window.XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    window.XLSX.utils.book_append_sheet(wb, ws, 'نتائج المسابقات');
    window.XLSX.writeFile(wb, `نتائج_مسابقات_مركز_ام_النور_${getTodayISO()}.xlsx`);
    showToast('تم تصدير النتائج لإكسيل.', 'success');
  };

  body.querySelector('#qz-exp-pdf').onclick = () => {
    openArabicPrintReport({
      title: 'تقرير نتائج مسابقات مركز أم النور',
      subtitle: QZ_STATE.gradeQuizId === 'all' ? 'جميع المسابقات' : (QZ_STATE.quizzes.find((q) => q.id === QZ_STATE.gradeQuizId)?.title || ''),
      headers: ['الاسم', 'المسابقة', 'الدرجة', 'النهاية العظمى', 'الحالة'],
      rows: filtered.map((s) => [s.userName, s.quizTitle || '', String(s.totalScore), String(s.maxScore), s.fullyGraded ? 'مكتمل' : 'بانتظار التصحيح'])
    });
  };
}

function openSubmissionReviewModal(quiz, sub, canEditGrades) {
  const ansMap = Object.fromEntries((sub.answers || []).map((a) => [a.questionId, a]));
  const modal = document.createElement('div');
  modal.className = 'fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4';

  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
      <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
        <div>
          <h3 class="font-black text-base">${canEditGrades ? 'تصحيح إجابات' : 'مراجعة إجابات'}: ${escapeHtml(sub.userName)}</h3>
          <p class="text-[11px] text-[#C5D7F5]">${escapeHtml(quiz.title)} • الدرجة الحالية: ${sub.totalScore} / ${sub.maxScore}</p>
        </div>
        <button type="button" class="sr-close p-1 rounded-lg hover:bg-white/15">✕</button>
      </div>

      <form id="sr-form" class="p-5 overflow-y-auto space-y-3 flex-1">
        ${(quiz.questions || []).map((q, idx) => {
          const a = ansMap[q.id] || { userAnswer: '', pointsAwarded: 0, maxPoints: q.points || 1, graded: true, graderComment: '' };
          let displayUserAns = a.userAnswer;
          let displayCorrect = '';
          if (q.type === 'mcq') {
            displayUserAns = a.userAnswer !== '' ? (q.options?.[Number(a.userAnswer)] || '—') : 'لم يُجب';
            displayCorrect = q.options?.[Number(q.correctIndex)] || '';
          } else if (q.type === 'tf') {
            displayUserAns = a.userAnswer === 'true' ? 'صح' : a.userAnswer === 'false' ? 'خطأ' : 'لم يُجب';
            displayCorrect = q.correctBool ? 'صح' : 'خطأ';
          } else if (q.type === 'fill') {
            displayUserAns = a.userAnswer || 'لم يُجب';
            displayCorrect = q.modelAnswer || '(تصحيح يدوي)';
          } else {
            displayUserAns = a.userAnswer || 'لم يُجب';
          }

          return `
            <div class="p-4 rounded-2xl border ${a.graded ? 'border-slate-200 bg-slate-50/70' : 'border-amber-300 bg-amber-50/50'} space-y-2 text-xs">
              <div class="flex items-start justify-between gap-2">
                <p class="font-black text-[#0B2A5B]">${idx + 1}. ${escapeHtml(q.text)}</p>
                <span class="shrink-0 font-black ${a.pointsAwarded >= (q.points || 1) ? 'text-emerald-700' : 'text-amber-700'}">${a.pointsAwarded} / ${q.points || 1}</span>
              </div>
              <p class="bg-white p-2.5 rounded-xl border border-slate-200 text-slate-800"><strong>إجابة الخادم:</strong> ${escapeHtml(displayUserAns)}</p>
              ${displayCorrect ? `<p class="text-emerald-700 font-bold">الإجابة النموذجية: ${escapeHtml(displayCorrect)}</p>` : ''}
              ${canEditGrades ? `
                <div class="flex flex-wrap items-center gap-2 pt-1">
                  <label class="font-bold text-[#0B2A5B]">الدرجة المستحقة:</label>
                  <input type="number" min="0" max="${q.points || 1}" step="0.5" value="${a.pointsAwarded}" data-gr-pt="${q.id}"
                    class="w-20 px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white font-black text-center" />
                  <input type="text" value="${escapeHtml(a.graderComment || '')}" data-gr-cm="${q.id}" placeholder="تعليق المصحح (اختياري)"
                    class="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white" />
                </div>
              ` : (a.graderComment ? `<p class="text-[#2563EB] font-bold">تعليق المصحح: ${escapeHtml(a.graderComment)}</p>` : '')}
            </div>
          `;
        }).join('')}
      </form>

      <div class="px-5 py-3.5 border-t bg-slate-50 flex justify-end gap-2">
        <button type="button" class="sr-close px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-xs font-bold">إغلاق</button>
        ${canEditGrades ? `<button type="submit" form="sr-form" class="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow">اعتماد وحفظ الدرجات</button>` : ''}
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.querySelectorAll('.sr-close').forEach((x) => (x.onclick = () => modal.remove()));

  if (canEditGrades) {
    modal.querySelector('#sr-form').onsubmit = async (e) => {
      e.preventDefault();
      if (!requireOnline()) return;

      let newTotal = 0;
      const newAnswers = (quiz.questions || []).map((q) => {
        const old = ansMap[q.id] || { questionId: q.id, type: q.type, userAnswer: '', maxPoints: q.points || 1 };
        const ptInp = modal.querySelector(`[data-gr-pt="${q.id}"]`);
        const cmInp = modal.querySelector(`[data-gr-cm="${q.id}"]`);
        const awarded = Math.max(0, Math.min(Number(q.points || 1), Number(ptInp?.value || 0)));
        newTotal += awarded;
        return {
          ...old,
          pointsAwarded: awarded,
          graded: true,
          graderComment: (cmInp?.value || '').trim()
        };
      });

      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'quizSubmissions', sub.id), {
          answers: newAnswers,
          totalScore: newTotal,
          fullyGraded: true,
          gradedBy: APP_STATE.profile?.name || '',
          gradedAt: serverTimestamp()
        });
        batch.set(doc(db, 'quizScores', sub.id), {
          totalScore: newTotal,
          fullyGraded: true
        }, { merge: true });
        await batch.commit();
        showToast(`تم اعتماد الدرجة النهائية (${newTotal} / ${sub.maxScore}) وتحديث لوحة الشرف والمتابعة!`, 'success');
        modal.remove();
      } catch {
        showToast('فشل حفظ الدرجات.', 'error');
      }
    };
  }
}
