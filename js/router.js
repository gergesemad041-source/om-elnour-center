let routesMap = {};
let currentPath = 'home';
let beforeRouteChangeHook = null;

export function setBeforeRouteChange(fn) {
  beforeRouteChangeHook = fn;
}

// خريطة المسارات لبناء شريط الـ Breadcrumbs تلقائياً
const ROUTE_META = {
  home: { title: 'الرئيسية', parent: null },
  inventory: { title: 'المحتويات', parent: 'home' },
  bookings: { title: 'الحجوزات', parent: 'home' },
  maintenance: { title: 'الصيانة', parent: 'home' },
  production: { title: 'تجهيز وسائل جديدة', parent: 'home' },
  tracking: { title: 'متابعة الخدام', parent: 'home' },
  quiz: { title: 'المسابقة', parent: 'home' },
  treasury: { title: 'الصندوق', parent: 'home' },
  settings: { title: 'الإعدادات والصلاحيات', parent: 'home' },
  notes: { title: 'الملاحظات', parent: 'home' },
  'super-admin': { title: 'لوحة أدمن النظام', parent: 'home' }
};

export function registerRoutes(map) {
  routesMap = map;
}

export function initRouter() {
  // تثبيت الصفحة الرئيسية في سجل المتصفح حتى لا يخرج زرار الرجوع من التطبيق
  if (!window.history.state || !window.history.state.route) {
    window.history.replaceState({ route: 'home', params: {} }, '', '#home');
  }

  window.addEventListener('popstate', (event) => {
    const state = event.state;
    if (state && state.route) {
      renderRoute(state.route, state.params || {}, false);
    } else {
      renderRoute('home', {}, false);
    }
  });
}

export function navigate(route, params = {}) {
  if (route === currentPath && JSON.stringify(params) === '{}') return;
  window.history.pushState({ route, params }, '', `#${route}`);
  renderRoute(route, params, true);
}

export function goBack() {
  if (currentPath === 'home') return;
  if (window.history.length > 1) {
    window.history.back();
  } else {
    navigate('home');
  }
}

export function renderRoute(route, params = {}) {
  if (typeof beforeRouteChangeHook === 'function') beforeRouteChangeHook(route);
  currentPath = route;
  const handler = routesMap[route] || routesMap['home'];

  // إظهار/إخفاء زرار الرجوع وشريط المسار
  const backBtn = document.getElementById('btn-header-back');
  const bcBar = document.getElementById('breadcrumbs-bar');

  if (route === 'home') {
    backBtn.classList.add('hidden');
    bcBar.classList.add('hidden');
  } else {
    backBtn.classList.remove('hidden');
    bcBar.classList.remove('hidden');
    renderBreadcrumbs(route, params.customTrail || []);
  }

  const container = document.getElementById('main-content');
  container.innerHTML = '';
  handler(container, params);
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (window.lucide) window.lucide.createIcons();
}

export function renderBreadcrumbs(route, customTrail = []) {
  const list = document.getElementById('breadcrumbs-list');
  const chain = [];
  let cursor = route;
  while (cursor && ROUTE_META[cursor]) {
    chain.unshift({ route: cursor, title: ROUTE_META[cursor].title });
    cursor = ROUTE_META[cursor].parent;
  }
  const fullTrail = [...chain, ...customTrail];

  list.innerHTML = fullTrail
    .map((item, idx) => {
      const isLast = idx === fullTrail.length - 1;
      if (isLast) {
        return `<span class="text-white font-extrabold">${item.title}</span>`;
      }
      return `
        <button data-bc-route="${item.route}" class="hover:text-white underline-offset-4 hover:underline transition">
          ${item.title}
        </button>
        <span class="opacity-50">‹</span>
      `;
    })
    .join('');

  list.querySelectorAll('[data-bc-route]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.bcRoute));
  });
}
