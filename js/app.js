import { collection, onSnapshot, query, where } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import { APP_STATE, canSeeSection, hasPerm, isSuperAdmin } from "./state.js";
import { initRouter, registerRoutes, setBeforeRouteChange, navigate, goBack, renderRoute } from "./router.js";
import { initAuthListener, initSystemConfigListener, loginUser, registerUser, logoutUser } from "./auth.js";
import { renderSuperAdminView, cleanupAdminListeners } from "./admin.js";
import { renderSettingsView, cleanupSettingsListeners } from "./settings.js";
import { renderInventoryView, cleanupInventoryListeners } from "./inventory.js";
import { renderBookingsView, cleanupBookingsListeners } from "./bookings.js";
import { renderTrackingView, cleanupTrackingListeners } from "./tracking.js";
import { renderQuizView, cleanupQuizListeners } from "./quiz.js";
import { renderMaintenanceView, cleanupMaintenanceListeners } from "./maintenance.js";
import { renderProductionView, cleanupProductionListeners } from "./production.js";
import { renderNotesView, cleanupNotesListeners } from "./notes.js";

let deferredPrompt = null;
let unsubPendingBadge = null;
let unsubPendingBookingsBadge = null;
let unsubPendingGradingBadge = null;
let unsubMaintBadge = null;
let unsubProdBadge = null;
let unsubNotesBadge = null;

function cleanupAllViewListeners() {
  cleanupAdminListeners();
  cleanupSettingsListeners();
  cleanupInventoryListeners();
  cleanupBookingsListeners();
  cleanupMaintenanceListeners();
  cleanupProductionListeners();
  cleanupTrackingListeners();
  cleanupQuizListeners();
  cleanupNotesListeners();
}

function cleanupAllSessionListeners() {
  cleanupAllViewListeners();
  if (unsubPendingBadge) { unsubPendingBadge(); unsubPendingBadge = null; }
  if (unsubPendingBookingsBadge) { unsubPendingBookingsBadge(); unsubPendingBookingsBadge = null; }
  if (unsubPendingGradingBadge) { unsubPendingGradingBadge(); unsubPendingGradingBadge = null; }
  if (unsubMaintBadge) { unsubMaintBadge(); unsubMaintBadge = null; }
  if (unsubProdBadge) { unsubProdBadge(); unsubProdBadge = null; }
  if (unsubNotesBadge) { unsubNotesBadge(); unsubNotesBadge = null; }
  window.__lastRenderedSig = null;
}

// ===================== 1. تسجيل الـ Service Worker للتحديث اللحظي =====================
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const newWorker = reg.installing;
      newWorker?.addEventListener('statechange', () => {
        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
          document.getElementById('update-toast').classList.remove('hidden');
        }
      });
    });
  }).catch(() => {});
}

document.getElementById('btn-reload-app').addEventListener('click', () => window.location.reload());

// ===================== 2. دعم تثبيت التطبيق (PWA Install) =====================
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  const btn = document.getElementById('btn-install-pwa');
  btn.classList.remove('hidden');
  btn.classList.add('flex');
});

document.getElementById('btn-install-pwa').addEventListener('click', async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  document.getElementById('btn-install-pwa').classList.add('hidden');
});

// ===================== 3. مراقبة حالة الإنترنت =====================
function updateOnlineStatus() {
  APP_STATE.isOnline = navigator.onLine;
  document.getElementById('offline-banner').classList.toggle('hidden', navigator.onLine);
}
window.addEventListener('online', updateOnlineStatus);
window.addEventListener('offline', updateOnlineStatus);
updateOnlineStatus();

// ===================== 4. أحداث الدخول والتسجيل =====================
const tabLogin = document.getElementById('tab-login');
const tabRegister = document.getElementById('tab-register');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');

tabLogin.addEventListener('click', () => {
  loginForm.classList.remove('hidden');
  registerForm.classList.add('hidden');
  tabLogin.className = 'py-2.5 text-sm font-bold rounded-xl bg-[#0B2A5B] text-white shadow transition';
  tabRegister.className = 'py-2.5 text-sm font-bold rounded-xl text-slate-600 hover:text-[#0B2A5B] transition';
});

tabRegister.addEventListener('click', () => {
  registerForm.classList.remove('hidden');
  loginForm.classList.add('hidden');
  tabRegister.className = 'py-2.5 text-sm font-bold rounded-xl bg-[#0B2A5B] text-white shadow transition';
  tabLogin.className = 'py-2.5 text-sm font-bold rounded-xl text-slate-600 hover:text-[#0B2A5B] transition';
});

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn-login-submit');
  btn.disabled = true;
  btn.textContent = 'جاري الدخول...';
  try {
    await loginUser(
      document.getElementById('login-identifier').value,
      document.getElementById('login-password').value
    );
  } finally {
    btn.disabled = false;
    btn.textContent = 'دخول للتطبيق';
  }
});

registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn-reg-submit');
  btn.disabled = true;
  btn.textContent = 'جاري إرسال الطلب...';
  try {
    await registerUser({
      name: document.getElementById('reg-name').value,
      phone: document.getElementById('reg-phone').value,
      password: document.getElementById('reg-password').value
    });
  } finally {
    btn.disabled = false;
    btn.textContent = 'إرسال طلب إنشاء الحساب';
  }
});

const handleLogout = () => logoutUser(cleanupAllSessionListeners);
document.getElementById('btn-logout').addEventListener('click', handleLogout);
document.getElementById('btn-status-logout').addEventListener('click', handleLogout);
document.getElementById('btn-status-refresh').addEventListener('click', () => window.location.reload());
document.getElementById('btn-header-back').addEventListener('click', goBack);
document.getElementById('header-logo-home').addEventListener('click', () => navigate('home'));

// ===================== 5. الشبكة الرئيسية المربعية =====================
function renderHomeGrid(container) {
  const tiles = [
    {
      route: 'inventory',
      show: canSeeSection('inventory'),
      title: 'المحتويات',
      desc: 'الأقسام، العرايس، الملابس والأدوات',
      icon: 'boxes',
      accent: '#2563EB',
      bg: '#EBF3FF'
    },
    {
      route: 'bookings',
      show: canSeeSection('bookings'),
      title: 'الحجوزات',
      desc: 'طلبات الكنيسة والخارج والجدول الأسبوعي',
      icon: 'calendar-check-2',
      accent: '#0D9488',
      bg: '#CCFBF1',
      badge: APP_STATE.pendingBookingsCount
    },
    {
      route: 'maintenance',
      show: canSeeSection('maintenance'),
      title: 'الصيانة',
      desc: 'قطع تحت الصيانة والإصلاح والتوالف',
      icon: 'wrench',
      accent: '#EA580C',
      bg: '#FFEDD5',
      badge: APP_STATE.maintenancePiecesCount
    },
    {
      route: 'production',
      show: canSeeSection('production'),
      title: 'تجهيز وسائل جديدة',
      desc: 'طلبات التنفيذ ومراحل التجهيز والتسليم',
      icon: 'hammer',
      accent: '#4F46E5',
      bg: '#E0E7FF',
      badge: APP_STATE.activeProductionCount
    },
    {
      route: 'tracking',
      show: canSeeSection('tracking'),
      title: 'متابعة الخدام',
      desc: 'الحضور، القداس، التناول والتقارير',
      icon: 'clipboard-check',
      accent: '#7C3AED',
      bg: '#EDE9FE'
    },
    {
      route: 'quiz',
      show: canSeeSection('quiz'),
      title: 'المسابقة',
      desc: 'الأسئلة والتصحيح التلقائي واليدوي',
      icon: 'trophy',
      accent: '#D97706',
      bg: '#FEF3C7',
      badge: APP_STATE.pendingGradingCount
    },
    {
      route: 'treasury',
      show: canSeeSection('treasury'),
      title: 'الصندوق',
      desc: 'الماليات والحسابات (قريباً)',
      icon: 'wallet',
      accent: '#059669',
      bg: '#D1FAE5',
      pill: 'قريباً'
    },
    {
      route: 'settings',
      show: hasPerm('users', 'approve') || hasPerm('users', 'managePermissions'),
      title: 'الإعدادات والصلاحيات',
      desc: 'قبول الخدام وتوزيع الصلاحيات',
      icon: 'settings',
      accent: '#0B2A5B',
      bg: '#C5D7F5',
      badge: APP_STATE.pendingUsersCount
    },
    {
      route: 'notes',
      show: isSuperAdmin(),
      title: 'الملاحظات',
      desc: 'ملاحظات وأخطاء لينكات الحجز وفحص الذكاء الاصطناعي',
      icon: 'bell-ring',
      accent: '#E11D48',
      bg: '#FFE4E6',
      badge: APP_STATE.openNotesCount
    },
    {
      route: 'super-admin',
      show: isSuperAdmin(),
      title: 'لوحة أدمن النظام',
      desc: 'إعدادات عليا مخفية خاصة بك فقط',
      icon: 'shield-check',
      accent: '#BE123C',
      bg: '#FFE4E6'
    }
  ].filter((t) => t.show);

  container.innerHTML = `
    <div class="mb-6 bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-[#C5D7F5]/60 flex items-center justify-between gap-4">
      <div>
        <h2 class="text-lg sm:text-xl font-black text-[#0B2A5B]">أهلاً بك، ${APP_STATE.profile?.name || ''}</h2>
        <p class="text-xs text-slate-500 mt-0.5">اختر القسم الذي تريد العمل عليه</p>
      </div>
      <span class="px-3 py-1 rounded-full text-xs font-extrabold bg-[#EBF3FF] text-[#0B2A5B] shrink-0">
        ${isSuperAdmin() ? 'أدمن النظام' : APP_STATE.profile?.role === 'manager' ? 'مسؤول مركز' : 'خادم بالمركز'}
      </span>
    </div>

    ${tiles.length ? `
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        ${tiles.map((t) => `
          <button data-route="${t.route}" class="menu-tile" style="--tile-accent:${t.accent}; --tile-bg:${t.bg};">
            ${t.badge ? `<span class="absolute top-3 left-3 bg-red-600 text-white text-[11px] font-black px-2 py-0.5 rounded-full shadow">${t.badge}</span>` : ''}
            ${t.pill ? `<span class="absolute top-3 left-3 bg-emerald-600 text-white text-[10px] font-extrabold px-2 py-0.5 rounded-full">${t.pill}</span>` : ''}
            <div class="menu-tile-icon">
              <i data-lucide="${t.icon}" class="w-7 h-7"></i>
            </div>
            <h3 class="text-sm sm:text-base font-black text-[#0B2A5B]">${t.title}</h3>
            <p class="text-[11px] text-slate-500 mt-1 leading-snug">${t.desc}</p>
          </button>
        `).join('')}
      </div>
    ` : `
      <div class="bg-white rounded-3xl p-8 text-center border border-slate-200">
        <p class="font-bold text-slate-600">لم يتم فتح أي أقسام لحسابك بعد — تواصل مع مسؤول المركز.</p>
      </div>
    `}
  `;

  container.querySelectorAll('[data-route]').forEach((el) => {
    el.addEventListener('click', () => navigate(el.dataset.route));
  });
}

