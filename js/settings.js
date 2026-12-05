import {
  collection,
  doc,
  updateDoc,
  onSnapshot,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";
import {
  APP_STATE,
  PERM_GROUPS,
  hasPerm,
  isSuperAdmin,
  escapeHtml,
  requireOnline,
  showToast
} from "./state.js";

let unsubServants = null;

export function cleanupSettingsListeners() {
  if (unsubServants) { unsubServants(); unsubServants = null; }
}

export function renderSettingsView(container) {
  const canApprove = hasPerm('users', 'approve');
  const canManagePerms = hasPerm('users', 'managePermissions');

  if (!canApprove && !canManagePerms) {
    container.innerHTML = `<div class="bg-amber-50 text-amber-800 p-6 rounded-2xl font-bold text-center">لا تملك صلاحية الوصول لقائمة الإعدادات والصلاحيات.</div>`;
    return;
  }

  container.innerHTML = `
    <div class="space-y-6">
      <div class="bg-white rounded-3xl p-5 shadow-sm border border-slate-200/80">
        <h2 class="text-xl font-black text-[#0B2A5B]">إدارة الخدام والصلاحيات</h2>
        <p class="text-xs text-slate-500 mt-1">قبول طلبات الحسابات الجديدة والتحكم في صلاحيات كل خادم داخل حدود صلاحياتك.</p>
      </div>

      <!-- طلبات الحسابات المعلقة -->
      <div id="pending-section" class="hidden bg-amber-50/80 rounded-3xl p-5 border border-amber-200 space-y-3">
        <h3 class="font-black text-amber-900 text-sm flex items-center gap-2">
          <i data-lucide="user-plus" class="w-4 h-4"></i>
          طلبات تسجيل جديدة في انتظار الموافقة
        </h3>
        <div id="pending-list" class="space-y-2.5"></div>
      </div>

      <!-- قائمة الخدام -->
      <div class="bg-white rounded-3xl p-5 shadow-sm border border-slate-200/80 space-y-3">
        <h3 class="font-black text-[#0B2A5B] text-sm">خدام المركز المسجلون</h3>
        <div id="servants-list" class="space-y-2.5 text-sm text-slate-500">جاري التحميل...</div>
      </div>
    </div>

    <!-- نافذة صلاحيات الخادم -->
    <div id="mgr-perm-modal" class="hidden fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
        <div class="px-5 py-4 bg-[#0B2A5B] text-white flex items-center justify-between">
          <h4 id="mgr-perm-title" class="font-black text-base">صلاحيات الخادم</h4>
          <button id="btn-close-mgr-modal" class="p-1.5 rounded-lg hover:bg-white/15">✕</button>
        </div>
        <div id="mgr-perm-body" class="p-5 overflow-y-auto space-y-4"></div>
        <div class="p-4 border-t bg-slate-50 flex justify-end gap-2">
          <button id="btn-cancel-mgr-modal" class="px-4 py-2 rounded-xl bg-slate-200 text-slate-700 text-sm font-bold">إلغاء</button>
          <button id="btn-save-mgr-perms" class="px-6 py-2 rounded-xl bg-[#2563EB] text-white text-sm font-extrabold">حفظ</button>
        </div>
      </div>
    </div>
  `;

  if (unsubServants) unsubServants();
  // المسؤول يشوف الخدام فقط (لا يرى السوبر أدمن ولا يعدل مسؤول آخر مثله)
  const q = query(collection(db, 'users'), where('role', '==', 'servant'));
  unsubServants = onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderServantLists(container, list, { canApprove, canManagePerms });
    if (window.lucide) window.lucide.createIcons();
  }, () => {});
}

