import {
  collection,
  doc,
  setDoc,
  updateDoc,
  onSnapshot,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import {
  APP_STATE,
  PERM_GROUPS,
  ALL_PERMS_TRUE,
  DEFAULT_SERVANT_PERMS,
  isSuperAdmin,
  escapeHtml,
  requireOnline,
  showToast
} from "./state.js";

let unsubUsers = null;

export function cleanupAdminListeners() {
  if (unsubUsers) { unsubUsers(); unsubUsers = null; }
}

export function renderSuperAdminView(container) {
  if (!isSuperAdmin()) {
    container.innerHTML = `<div class="bg-red-50 text-red-700 p-6 rounded-2xl font-bold text-center">غير مصرح لك بدخول هذه الصفحة.</div>`;
    return;
  }

  const cfg = APP_STATE.systemConfig;

  container.innerHTML = `
    <div class="space-y-6">
      <div class="bg-gradient-to-l from-[#0B2A5B] to-[#1A4B9C] text-white rounded-3xl p-5 shadow-lg flex items-center justify-between gap-4">
        <div>
          <span class="inline-block text-[11px] bg-white/15 px-3 py-1 rounded-full font-bold mb-2">حساب أدمن النظام — مخفي عن الجميع</span>
          <h2 class="text-xl font-black">لوحة التحكم العليا</h2>
          <p class="text-xs text-[#C5D7F5] mt-1">التحكم في إعدادات النظام، الأقسام، وتعيين مسؤولي المركز وسقف صلاحياتهم.</p>
        </div>
        <i data-lucide="shield-alert" class="w-10 h-10 text-[#C5D7F5] shrink-0"></i>
      </div>

      <!-- 1. إعدادات النظام العليا -->
      <div class="bg-white rounded-3xl p-5 shadow-sm border border-slate-200/80 space-y-4">
        <h3 class="font-black text-[#0B2A5B] flex items-center gap-2">
          <i data-lucide="sliders-horizontal" class="w-5 h-5 text-[#2563EB]"></i>
          إعدادات التشغيل والسياسات العليا
        </h3>

        <div class="divide-y divide-slate-100">
          ${renderToggleRow('cfg-maintenance', 'وضع الصيانة المؤقت', 'يوقف التطبيق مؤقتاً لجميع المستخدمين (عدا حسابك) أثناء التحديثات.', cfg.maintenanceMode)}
          ${renderToggleRow('cfg-auto-approve', 'تأكيد الحجوزات تلقائياً', 'عند الإغلاق: أي حجز يظل (قيد المراجعة) لحين موافقة المسؤول.', cfg.autoApproveBookings)}
          ${renderToggleRow('cfg-ai', 'تفعيل الذكاء الاصطناعي (Gemini)', 'فحص البطاقات، التصنيف الذكي، ومساعد التحضير للخدام.', cfg.aiEnabled)}
        </div>

        <div class="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p class="text-sm font-bold text-slate-800">طريقة حساب سعر الحجز (لكنيستنا)</p>
            <p class="text-xs text-slate-500">الافتراضي: السعر بالمرة للحجز بالكامل، ويمكن تفعيل الضرب في عدد الأيام.</p>
          </div>
          <select id="cfg-pricing-mode" class="px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-bold text-[#0B2A5B] bg-slate-50">
            <option value="per_booking" ${cfg.pricingMode === 'per_booking' ? 'selected' : ''}>السعر بالمرة (للحجز كله)</option>
            <option value="per_day" ${cfg.pricingMode === 'per_day' ? 'selected' : ''}>السعر × عدد أيام الحجز</option>
          </select>
        </div>

        <!-- فتح وقفل الأقسام على مستوى التطبيق كله -->
        <div class="pt-4 border-t border-slate-100">
          <p class="text-sm font-bold text-slate-800 mb-3">فتح وإغلاق الأقسام على مستوى التطبيق بالكامل</p>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
            ${[
              ['inventory', 'المحتويات'],
              ['bookings', 'الحجوزات'],
              ['maintenance', 'الصيانة'],
              ['production', 'تجهيز وسائل جديدة'],
              ['tracking', 'متابعة الخدام'],
              ['quiz', 'المسابقة'],
              ['treasury', 'الصندوق (قريباً)']
            ].map(([k, lbl]) => `
              <label class="flex items-center justify-between gap-2 bg-slate-50 px-3.5 py-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <span class="text-xs font-bold text-slate-700">${lbl}</span>
                <span class="toggle-switch">
                  <input type="checkbox" data-module-toggle="${k}" ${cfg.modules?.[k] !== false ? 'checked' : ''} />
                  <span class="toggle-slider"></span>
                </span>
              </label>
            `).join('')}
          </div>
        </div>

        <div class="pt-3 flex justify-end">
          <button id="btn-save-sys-config" class="px-6 py-2.5 rounded-xl bg-[#0B2A5B] hover:bg-[#133B7C] text-white text-sm font-extrabold shadow transition">
            حفظ الإعدادات العليا
          </button>
        </div>
      </div>

      <!-- 2. تعيين مسؤولي المركز وتحديد صلاحياتهم -->
      <div class="bg-white rounded-3xl p-5 shadow-sm border border-slate-200/80 space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="font-black text-[#0B2A5B] flex items-center gap-2">
              <i data-lucide="user-cog" class="w-5 h-5 text-[#2563EB]"></i>
              إدارة مسؤولي المركز
            </h3>
            <p class="text-xs text-slate-500 mt-0.5">عيّن المسؤولين اللي هيديروا المكان وحدد الصلاحيات المتاح لهم توزيعها.</p>
          </div>
        </div>
        <div id="admin-users-list" class="space-y-3 text-sm text-slate-500">جاري التحميل...</div>
      </div>
    </div>

    <!-- نافذة تعديل صلاحيات المسؤول -->
    <div id="admin-perm-modal" class="hidden fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
        <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
          <h4 id="admin-perm-title" class="font-black text-base">تحديد صلاحيات المسؤول</h4>
          <button id="btn-close-admin-modal" class="p-1.5 rounded-lg hover:bg-white/15">✕</button>
        </div>
        <div id="admin-perm-body" class="p-5 overflow-y-auto space-y-4"></div>
        <div class="p-4 border-t bg-slate-50 flex justify-end gap-2">
          <button id="btn-cancel-admin-modal" class="px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-sm font-bold">إلغاء</button>
          <button id="btn-save-admin-perms" class="px-6 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-extrabold">حفظ الصلاحيات</button>
        </div>
      </div>
    </div>
  `;

  // حفظ الإعدادات العليا
  container.querySelector('#btn-save-sys-config').addEventListener('click', async () => {
    if (!requireOnline()) return;
    const modules = {};
    container.querySelectorAll('[data-module-toggle]').forEach((el) => {
      modules[el.dataset.moduleToggle] = el.checked;
    });
    try {
      await setDoc(doc(db, 'system', 'config'), {
        maintenanceMode: container.querySelector('#cfg-maintenance').checked,
        autoApproveBookings: container.querySelector('#cfg-auto-approve').checked,
        aiEnabled: container.querySelector('#cfg-ai').checked,
        pricingMode: container.querySelector('#cfg-pricing-mode').value,
        modules
      }, { merge: true });
      showToast('تم حفظ الإعدادات العليا وتطبيقها لحظياً عند الجميع.', 'success');
    } catch {
      showToast('فشل حفظ الإعدادات.', 'error');
    }
  });

  // تحميل المستخدمين (بدون حساب السوبر أدمن)
  if (unsubUsers) unsubUsers();
  const q = query(collection(db, 'users'), where('hiddenFromLists', '==', false));
  unsubUsers = onSnapshot(q, (snap) => {
    const users = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderUsersForSuperAdmin(container, users);
  }, () => {});
}

function renderUsersForSuperAdmin(container, users) {
  const listEl = container.querySelector('#admin-users-list');
  if (!listEl) return;

  if (!users.length) {
    listEl.innerHTML = `<p class="text-center py-6 text-slate-400">لا يوجد مستخدمون مسجلون بعد.</p>`;
    return;
  }

  users.sort((a, b) => (a.role === 'manager' ? -1 : 1) - (b.role === 'manager' ? -1 : 1));

  listEl.innerHTML = users.map((u) => {
    const isMgr = u.role === 'manager';
    const statusBadge =
      u.status === 'active'
        ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700">نشط</span>'
        : u.status === 'pending'
        ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-700">قيد المراجعة</span>'
        : '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-700">موقوف</span>';

    return `
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl border ${isMgr ? 'border-[#2563EB]/40 bg-[#EBF3FF]/40' : 'border-slate-200 bg-slate-50/50'}">
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-extrabold text-[#0B2A5B]">${escapeHtml(u.name)}</span>
            ${isMgr ? '<span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-[#0B2A5B] text-white">مسؤول مركز</span>' : '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 text-slate-700">خادم</span>'}
            ${statusBadge}
          </div>
          <p class="text-xs text-slate-500 mt-1">${escapeHtml(u.phone || u.email || '')}</p>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          ${u.status !== 'active' ? `<button data-act="activate" data-uid="${u.id}" class="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold">تفعيل</button>` : ''}
          <button data-act="toggle-role" data-uid="${u.id}" class="px-3 py-1.5 rounded-xl ${isMgr ? 'bg-amber-100 text-amber-800' : 'bg-[#0B2A5B] text-white'} text-xs font-bold">
            ${isMgr ? 'إلغاء صفة المسؤول' : 'ترقية لمسؤول مركز'}
          </button>
          <button data-act="perms" data-uid="${u.id}" class="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-[#0B2A5B] text-xs font-bold hover:bg-slate-100">
            الصلاحيات
          </button>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!requireOnline()) return;
      const u = users.find((x) => x.id === btn.dataset.uid);
      if (!u) return;

      if (btn.dataset.act === 'activate') {
        await updateDoc(doc(db, 'users', u.id), { status: 'active' });
        showToast(`تم تفعيل حساب ${u.name}`, 'success');
      } else if (btn.dataset.act === 'toggle-role') {
        const makeManager = u.role !== 'manager';
        await updateDoc(doc(db, 'users', u.id), {
          role: makeManager ? 'manager' : 'servant',
          status: 'active',
          permissions: makeManager ? ALL_PERMS_TRUE : DEFAULT_SERVANT_PERMS
        });
        showToast(makeManager ? `تم تعيين ${u.name} كمسؤول للمركز.` : `تم تحويل ${u.name} إلى خادم عادي.`, 'success');
      } else if (btn.dataset.act === 'perms') {
        openPermModal(container, u);
      }
    });
  });
}

function openPermModal(container, targetUser) {
  const modal = container.querySelector('#admin-perm-modal');
  const body = container.querySelector('#admin-perm-body');
  container.querySelector('#admin-perm-title').textContent = `صلاحيات: ${targetUser.name}`;

  body.innerHTML = PERM_GROUPS.map((g) => `
    <div class="border border-slate-200 rounded-2xl p-4">
      <h5 class="font-extrabold text-[#0B2A5B] text-sm mb-3">${g.title}</h5>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        ${g.perms.map((p) => {
          const checked = Boolean(targetUser.permissions?.[g.key]?.[p.key]);
          return `
            <label class="flex items-center justify-between gap-2 bg-slate-50 px-3 py-2 rounded-xl cursor-pointer">
              <span class="text-xs font-bold text-slate-700">${p.label}</span>
              <span class="toggle-switch">
                <input type="checkbox" data-pg="${g.key}" data-pk="${p.key}" ${checked ? 'checked' : ''} />
                <span class="toggle-slider"></span>
              </span>
            </label>
          `;
        }).join('')}
      </div>
    </div>
  `).join('');

  modal.classList.remove('hidden');

  const close = () => modal.classList.add('hidden');
  container.querySelector('#btn-close-admin-modal').onclick = close;
  container.querySelector('#btn-cancel-admin-modal').onclick = close;
  container.querySelector('#btn-save-admin-perms').onclick = async () => {
    if (!requireOnline()) return;
    const newPerms = {};
    body.querySelectorAll('input[data-pg]').forEach((inp) => {
      const g = inp.dataset.pg;
      const k = inp.dataset.pk;
      if (!newPerms[g]) newPerms[g] = {};
      newPerms[g][k] = inp.checked;
    });
    await updateDoc(doc(db, 'users', targetUser.id), { permissions: newPerms });
    showToast('تم حفظ الصلاحيات بنجاح.', 'success');
    close();
  };
}

function renderToggleRow(id, title, desc, checked) {
  return `
    <div class="py-3 flex items-center justify-between gap-4">
      <div>
        <p class="text-sm font-bold text-slate-800">${title}</p>
        <p class="text-xs text-slate-500">${desc}</p>
      </div>
      <label class="toggle-switch">
        <input id="${id}" type="checkbox" ${checked ? 'checked' : ''} />
        <span class="toggle-slider"></span>
      </label>
    </div>
  `;
}