function renderComingSoon(title, desc, badgeText = 'قريباً') {
  return (container) => {
    container.innerHTML = `
      <div class="bg-white rounded-3xl p-10 text-center shadow-sm border border-[#C5D7F5] max-w-lg mx-auto mt-6">
        <div class="w-16 h-16 mx-auto mb-4 rounded-2xl bg-[#EBF3FF] text-[#0B2A5B] flex items-center justify-center">
          <i data-lucide="sparkles" class="w-8 h-8"></i>
        </div>
        <span class="inline-block px-3 py-1 rounded-full bg-[#C5D7F5]/60 text-[#0B2A5B] text-xs font-extrabold mb-3">${badgeText}</span>
        <h2 class="text-2xl font-black text-[#0B2A5B] mb-2">${title}</h2>
        <p class="text-sm text-slate-500 leading-relaxed">${desc}</p>
      </div>
    `;
  };
}

// تسجيل المسارات
registerRoutes({
  home: renderHomeGrid,
  inventory: renderInventoryView,
  bookings: renderBookingsView,
  maintenance: renderMaintenanceView,
  production: renderProductionView,
  tracking: renderTrackingView,
  quiz: renderQuizView,
  treasury: renderComingSoon('الصندوق (الماليات)', 'سيتم إضافة تفاصيل الصندوق والحسابات المالية قريباً وربطها بالحجوزات.', 'قريباً'),
  settings: renderSettingsView,
  notes: renderNotesView,
  'super-admin': renderSuperAdminView
});

// ===================== 6. تبديل الواجهات حسب حالة المستخدم =====================
function showOnly(id) {
  ['auth-view', 'status-view', 'app-shell'].forEach((s) => {
    document.getElementById(s).classList.toggle('hidden', s !== id);
  });
}

function showStatusScreen(iconName, title, desc) {
  showOnly('status-view');
  document.getElementById('status-icon').innerHTML = `<i data-lucide="${iconName}" class="w-8 h-8"></i>`;
  document.getElementById('status-title').textContent = title;
  document.getElementById('status-desc').textContent = desc;
  if (window.lucide) window.lucide.createIcons();
}