function renderServantLists(container, users, { canApprove, canManagePerms }) {
  const pending = users.filter((u) => u.status === 'pending');
  const others = users.filter((u) => u.status !== 'pending');

  const pendingSec = container.querySelector('#pending-section');
  const pendingList = container.querySelector('#pending-list');
  const servantsList = container.querySelector('#servants-list');

  if (pending.length && canApprove) {
    pendingSec.classList.remove('hidden');
    pendingList.innerHTML = pending.map((u) => `
      <div class="bg-white rounded-2xl p-4 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p class="font-extrabold text-[#0B2A5B]">${escapeHtml(u.name)}</p>
          <p class="text-xs text-slate-500">${escapeHtml(u.phone)}</p>
        </div>
        <div class="flex gap-2">
          <button data-act="approve" data-uid="${u.id}" class="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold">قبول وتفعيل</button>
          <button data-act="suspend" data-uid="${u.id}" class="px-4 py-2 rounded-xl bg-red-50 text-red-600 text-xs font-bold">رفض</button>
        </div>
      </div>
    `).join('');
  } else {
    pendingSec.classList.add('hidden');
  }

  if (!others.length) {
    servantsList.innerHTML = `<p class="text-center py-6 text-slate-400">لا يوجد خدام مفعّلون حالياً.</p>`;
  } else {
    servantsList.innerHTML = others.map((u) => {
      const active = u.status === 'active';
      return `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl border border-slate-200 bg-slate-50/50">
          <div>
            <div class="flex items-center gap-2">
              <span class="font-extrabold text-[#0B2A5B]">${escapeHtml(u.name)}</span>
              <span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${active ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}">
                ${active ? 'نشط' : 'موقوف'}
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">${escapeHtml(u.phone)}</p>
          </div>
          <div class="flex gap-2 flex-wrap">
            ${canManagePerms ? `<button data-act="perms" data-uid="${u.id}" class="px-3.5 py-1.5 rounded-xl bg-[#0B2A5B] text-white text-xs font-bold">تعديل الصلاحيات</button>` : ''}
            ${canApprove ? `<button data-act="${active ? 'suspend' : 'approve'}" data-uid="${u.id}" class="px-3.5 py-1.5 rounded-xl ${active ? 'bg-red-50 text-red-600' : 'bg-emerald-600 text-white'} text-xs font-bold">${active ? 'إيقاف الحساب' : 'إعادة تفعيل'}</button>` : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  container.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!requireOnline()) return;
      const u = users.find((x) => x.id === btn.dataset.uid);
      if (!u) return;

      if (btn.dataset.act === 'approve') {
        await updateDoc(doc(db, 'users', u.id), { status: 'active' });
        showToast(`تم تفعيل حساب ${u.name}.`, 'success');
      } else if (btn.dataset.act === 'suspend') {
        await updateDoc(doc(db, 'users', u.id), { status: 'suspended' });
        showToast(`تم إيقاف حساب ${u.name}.`, 'warning');
      } else if (btn.dataset.act === 'perms') {
        openManagerPermModal(container, u);
      }
    });
  });
}

function openManagerPermModal(container, targetUser) {
  const modal = container.querySelector('#mgr-perm-modal');
  const body = container.querySelector('#mgr-perm-body');
  container.querySelector('#mgr-perm-title').textContent = `صلاحيات الخادم: ${targetUser.name}`;

  // تطبيق سقف الصلاحيات: المسؤول لا يعطي إلا ما يملكه فقط، ولا يعطي إدارة مستخدمين
  body.innerHTML = PERM_GROUPS.filter((g) => g.key !== 'users').map((g) => `
    <div class="border border-slate-200 rounded-2xl p-4">
      <h5 class="font-extrabold text-[#0B2A5B] text-sm mb-3">${g.title}</h5>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        ${g.perms.map((p) => {
          const iHaveIt = isSuperAdmin() || Boolean(APP_STATE.profile?.permissions?.[g.key]?.[p.key]);
          const checked = Boolean(targetUser.permissions?.[g.key]?.[p.key]);
          return `
            <label class="flex items-center justify-between gap-2 bg-slate-50 px-3 py-2 rounded-xl ${iHaveIt ? 'cursor-pointer' : 'opacity-50'}">
              <span class="text-xs font-bold text-slate-700">${p.label}</span>
              <span class="toggle-switch">
                <input type="checkbox" data-pg="${g.key}" data-pk="${p.key}" ${checked ? 'checked' : ''} ${iHaveIt ? '' : 'disabled'} />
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
  container.querySelector('#btn-close-mgr-modal').onclick = close;
  container.querySelector('#btn-cancel-mgr-modal').onclick = close;
  container.querySelector('#btn-save-mgr-perms').onclick = async () => {
    if (!requireOnline()) return;
    const newPerms = { ...(targetUser.permissions || {}) };
    body.querySelectorAll('input[data-pg]').forEach((inp) => {
      if (inp.disabled) return;
      const g = inp.dataset.pg;
      const k = inp.dataset.pk;
      if (!newPerms[g]) newPerms[g] = {};
      newPerms[g][k] = inp.checked;
    });
    await updateDoc(doc(db, 'users', targetUser.id), { permissions: newPerms });
    showToast('تم تحديث صلاحيات الخادم فوراً.', 'success');
    close();
  };
}