function syncUI() {
  const splash = document.getElementById('splash-screen');
  splash.classList.add('opacity-0', 'pointer-events-none');
  setTimeout(() => splash.classList.add('hidden'), 500);

  if (!APP_STATE.user) {
    cleanupAllSessionListeners();
    showOnly('auth-view');
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  const p = APP_STATE.profile;
  if (!p) {
    showStatusScreen('clock', 'جاري تجهيز الحساب', 'لم تكتمل بيانات حسابك بعد، جرّب التحديث أو تواصل مع المسؤول.');
    return;
  }

  if (APP_STATE.systemConfig.maintenanceMode && !isSuperAdmin()) {
    showStatusScreen('wrench', 'التطبيق في وضع الصيانة', 'يجري حالياً تحديث مركز أم النور، برجاء المحاولة مرة أخرى بعد قليل.');
    return;
  }

  if (p.status === 'pending') {
    showStatusScreen('hourglass', 'حسابك قيد المراجعة', 'تم استلام طلب تسجيلك بنجاح، يرجى انتظار موافقة مسؤول المركز لتفعيل الحساب.');
    return;
  }

  if (p.status !== 'active') {
    showStatusScreen('ban', 'الحساب موقوف', 'تم إيقاف هذا الحساب مؤقتاً، يرجى التواصل مع مسؤول المركز.');
    return;
  }

  // دخول ناجح للتطبيق
  showOnly('app-shell');
  document.getElementById('header-user-info').textContent = p.name;

  // عداد لحظي للطلبات المعلقة على كارت الإعدادات
  if (hasPerm('users', 'approve') && !unsubPendingBadge) {
    const pq = query(collection(db, 'users'), where('status', '==', 'pending'));
    unsubPendingBadge = onSnapshot(pq, (snap) => {
      APP_STATE.pendingUsersCount = snap.size;
      if ((window.location.hash || '#home') === '#home') renderRoute('home');
    }, () => {});
  }

  // عداد لحظي لطلبات الحجز الجديدة على كارت الحجوزات
  if (hasPerm('bookings', 'approve') && !unsubPendingBookingsBadge) {
    const bq = query(collection(db, 'bookings'), where('status', '==', 'pending'));
    unsubPendingBookingsBadge = onSnapshot(bq, (snap) => {
      APP_STATE.pendingBookingsCount = snap.size;
      if ((window.location.hash || '#home') === '#home') renderRoute('home');
    }, () => {});
  }

  // عداد لحظي للإجابات التي تحتاج تصحيحاً يدوياً على كارت المسابقة
  if ((hasPerm('quiz', 'grade') || hasPerm('quiz', 'manage')) && !unsubPendingGradingBadge) {
    const gq = query(collection(db, 'quizSubmissions'), where('fullyGraded', '==', false));
    unsubPendingGradingBadge = onSnapshot(gq, (snap) => {
      APP_STATE.pendingGradingCount = snap.size;
      if ((window.location.hash || '#home') === '#home') renderRoute('home');
    }, () => {});
  }

  // عداد لحظي للقطع تحت الصيانة على كارت الصيانة
  if (canSeeSection('maintenance') && !unsubMaintBadge) {
    unsubMaintBadge = onSnapshot(collection(db, 'inventory'), (snap) => {
      let totalMaint = 0;
      snap.docs.forEach((d) => { totalMaint += Math.max(0, Number(d.data().maintenanceQty || 0)); });
      APP_STATE.maintenancePiecesCount = totalMaint;
      if ((window.location.hash || '#home') === '#home') renderRoute('home');
    }, () => {});
  }

  // عداد لحظي لطلبات التجهيز الجارية على كارت تجهيز وسائل جديدة
  if (canSeeSection('production') && !unsubProdBadge) {
    const prq = query(collection(db, 'productionOrders'), where('finalStatus', '==', 'active'));
    unsubProdBadge = onSnapshot(prq, (snap) => {
      APP_STATE.activeProductionCount = snap.size;
      if ((window.location.hash || '#home') === '#home') renderRoute('home');
    }, () => {});
  }

  // عداد لحظي للملاحظات والأخطاء التقنية المفتوحة (لأدمن النظام فقط)
  if (isSuperAdmin() && !unsubNotesBadge) {
    const nq = query(collection(db, 'systemNotes'), where('status', '==', 'open'));
    unsubNotesBadge = onSnapshot(nq, (snap) => {
      const uniqueFps = new Set();
      snap.docs.forEach((d) => {
        const data = d.data();
        uniqueFps.add(data.fingerprint || d.id);
      });
      APP_STATE.openNotesCount = uniqueFps.size;
      if ((window.location.hash || '#home') === '#home') renderRoute('home');
    }, () => {});
  }

  const currentHash = (window.location.hash || '#home').replace('#', '') || 'home';
  const stateSig = `${p.uid}|${p.role}|${p.status}|${JSON.stringify(p.permissions)}|${JSON.stringify(APP_STATE.systemConfig.modules)}`;
  if (window.__lastRenderedSig !== stateSig || !document.getElementById('main-content').innerHTML.trim()) {
    window.__lastRenderedSig = stateSig;
    renderRoute(currentHash);
  }
}

setBeforeRouteChange(() => cleanupAllViewListeners());
initRouter();
initSystemConfigListener(() => {
  if (APP_STATE.user) syncUI();
});
initAuthListener(syncUI);
