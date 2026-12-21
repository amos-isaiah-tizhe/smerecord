// ═══════════════════════════════════════════════════════
// STATE
// ═══════════════════════════════════════════════════════
let adminSession = null;
let currentDetailUserId = null;
let notifType = 'broadcast';
let userPage = 1;
let txPage = 1;
const PAGE_SIZE = 15;

// ═══════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════
// IN-MEMORY CACHE — loaded from API on init
// ═══════════════════════════════════════════════════════
let _users = [];            // the page of users currently on screen (used to look names up)
let _txs = [];              // the page of transactions currently on screen
let _stats = null;          // platform totals, calculated by the server
let _regTrend = [];         // sign-ups per month, from the server
let _detailUser = null;     // the user open in the detail panel
let _userTotal = 0, _txTotal = 0, _userSeq = 0, _txSeq = 0, _searchTimer = null;
let _notifs = [];
let _activity = [];
let _settings = {};

// Persistent Chart instances
let regChart = null;
let statusChart = null;
let analyticsBarChart = null;
let analyticsMethodChart = null;
let growthChart = null;

// Ensure charts render crisply on high-DPI screens
try { if (window.Chart) Chart.defaults.devicePixelRatio = window.devicePixelRatio || 1; } catch (e) { /* ignore */ }

const getUsers = () => _users;
const getTxs = () => _txs;

// The server sends each transaction's owner as an object, older code expected a plain id
const txUserId = t => String((t.userId && t.userId._id) || t.userId || '');
const txOwner = t => (t.userId && typeof t.userId === 'object') ? t.userId : _users.find(u => String(u._id || u.id) === txUserId(t));
const getNotifs = () => _notifs;
const getActivity = () => _activity;
const getSettings = () => _settings;

// Activity normalization & persistence helpers
function normalizeActivityItem(item) {
  if (!item) return { id: null, type: 'system', text: '—', time: new Date().toISOString() };
  const actionMap = {
    send_notif: 'notif', login: 'login', logout: 'login', suspend: 'suspend', unsuspend: 'suspend',
    delete: 'delete', reset: 'delete', register: 'register', tx: 'tx'
  };
  const type = actionMap[item.action] || item.category || item.action || item.type || 'system';
  const text = item.description || item.text || item.message || '';
  const time = item.createdAt || item.time || item.sentAt || item.timestamp || new Date().toISOString();
  const id = item._id || item.id || null;
  return { id, type, text, time };
}

function normalizeActivityList(list) {
  if (!Array.isArray(list)) return [];
  return list.map(normalizeActivityItem);
}

function saveActivity(list) {
  try {
    const normalized = normalizeActivityList(list);
    localStorage.setItem('admin_activity', JSON.stringify(normalized));
    _activity = normalized;
  } catch (e) {
    console.warn('saveActivity failed', e);
  }
}

function logActivity(actionOrType, description) {
  const it = { action: actionOrType, description: description, createdAt: new Date().toISOString() };
  const norm = normalizeActivityItem(it);
  _activity.unshift(norm);
  try { localStorage.setItem('admin_activity', JSON.stringify(_activity)); } catch (e) { /* ignore */ }
}

const fmt = (n) => '₦' + Number(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2 });
const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) + ' ' +
    d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
};
const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : '';

function attachAdminEventHandlers() {
  document.querySelectorAll('[data-page]').forEach(btn => {
    btn.addEventListener('click', () => showPage(btn.dataset.page));
  });

  document.getElementById('adminBackBtn')?.addEventListener('click', () => { window.location.href = 'auth.html'; });
  document.getElementById('adminLogoutBtn')?.addEventListener('click', adminLogout);
  document.getElementById('toggleSidebarBtn')?.addEventListener('click', toggleSidebar);
  document.getElementById('sidebarOverlay')?.addEventListener('click', closeSidebar);
  document.addEventListener('click', event => {
    const btn = event.target.closest('button[data-action="closeModal"]');
    if (!btn) return;
    const target = btn.dataset.target;
    if (target) closeModal(target);
  });
  document.getElementById('notificationsBtn')?.addEventListener('click', () => showPage('notifications'));
  document.getElementById('refreshDataBtn')?.addEventListener('click', refreshAllData);

  // Inline onclick handlers are blocked by the site's security policy, so delete buttons use data attributes
  document.addEventListener('click', e => {
    const n = e.target.closest('[data-delete-notif]');
    if (n) return deleteNotification(n.dataset.deleteNotif);
    const a = e.target.closest('[data-delete-activity]');
    if (a) return deleteActivityItem(a.dataset.deleteActivity);
  });

  document.getElementById('filterStatus')?.addEventListener('change', () => { userPage = 1; renderUsersTable(); });
  document.getElementById('searchUser')?.addEventListener('input', debounced(renderUsersTable));
  document.getElementById('clearUserFiltersBtn')?.addEventListener('click', clearUserFilters);
  document.getElementById('openNotifModalBtn')?.addEventListener('click', openNotifModal);

  document.getElementById('filterLogType')?.addEventListener('change', renderActivityLog);
  document.getElementById('filterLogDate')?.addEventListener('change', renderActivityLog);
  document.getElementById('clearLogFiltersBtn')?.addEventListener('click', clearLogFilters);
  document.getElementById('clearActivityLogBtn')?.addEventListener('click', clearActivityLog);

  const reloadTx = () => { txPage = 1; renderAdminTxTable(); };
  document.getElementById('filterTxType')?.addEventListener('change', reloadTx);
  document.getElementById('filterTxMethod')?.addEventListener('change', reloadTx);
  document.getElementById('searchTx')?.addEventListener('input', debounced(renderAdminTxTable));
  document.getElementById('filterTxFrom')?.addEventListener('change', reloadTx);
  document.getElementById('filterTxTo')?.addEventListener('change', reloadTx);
  document.getElementById('exportTxCSVBtn')?.addEventListener('click', exportTxCSV);

  document.querySelectorAll('.notif-type-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.notifType;
      if (type) selectNotifType(type, btn);
    });
  });
  document.getElementById('notifMessage')?.addEventListener('input', updateCharCount);
  document.getElementById('sendNotificationBtn')?.addEventListener('click', sendNotification);
  document.getElementById('clearNotifHistoryBtn')?.addEventListener('click', clearNotifHistory);

  document.getElementById('exportFeedbackBtn')?.addEventListener('click', exportFeedbackCSV);
  document.getElementById('savePlatformSettingsBtn')?.addEventListener('click', savePlatformSettings);
  document.getElementById('saveAdminAccountBtn')?.addEventListener('click', saveAdminAccount);

  document.getElementById('exportFullBackupBtn')?.addEventListener('click', exportFullBackup);
  document.getElementById('importBackupBtn')?.addEventListener('click', importBackup);
  document.getElementById('importFile')?.addEventListener('change', handleImport);
  document.getElementById('clearAllTransactionsBtn')?.addEventListener('click', clearAllTransactions);
  document.getElementById('deleteAllUsersBtn')?.addEventListener('click', deleteAllUsers);
  document.getElementById('nuclearResetBtn')?.addEventListener('click', nuclearReset);

  document.getElementById('closeUserDetailBtn')?.addEventListener('click', closeUserDetail);
  document.getElementById('detailNotifyBtn')?.addEventListener('click', () => notifyUser(currentDetailUserId));
  document.getElementById('detailResetBtn')?.addEventListener('click', () => resetUserData(currentDetailUserId));
  document.getElementById('detailSuspendBtn')?.addEventListener('click', () => toggleSuspendUser(currentDetailUserId));
  document.getElementById('detailDeleteBtn')?.addEventListener('click', () => deleteUser(currentDetailUserId));

  document.getElementById('notifModalCloseBtn')?.addEventListener('click', () => closeModal('notifModal'));
  document.getElementById('sendModalNotificationBtn')?.addEventListener('click', sendModalNotification);

  document.getElementById('usersTableBody')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const userId = btn.dataset.userId;
    if (!action || !userId) return;
    if (action === 'open-user-detail') openUserDetail(userId);
    if (action === 'notify-user') notifyUser(userId);
    if (action === 'toggle-suspend') toggleSuspendUser(userId);
    if (action === 'delete-user') deleteUser(userId);
  });

  document.getElementById('feedbackBody')?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.feedbackId;
    if (!action || !id) return;
    if (action === 'resolve-feedback') resolveFeedback(id);
    if (action === 'delete-feedback') deleteFeedback(id);
  });
}

// ═══════════════════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════════════════
async function init() {
  const adminData = await Admin.requireAuth();
  if (!adminData) return;

  adminSession = JSON.parse(localStorage.getItem('admin_session') || '{}');
  adminSession.name = adminData.name || adminSession.name || 'Admin';
  adminSession.username = adminData.username || adminSession.username || '';
  adminSession.role = adminData.role || adminSession.role || 'superadmin';

  const el_adminName = document.getElementById('adminName');
  const el_adminInitials = document.getElementById('adminInitials');
  const el_adminNameInput = document.getElementById('adminNameInput');
  const el_adminUsernameInput = document.getElementById('adminUsernameInput');
  const el_adminEmailInput = document.getElementById('adminEmailInput');

  if (el_adminName) el_adminName.textContent = adminSession.name;
  if (el_adminInitials) el_adminInitials.textContent = adminSession.name.charAt(0).toUpperCase();
  if (el_adminNameInput) el_adminNameInput.value = adminSession.name || '';
  if (el_adminUsernameInput) el_adminUsernameInput.value = adminSession.username || '';
  if (el_adminEmailInput) el_adminEmailInput.value = adminSession.email || '';

  attachAdminEventHandlers();
  await refreshAllData();
}

async function refreshAllData() {
  try {
    const [statsRes, usersRes, regRes, notifsRes, actRes] = await Promise.all([
      Admin.stats(),
      Admin.users({ limit: 6 }),          // only the newest few, for the overview table
      Admin.registrations({ months: 6 }),
      Admin.notifications(),
      Admin.activity()
    ]);

    _stats = statsRes?.data || null;
    _users = usersRes?.data?.users || [];
    _regTrend = regRes?.data?.registrations || [];
    _notifs = notifsRes?.data?.notifications || [];

    // Trust the backend as the source of truth. Only fall back to the local
    // cache if the API call genuinely failed (apiLogs is undefined) — NOT
    // when it succeeded with zero entries (that's a legitimately empty log,
    // e.g. right after clearing it).
    const apiLogs = actRes?.data?.logs;
    if (Array.isArray(apiLogs)) {
      _activity = normalizeActivityList(apiLogs);
      try { localStorage.setItem('admin_activity', JSON.stringify(_activity)); } catch (e) { /* ignore */ }
    } else {
      const stored = (function () {
        try { return JSON.parse(localStorage.getItem('admin_activity') || '[]'); } catch (e) { return []; }
      })();
      _activity = normalizeActivityList(stored);
    }

    renderOverview();
    updateNotifDot();
  } catch (e) {
    console.error('refreshAllData error:', e);
  }
}

// Reload just the platform totals (after suspending, deleting and so on)
async function refreshStats() {
  const r = await Admin.stats();
  if (r?.success) _stats = r.data;
  renderOverview();
}

// ═══════════════════════════════════════════════════════
// OVERVIEW
// ═══════════════════════════════════════════════════════
function renderOverview() {
  const st = _stats || {};
  const u = st.users || {};
  const t = st.transactions || {};
  const total = u.total || 0, active = u.active || 0, suspended = u.suspended || 0;
  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };

  set('statTotalUsers', total);
  set('statActiveUsers', active);
  set('statSuspended', suspended);
  set('statNewUsers', '+' + (u.newThisMonth || 0) + ' this month');
  set('statActiveRate', total ? Math.round(active / total * 100) + '% of total' : '0%');
  set('statSuspendedNote', (suspended ? suspended + ' account(s) restricted' : 'No suspensions') + (u.unverified ? ' · ' + u.unverified + ' unverified' : ''));
  set('statIncome', fmt(t.totalIncome || 0));
  set('statTxs', t.total || 0);
  set('statTxsSub', (t.total || 0) + ' total records');

  const pb = document.getElementById('pendingBadge');
  if (pb && suspended > 0) { pb.textContent = suspended; pb.style.display = 'inline-block'; }

  renderUsersInTable(_users.slice(0, 6), 'recentUsersBody', false);   // already the newest first

  renderRecentActivityWidget();
  renderRegistrationChart();
  renderStatusChart();
}

function renderRegistrationChart() {
  const months = _regTrend.map(r => r.short || r.label);
  const counts = _regTrend.map(r => r.count);

  const regChartEl = document.getElementById('regChart');
  if (!regChartEl) return;

  // Create the chart once and reuse it to avoid "Canvas is already in use" errors
  if (!regChart) {
    const ctx = regChartEl.getContext('2d');
    regChart = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: months,
        datasets: [{
          label: 'New Users',
          data: counts,
          backgroundColor: 'rgba(124,58,237,0.65)',
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { grid: { color: '#eef' }, ticks: { stepSize: 1 }, beginAtZero: true }, x: { grid: { display: false } } }
      }
    });
  } else {
    regChart.data.labels = months;
    regChart.data.datasets[0].data = counts;
    regChart.update();
  }
}

function renderStatusChart() {
  const u = (_stats && _stats.users) || {};
  const active = u.active || 0;
  const suspended = u.suspended || 0;

  const statusChartEl = document.getElementById('statusChart');
  if (!statusChartEl) return;
  if (!statusChart) {
    const ctx = statusChartEl.getContext('2d');
    statusChart = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['Active', 'Suspended'],
        datasets: [{
          data: [active, suspended],
          backgroundColor: ['rgba(0,200,150,0.8)', 'rgba(255,77,109,0.8)'],
          borderWidth: 2, borderColor: '#fff'
        }]
      },
      options: {
        responsive: true, cutout: '65%',
        plugins: { legend: { position: 'bottom', labels: { font: { size: 11 }, padding: 10 } } }
      }
    });
  } else {
    statusChart.data.datasets[0].data = [active, suspended];
    statusChart.update();
  }
}

// ═══════════════════════════════════════════════════════
// ANALYTICS
// ═══════════════════════════════════════════════════════
async function renderAnalytics() {
  const res = await Admin.txAnalytics();
  if (!res?.success) { toast(res?.message || 'Could not load analytics', 'error'); return; }
  const a = res.data;

  // Income vs Expense bar
  const months = a.months.map(m => m.label);
  const inc = a.months.map(m => m.income);
  const exp = a.months.map(m => m.expense);

  const analyticsBarEl = document.getElementById('analyticsBar');
  if (analyticsBarEl) {
    const ctx1 = analyticsBarEl.getContext('2d');
    if (!analyticsBarChart) {
      analyticsBarChart = new Chart(ctx1, {
        type: 'bar',
        data: {
          labels: months, datasets: [
            { label: 'Income', data: inc, backgroundColor: 'rgba(0,200,150,0.7)', borderRadius: 5 },
            { label: 'Expense', data: exp, backgroundColor: 'rgba(255,77,109,0.7)', borderRadius: 5 }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' } },
          scales: {
            y: {
              beginAtZero: true,
              grid: { color: '#eef' },
              ticks: { callback: v => '₦' + Number(Math.round(v)).toLocaleString() }
            },
            x: { grid: { display: false } }
          }
        }
      });
    } else {
      analyticsBarChart.data.labels = months;
      analyticsBarChart.data.datasets[0].data = inc;
      analyticsBarChart.data.datasets[1].data = exp;
      analyticsBarChart.update();
    }
  }

  // Payment method doughnut (every record on the platform)
  const count = m => (a.methodBreakdown.find(x => x._id === m) || {}).count || 0;
  const cash = count('cash'), bank = count('bank'), pos = count('pos');
  const other = a.methodBreakdown.reduce((s, x) => s + x.count, 0) - cash - bank - pos;

  const analyticsMethodEl = document.getElementById('analyticsMethod');
  if (analyticsMethodEl) {
    const ctx2 = analyticsMethodEl.getContext('2d');
    if (!analyticsMethodChart) {
      analyticsMethodChart = new Chart(ctx2, {
        type: 'doughnut',
        data: {
          labels: ['Cash', 'Bank', 'POS', 'Other'],
          datasets: [{
            data: [cash, bank, pos, other],
            backgroundColor: ['#00c896', '#3b82f6', '#f5a623', '#a78bfa'],
            borderWidth: 2, borderColor: '#fff'
          }]
        },
        options: {
          responsive: true, cutout: '60%',
          plugins: { legend: { position: 'bottom', labels: { font: { size: 11 }, padding: 8 } } }
        }
      });
    } else {
      analyticsMethodChart.data.datasets[0].data = [cash, bank, pos, other];
      analyticsMethodChart.update();
    }
  }

  // Top spending categories
  const top = a.topCategories.slice(0, 5).map(c => [c._id || 'Other', c.total]);
  const total = top.reduce((s, [, v]) => s + v, 0);

  const topCategoriesEl = document.getElementById('topCategories');
  if (topCategoriesEl) topCategoriesEl.innerHTML = top.length ? top.map(([cat, amt]) => {
    const pct = total ? Math.round(amt / total * 100) : 0;
    return `<div style="margin-bottom:10px;">
      <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;">
        <span style="font-weight:600;">${escapeHtml(cat)}</span>
        <span style="color:var(--red);">${fmt(amt)}</span>
      </div>
      <div style="background:var(--border);border-radius:20px;height:5px;">
        <div style="background:var(--red);border-radius:20px;height:5px;width:${pct}%;"></div>
      </div>
      <div style="font-size:10px;color:var(--ink-soft);margin-top:2px;">${pct}%</div>
    </div>`;
  }).join('') : '<div class="empty-state"><i class="fa-solid fa-chart-bar"></i><p>No data yet.</p></div>';

  // Platform growth line chart: transactions recorded per month
  const txCounts = a.months.map(m => m.count);
  const growthChartEl = document.getElementById('growthChart');
  if (growthChartEl) {
    const ctx3 = growthChartEl.getContext('2d');
    if (!growthChart) {
      growthChart = new Chart(ctx3, {
        type: 'line',
        data: {
          labels: months, datasets: [
            {
              label: 'Transactions', data: txCounts,
              borderColor: 'var(--purple)', backgroundColor: 'rgba(124,58,237,0.08)',
              fill: true, tension: 0.4, pointRadius: 4
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: { beginAtZero: true, grid: { color: '#eef' }, ticks: { stepSize: 1 } },
            x: { grid: { display: false } }
          }
        }
      });
    } else {
      growthChart.data.labels = months;
      growthChart.data.datasets[0].data = txCounts;
      growthChart.update();
    }
  }
}

// ═══════════════════════════════════════════════════════
// USERS TABLE
// ═══════════════════════════════════════════════════════
// Users are searched, filtered and paged by the server, one page at a time
async function renderUsersTable() {
  const status = document.getElementById('filterStatus')?.value || '';
  const search = (document.getElementById('searchUser')?.value || '').trim();
  const seq = ++_userSeq;

  const res = await Admin.users({ page: userPage, limit: PAGE_SIZE, status, search });
  if (seq !== _userSeq) return;                       // a newer request replaced this one
  if (!res?.success) { toast(res?.message || 'Could not load users', 'error'); return; }

  _users = res.data.users;
  _userTotal = res.data.pagination.total;
  const totalPages = res.data.pagination.totalPages;
  if (userPage > totalPages && totalPages > 0) { userPage = totalPages; return renderUsersTable(); }

  renderUsersInTable(_users, 'usersTableBody', true);
  renderPagination('userPagination', userPage, totalPages, (p) => { userPage = p; renderUsersTable(); }, _userTotal);
}

// Typing in a search box waits a moment, so the server is not asked on every key
function debounced(fn) {
  return () => { clearTimeout(_searchTimer); _searchTimer = setTimeout(() => { userPage = 1; txPage = 1; fn(); }, 300); };
}

function renderUsersInTable(users, tbodyId, showActions) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;

  if (users.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7">
      <div class="empty-state"><i class="fa-solid fa-users-slash"></i><p>No users found.</p></div>
    </td></tr>`;
    return;
  }

  tbody.innerHTML = users.map(u => {
    const uid = u._id || u.id;
    const status = u.isSuspended ? 'suspended' : 'active';
    const unverified = u.isVerified === false;

    return `
    <tr>
      <td>
        <div style="display:flex;align-items:center;gap:10px;">
          <div style="width:30px;height:30px;border-radius:50%;background:linear-gradient(135deg,var(--blue),#6366f1);
                      display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:white;flex-shrink:0;">
            ${(u.fullName || '?').charAt(0).toUpperCase()}
          </div>
          <span style="font-weight:600;">${escapeHtml(u.fullName) || '—'}</span>
        </div>
      </td>
      <td>${escapeHtml(u.businessName) || '—'}</td>
      <td style="color:var(--ink-soft); font-size:12px;">${escapeHtml(u.email) || '—'}</td>
      <td style="font-size:12px;">${fmtDate(u.createdAt)}</td>
      <td>${u.txCount || 0}</td>
      <td><span class="pill ${status}">${status}</span>${unverified ? ' <span class="pill pending" title="This email address has not been verified">unverified</span>' : ''}</td>
      ${showActions ? `
      <td>
        <div class="action-group">
          <button class="btn btn-outline btn-sm" data-action="open-user-detail" data-user-id="${uid}">
            <i class="fa-solid fa-eye"></i>
          </button>
          <button class="btn btn-sm" style="background:var(--purple-bg);color:var(--purple);"
            data-action="notify-user" data-user-id="${uid}">
            <i class="fa-solid fa-bell"></i>
          </button>
          <button class="btn btn-sm ${status === 'suspended' ? 'btn-green' : 'btn-red'}"
            data-action="toggle-suspend" data-user-id="${uid}">
            <i class="fa-solid fa-${status === 'suspended' ? 'check' : 'ban'}"></i>
          </button>
          <button class="btn btn-red btn-sm" data-action="delete-user" data-user-id="${uid}">
            <i class="fa-solid fa-trash"></i>
          </button>
        </div>
      </td>` : `<td></td>`}
    </tr>`;
  }).join('');
}

function clearUserFilters() {
  const el_filterStatus = document.getElementById('filterStatus');
  const el_searchUser = document.getElementById('searchUser');
  if (el_filterStatus) el_filterStatus.value = '';
  if (el_searchUser) el_searchUser.value = '';
  userPage = 1;
  renderUsersTable();
}

// ═══════════════════════════════════════════════════════
// USER DETAIL PANEL
// ═══════════════════════════════════════════════════════
async function openUserDetail(userId) {
  currentDetailUserId = userId;
  const res = await Admin.userDetail(userId);
  if (currentDetailUserId !== userId) return;          // another user was opened in the meantime
  if (!res?.success) { toast(res?.message || 'Could not load this user', 'error'); return; }

  const u = res.data.user;
  _detailUser = u;
  const st = u.stats || {};
  const status = u.isSuspended ? 'suspended' : 'active';
  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };

  set('detailAvatar', (u.fullName || '?').charAt(0).toUpperCase());
  set('detailName', u.fullName || '—');
  set('detailBiz', u.businessName || '—');
  set('detailEmail', u.email || '—');
  set('detailTxCount', st.txCount || 0);
  set('detailIncome', fmt(st.income || 0));
  set('detailExpense', fmt(st.expense || 0));
  set('detailId', u._id || u.id);
  set('detailJoined', fmtDate(u.createdAt));
  set('detailBooks', st.bookCount ?? '—');
  set('detailCategories', st.categoryCount ?? '—');

  const el_detailStatusPill = document.getElementById('detailStatusPill');
  if (el_detailStatusPill) el_detailStatusPill.innerHTML = `<span class="pill ${status}">${status}</span>` +
    (u.isVerified === false ? ' <span class="pill pending">email not verified</span>' : '');

  const suspendBtn = document.getElementById('detailSuspendBtn');
  if (suspendBtn) {
    if (status === 'suspended') {
      suspendBtn.innerHTML = '<i class="fa-solid fa-check"></i> Reactivate User';
      suspendBtn.style.background = 'var(--green-bg)';
      suspendBtn.style.color = 'var(--green)';
    } else {
      suspendBtn.innerHTML = '<i class="fa-solid fa-ban"></i> Suspend User';
      suspendBtn.style.background = 'var(--red-bg)';
      suspendBtn.style.color = 'var(--red)';
    }
  }

  // The 5 most recent transactions
  const recent = (res.data.recentTransactions || []).slice(0, 5);
  const el_detailRecentTx = document.getElementById('detailRecentTx');
  if (el_detailRecentTx) el_detailRecentTx.innerHTML = recent.length ? recent.map(t => `
    <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--surface-3);font-size:12px;">
      <div>
        <div style="font-weight:600;">${escapeHtml(t.category) || 'Uncategorized'}</div>
        <div style="color:var(--ink-soft);">${fmtDate(t.date)} · ${cap(t.paymentMethod || t.method || 'cash')}</div>
      </div>
      <div style="font-weight:700;color:${t.type === 'income' ? 'var(--green)' : 'var(--red)'};">
        ${t.type === 'income' ? '+' : '-'}${fmt(t.amount)}
      </div>
    </div>
  `).join('') : '<div style="font-size:12px;color:var(--ink-soft);padding:8px 0;">No transactions yet.</div>';

  const el_userDetail = document.getElementById('userDetail');
  if (el_userDetail) el_userDetail.classList.add('open');
}

function closeUserDetail() {
  const el_userDetail = document.getElementById('userDetail');
  if (el_userDetail) el_userDetail.classList.remove('open');
  currentDetailUserId = null;
}

// ═══════════════════════════════════════════════════════
// USER ACTIONS
// ═══════════════════════════════════════════════════════
const knownUser = id => _users.find(u => String(u._id || u.id) === String(id)) ||
  (_detailUser && String(_detailUser._id || _detailUser.id) === String(id) ? _detailUser : null);

async function toggleSuspendUser(userId) {
  const res = await Admin.toggleSuspend(userId);
  if (res?.success) {
    const nowSuspended = res.data?.isSuspended;
    toast(`User ${nowSuspended ? 'suspended' : 'reactivated'}`, nowSuspended ? 'warning' : 'success');
    await Promise.all([renderUsersTable(), refreshStats()]);
    if (currentDetailUserId === userId) openUserDetail(userId);
  } else {
    toast(res?.message || 'Action failed', 'error');
  }
}

async function deleteUser(userId) {
  const user = knownUser(userId);
  if (!confirm(`Delete ${user ? `user "${user.fullName}"` : 'this user'}?\n\nThis also removes all their data.`)) return;
  const res = await Admin.deleteUser(userId);
  if (res?.success) {
    toast('User deleted', 'info');
    closeUserDetail();
    await Promise.all([renderUsersTable(), refreshStats()]);
  } else {
    toast(res?.message || 'Delete failed', 'error');
  }
}

async function resetUserData(userId) {
  const user = knownUser(userId);
  if (!confirm(`Reset all data for ${user ? `"${user.fullName}"` : 'this user'}?\n\nTransactions, books and categories will be deleted.`)) return;
  const res = await Admin.resetUser(userId);
  if (res?.success) {
    toast(`Data reset${user ? ' for ' + user.fullName : ''}`, 'info');
    openUserDetail(userId);
    refreshStats();
  } else {
    toast(res?.message || 'Reset failed', 'error');
  }
}

// ═══════════════════════════════════════════════════════
// NOTIFICATIONS
// ═══════════════════════════════════════════════════════
// Fills the "send to" list with the newest 100 users (plus the chosen one, if older)
async function fillNotifUserSelect(selectedId) {
  const sel = document.getElementById('notifTargetUser');
  if (!sel) return;
  sel.innerHTML = '<option value="">Loading users…</option>';
  const res = await Admin.users({ limit: 100 });
  let list = res?.data?.users || [];
  if (selectedId && !list.some(u => String(u._id || u.id) === String(selectedId))) {
    const d = await Admin.userDetail(selectedId);
    if (d?.data?.user) list = [d.data.user, ...list];
  }
  const more = (res?.data?.pagination?.total || 0) > 100 ? '<option value="" disabled>Showing the 100 newest users</option>' : '';
  sel.innerHTML = '<option value="">Select a user...</option>' +
    list.map(u => `<option value="${u._id || u.id}" ${String(u._id || u.id) === String(selectedId) ? 'selected' : ''}>${escapeHtml(u.fullName)} — ${escapeHtml(u.businessName)}</option>`).join('') + more;
}

function selectNotifType(type, el, selectedId) {
  notifType = type;
  document.querySelectorAll('.notif-type-btn').forEach(b => b.classList.remove('selected'));
  if (el) el.classList.add('selected');
  const targetGroup = document.getElementById('targetUserGroup');
  if (targetGroup) targetGroup.style.display = type === 'targeted' ? 'block' : 'none';

  // Populate user select
  if (type === 'targeted') fillNotifUserSelect(selectedId);
}

function updateCharCount() {
  const msgEl = document.getElementById('notifMessage');
  const countEl = document.getElementById('charCount');
  if (!msgEl || !countEl) return;
  const msg = msgEl.value;
  countEl.textContent = msg.length;
}

async function sendNotification() {
  const titleEl = document.getElementById('notifTitle');
  const messageEl = document.getElementById('notifMessage');
  const priorityEl = document.getElementById('notifPriority');
  const targetEl = document.getElementById('notifTargetUser');

  if (!titleEl || !messageEl || !priorityEl) {
    toast('Notification form is not available', 'error');
    return;
  }

  const title = titleEl.value.trim();
  const message = messageEl.value.trim();
  const priority = priorityEl.value;
  const targetId = targetEl?.value;

  if (!title) { toast('Please enter a title', 'error'); return; }
  if (!message) { toast('Please enter a message', 'error'); return; }
  if (notifType === 'targeted' && !targetId) { toast('Please select a target user', 'error'); return; }

  const res = await Admin.notify({
    type: notifType, title, message, priority,
    targetUserId: notifType === 'targeted' ? targetId : undefined
  });

  if (res?.success) {
    titleEl.value = '';
    messageEl.value = '';
    const charCountEl = document.getElementById('charCount');
    if (charCountEl) charCountEl.textContent = '0';
    toast('Notification sent!', 'success');
    const nRes = await Admin.notifications();
    _notifs = nRes?.data?.notifications || _notifs;
    renderNotifHistory();
  } else {
    toast(res?.message || 'Failed to send notification', 'error');
  }
}

function renderNotifHistory() {
  const notifs = _notifs;
  const el = document.getElementById('notifHistoryList');
  if (!el) return;

  if (notifs.length === 0) {
    el.innerHTML = '<div class="empty-state"><i class="fa-solid fa-bell-slash"></i><p>No notifications sent yet.</p></div>';
    return;
  }

  el.innerHTML = notifs.map(n => {
    const priorityColors = { normal: 'var(--ink-soft)', info: 'var(--blue)', warning: 'var(--gold)', urgent: 'var(--red)' };
    const target = n.targetUserId ? (escapeHtml(typeof n.targetUserId === 'object' ? n.targetUserId.fullName : '') || 'Unknown') : 'All Users';
    const replies = Array.isArray(n.replies) ? n.replies : [];
    const notifId = n._id || n.id;

    return `
    <div style="padding:14px 20px;border-bottom:1px solid var(--surface-3);">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:4px;">
        <div style="font-size:13px;font-weight:600;color:var(--ink);">${escapeHtml(n.title)}</div>
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="pill ${n.type}">${n.type}</span>
          <button data-delete-notif="${notifId}" title="Delete this notification"
            style="background:none;border:none;color:var(--ink-soft);cursor:pointer;padding:2px;">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
      </div>
      <div style="font-size:12px;color:var(--ink-soft);margin-bottom:6px;">${escapeHtml(n.message)}</div>
      <div style="display:flex;gap:12px;font-size:11px;color:var(--ink-soft);margin-bottom:8px;">
        <span><i class="fa-solid fa-user" style="margin-right:3px;"></i>${target}</span>
        <span><i class="fa-solid fa-clock" style="margin-right:3px;"></i>${fmtTime(n.sentAt)}</span>
        <span style="color:${priorityColors[n.priority]};font-weight:600;text-transform:uppercase;font-size:10px;">${n.priority}</span>
        <span><i class="fa-solid fa-reply" style="margin-right:3px;"></i>${replies.length} repl${replies.length === 1 ? 'y' : 'ies'}</span>
      </div>
      ${replies.length ? `<div style="padding:10px 12px;background:rgba(var(--surface-rgb),0.2);border-radius:10px;margin-bottom:10px;">
        ${replies.map(reply => {
      const author = reply.userId?.fullName || reply.userId?.businessName || 'User';
      return `<div style="margin-bottom:8px;font-size:12px;color:var(--ink);">
            <strong>${escapeHtml(author)}:</strong> ${escapeHtml(reply.message)}<br/>
            <span style="color:var(--ink-soft);font-size:11px;">${fmtTime(reply.createdAt)}</span>
          </div>`;
    }).join('')}
      </div>` : ''}
    </div>`;
  }).join('');
}

async function clearNotifHistory() {
  if (!confirm('Clear all notification history?')) return;
  try {
    await Admin.clearNotifications();
    _notifs = [];
    renderNotifHistory();
    updateNotifDot();
    toast('History cleared', 'info');
  } catch (e) {
    toast('Failed to clear notification history', 'error');
  }
}

async function deleteNotification(id) {
  if (!id) return;
  if (!confirm('Delete this notification?')) return;
  try {
    await Admin.deleteNotification(id);
    _notifs = _notifs.filter(n => (n._id || n.id) !== id);
    renderNotifHistory();
    updateNotifDot();
    toast('Notification deleted', 'info');
  } catch (e) {
    toast('Failed to delete notification', 'error');
  }
}

function openNotifModal(userId) {
  const titleEl = document.getElementById('modalNotifTitle');
  const messageEl = document.getElementById('modalNotifMessage');
  if (titleEl) titleEl.value = '';
  if (messageEl) messageEl.value = '';
  openModal('notifModal');
}

function notifyUser(userId) {
  closeUserDetail();
  showPage('notifications');

  const buttons = document.querySelectorAll('.notif-type-btn');
  if (buttons[1]) selectNotifType('targeted', buttons[1], userId);

  const titleEl = document.getElementById('notifTitle');
  if (titleEl) titleEl.focus();
}

// Sends a notification straight to the backend (Notification collection),
// instead of writing only to this browser's localStorage. Without this, a
// notification "sent" via the user-detail modal never reaches the real
// user — their dashboard reads from the API, not from the admin's own
// local storage.
async function sendModalNotification() {
  const titleEl = document.getElementById('modalNotifTitle');
  const messageEl = document.getElementById('modalNotifMessage');
  const priorityEl = document.getElementById('modalNotifPriority');

  if (!titleEl || !messageEl || !priorityEl) { toast('Notification modal is not available', 'error'); return; }

  const title = titleEl.value.trim();
  const message = messageEl.value.trim();
  const priority = priorityEl.value;

  if (!title || !message) { toast('Fill in all fields', 'error'); return; }

  const userId = currentDetailUserId;
  if (!userId) return;
  const user = knownUser(userId) || { fullName: 'the user' };

  const res = await Admin.notify({
    type: 'targeted',
    title,
    message,
    priority,
    targetUserId: userId
  });

  if (!res?.success) {
    toast(res?.message || 'Failed to send notification', 'error');
    return;
  }

  const nRes = await Admin.notifications();
  _notifs = nRes?.data?.notifications || _notifs;
  renderNotifHistory();

  closeModal('notifModal');
  toast(`Notification sent to ${user.fullName}`, 'success');
}

function updateNotifDot() {
  // dot shown when there are unread notifications
  const dot = document.getElementById('notifDot');
  if (dot) dot.style.display = _notifs.length ? 'block' : 'none';
}

// ═══════════════════════════════════════════════════════
// ACTIVITY LOG
// ═══════════════════════════════════════════════════════
function logItemHTML(item) {
  const icons = { register: 'user-plus', login: 'right-to-bracket', suspend: 'ban', notif: 'bell', delete: 'trash', tx: 'receipt' };
  return `
  <div class="log-item" data-log-id="${item.id || ''}">
    <div class="log-icon ${item.type}"><i class="fa-solid fa-${icons[item.type] || 'circle'}"></i></div>
    <div class="log-body">
      <div class="log-text">${item.text}</div>
      <div class="log-time">${fmtTime(item.time)}</div>
    </div>
    ${item.id ? `
    <button class="log-delete-btn" title="Delete this entry" data-delete-activity="${item.id}">
      <i class="fa-solid fa-xmark"></i>
    </button>` : ''}
  </div>`;
}

function renderActivityLog() {
  let log = _activity.slice();
  const type = document.getElementById('filterLogType').value;
  const date = document.getElementById('filterLogDate').value;

  if (type) log = log.filter(l => l.type === type);
  if (date) log = log.filter(l => l.time.startsWith(date));

  const el = document.getElementById('fullActivityLog');
  el.innerHTML = log.length ? log.map(logItemHTML).join('') :
    '<div class="empty-state"><i class="fa-solid fa-clock-rotate-left"></i><p>No activity found.</p></div>';
}

function clearLogFilters() {
  document.getElementById('filterLogType').value = '';
  document.getElementById('filterLogDate').value = '';
  renderActivityLog();
}

function renderRecentActivityWidget() {
  const log = getActivity().slice(0, 8);
  const logEl = document.getElementById('recentActivityLog');
  if (logEl) {
    logEl.innerHTML = log.length ? log.map(logItemHTML).join('') :
      '<div class="empty-state"><i class="fa-solid fa-clock-rotate-left"></i><p>No activity yet.</p></div>';
  }
}

async function clearActivityLog() {
  if (!confirm('Clear the entire activity log?')) return;
  try {
    await Admin.clearActivity();
    _activity = [];
    try { localStorage.removeItem('admin_activity'); } catch (e) { /* ignore */ }
    renderActivityLog();
    renderRecentActivityWidget();
    toast('Activity log cleared', 'info');
  } catch (e) {
    toast('Failed to clear activity log', 'error');
  }
}

async function deleteActivityItem(id) {
  if (!id) return;
  if (!confirm('Delete this log entry?')) return;
  try {
    await Admin.deleteActivityItem(id);
    _activity = _activity.filter(a => a.id !== id);
    try { localStorage.setItem('admin_activity', JSON.stringify(_activity)); } catch (e) { /* ignore */ }
    renderActivityLog();
    renderRecentActivityWidget();
    toast('Log entry deleted', 'info');
  } catch (e) {
    toast('Failed to delete entry', 'error');
  }
}

// ═══════════════════════════════════════════════════════
// ALL TRANSACTIONS (ADMIN VIEW)
// ═══════════════════════════════════════════════════════
function adminTxFilters() {
  const val = id => document.getElementById(id)?.value || '';
  const f = { type: val('filterTxType'), paymentMethod: val('filterTxMethod'), from: val('filterTxFrom'), to: val('filterTxTo'), search: val('searchTx').trim() };
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v));
}

// Filters, search and paging are done by the server, one page at a time
async function renderAdminTxTable() {
  const tbody = document.getElementById('adminTxBody');
  if (!tbody) return;
  const seq = ++_txSeq;

  const res = await Admin.transactions({ ...adminTxFilters(), page: txPage, limit: PAGE_SIZE });
  if (seq !== _txSeq) return;
  if (!res?.success) { toast(res?.message || 'Could not load transactions', 'error'); return; }

  _txs = res.data.transactions;
  _txTotal = res.data.pagination.total;
  const totalPages = res.data.pagination.totalPages;
  if (txPage > totalPages && totalPages > 0) { txPage = totalPages; return renderAdminTxTable(); }

  if (_txs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><i class="fa-solid fa-receipt"></i><p>No transactions found.</p></div></td></tr>`;
    renderPagination('txPagination', txPage, totalPages, (p) => { txPage = p; renderAdminTxTable(); }, _txTotal);
    return;
  }

  tbody.innerHTML = _txs.map(t => {
    const u = txOwner(t);
    return `
    <tr>
      <td style="font-size:12px;">${fmtDate(t.date)}</td>
      <td>
        <div style="font-weight:600;font-size:13px;">${escapeHtml(u?.fullName) || '—'}</div>
      </td>
      <td style="font-size:12px;color:var(--ink-soft);">${escapeHtml(u?.businessName) || '—'}</td>
      <td><span class="pill ${t.type}">${t.type}</span></td>
      <td style="font-size:12px;">${escapeHtml(t.category) || '—'}</td>
      <td style="font-size:12px;">${cap(t.paymentMethod || t.method || 'cash')}</td>
      <td style="font-weight:700;color:${t.type === 'income' ? 'var(--green)' : 'var(--red)'};">
        ${t.type === 'income' ? '+' : '-'}${fmt(t.amount)}
      </td>
      <td style="font-size:12px;color:var(--ink-soft);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
        ${escapeHtml(t.description || t.desc) || '—'}
      </td>
    </tr>`;
  }).join('');

  renderPagination('txPagination', txPage, totalPages, (p) => { txPage = p; renderAdminTxTable(); }, _txTotal);
}

// One CSV cell: quoted, and neutralised if a spreadsheet could read it as a formula
function csvCell(v) {
  let t = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
}

// Exports everything that matches the filters, fetched a page at a time (up to 20,000 rows)
async function exportTxCSV() {
  const filters = adminTxFilters();
  const rows = [];
  let truncated = false;

  for (let page = 1; page <= 200; page++) {
    const res = await Admin.transactions({ ...filters, page, limit: 100 });
    if (!res?.success) { toast(res?.message || 'Export failed', 'error'); return; }
    rows.push(...res.data.transactions);
    if (page >= res.data.pagination.totalPages) break;
    if (page === 200) truncated = true;
  }
  if (rows.length === 0) { toast('No transactions to export', 'error'); return; }

  const headers = ['Date', 'User', 'Business', 'Type', 'Category', 'Method', 'Amount', 'Description'];
  const lines = rows.map(t => {
    const u = txOwner(t);
    return [String(t.date).slice(0, 10), u?.fullName || '', u?.businessName || '', t.type, t.category || '', t.paymentMethod || t.method || '', t.amount, t.description || t.desc || ''];
  });

  const csv = [headers, ...lines].map(r => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'admin-transactions-' + new Date().toISOString().split('T')[0] + '.csv'; a.click();
  URL.revokeObjectURL(url);
  toast(truncated ? 'CSV exported (first 20,000 rows)' : `CSV exported (${rows.length} rows)`, 'success');
}

// ═══════════════════════════════════════════════════════
// FEEDBACK
// ═══════════════════════════════════════════════════════
// NOTE: Feedback has no backend support at all right now — there's no
// Feedback model, no routes, and no submission UI on the user dashboard.
// getFeedback() always returns [] so this page doesn't crash, but it will
// never show real data until that backend feature is actually built.
const getFeedback = () => [];

function renderFeedback() {
  const feedback = getFeedback();
  const tbody = document.getElementById('feedbackBody');

  if (feedback.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state"><i class="fa-solid fa-comment-slash"></i><p>Feedback isn't wired up to the backend yet.</p></div></td></tr>`;
    return;
  }

  tbody.innerHTML = feedback.map(f => `
    <tr>
      <td style="font-size:12px;">${fmtDate(f.date)}</td>
      <td style="font-weight:600;">${escapeHtml(f.userName) || '—'}</td>
      <td><span class="pill info">${escapeHtml(f.type) || 'general'}</span></td>
      <td style="max-width:240px;font-size:12px;">${escapeHtml(f.message) || '—'}</td>
      <td><span class="pill ${f.status || 'pending'}">${f.status || 'pending'}</span></td>
      <td>
        <div class="action-group">
          <button class="btn btn-green btn-sm" data-action="resolve-feedback" data-feedback-id="${f.id}">Resolve</button>
          <button class="btn btn-red btn-sm" data-action="delete-feedback" data-feedback-id="${f.id}"><i class="fa-solid fa-trash"></i></button>
        </div>
      </td>
    </tr>
  `).join('');
}

function resolveFeedback(id) {
  toast('Feedback isn\'t connected to a backend yet — nothing to resolve', 'info');
}

function deleteFeedback(id) {
  toast('Feedback isn\'t connected to a backend yet — nothing to delete', 'info');
}

function exportFeedbackCSV() {
  toast('No feedback to export — this feature is not wired up yet', 'info');
}

// ═══════════════════════════════════════════════════════
// SETTINGS
// ═══════════════════════════════════════════════════════
async function savePlatformSettings() {
  const settings = {
    platformName: document.getElementById('settingPlatformName').value,
    defaultCurrency: document.getElementById('settingDefaultCurrency').value,
    supportEmail: document.getElementById('settingSupportEmail').value
  };
  const res = await Admin.updateSettings(settings);
  if (res?.success) {
    _settings = { ..._settings, ...settings };
    toast('Platform settings saved', 'success');
  } else {
    toast(res?.message || 'Failed to save settings', 'error');
  }
}

async function saveAdminAccount() {
  const name = document.getElementById('adminNameInput').value.trim();
  const email = document.getElementById('adminEmailInput').value.trim();
  const newPwd = document.getElementById('adminNewPwd').value;
  const curPwd = document.getElementById('adminCurrentPwd').value;

  if (!name) { toast('Name is required', 'error'); return; }
  if (newPwd && newPwd.length < 6) { toast('New password must be at least 6 characters', 'error'); return; }
  if (newPwd && !curPwd) { toast('Enter your current password to change it', 'error'); return; }

  // Build payload
  const payload = { name, email };
  if (newPwd) { payload.currentPassword = curPwd; payload.newPassword = newPwd; }

  // Use Admin update profile endpoint
  const res = await adminRequest('PUT', '/profile', payload);
  if (res?.success) {
    adminSession.name = name;
    adminSession.email = email;
    localStorage.setItem('admin_session', JSON.stringify(adminSession));

    document.getElementById('adminCurrentPwd').value = '';
    document.getElementById('adminNewPwd').value = '';
    document.getElementById('adminName').textContent = name;
    document.getElementById('adminInitials').textContent = name.charAt(0).toUpperCase();

    toast('Admin account updated', 'success');
  } else {
    toast(res?.message || 'Update failed', 'error');
  }
}

// ═══════════════════════════════════════════════════════
// MAINTENANCE
// ═══════════════════════════════════════════════════════
async function renderMaintenance() {
  const res = await Admin.maintenanceStats();
  const stats = res?.data || {};

  document.getElementById('storageSize').textContent = (stats.dbSizeKB || '—') + ' KB';
  document.getElementById('storageBar').style.width = Math.min(stats.dbUsagePct || 0, 100) + '%';

  const counts = stats.counts || {};
  document.getElementById('recordCounts').innerHTML = [
    ['Users', counts.users ?? '—', 'fa-users', 'var(--blue)'],
    ['Transactions', counts.transactions ?? '—', 'fa-receipt', 'var(--gold)'],
    ['Notifications', counts.notifications ?? '—', 'fa-bell', 'var(--primary)'],
    ['Activity Logs', counts.activityLogs ?? '—', 'fa-list', 'var(--text-sec)'],
  ].map(([label, count, icon, color]) => `
    <div style="display:flex;align-items:center;justify-content:space-between;">
      <div style="display:flex;align-items:center;gap:8px;font-size:12.5px;">
        <i class="fa-solid ${icon}" style="color:${color};width:14px;"></i> ${label}
      </div>
      <span style="font-family:var(--heading-font);font-size:14px;font-weight:700;">${count}</span>
    </div>`).join('');
}

// Pulls the real backup payload from the backend (GET /maintenance/export)
// instead of stitching one together from local helper functions that don't
// exist (getBooks/getCats/getFeedback were never defined — calling them
// threw a ReferenceError and the button silently did nothing).
async function exportFullBackup() {
  try {
    const res = await Admin.exportData();
    if (!res?.success) { toast(res?.message || 'Export failed', 'error'); return; }

    const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'sme-admin-backup-' + new Date().toISOString().split('T')[0] + '.json'; a.click();
    URL.revokeObjectURL(url);
    toast('Full backup downloaded', 'success');
    // No logActivity() call here — the backend's exportPlatformData controller
    // already writes its own activity log entry; refreshAllData() on next
    // load will pick it up. Logging it again here would just be a duplicate,
    // local-only entry that gets thrown away on refresh anyway.
  } catch (e) {
    toast('Export failed', 'error');
  }
}

function importBackup() {
  // There is currently no backend endpoint to restore a backup into MongoDB.
  // The old version of this button wrote straight into localStorage (and
  // called several functions — saveUsers, saveTxs, saveNotifs, saveActivity —
  // that don't exist), so it silently failed and never actually restored
  // anything. Being honest about that here instead of pretending to import.
  toast('Restoring from a backup file isn\'t supported yet — this needs a new backend endpoint', 'info');
}

function handleImport(event) {
  // Intentionally not implemented — see importBackup() above. Clear the
  // file input so a re-selected file still fires the change event.
  event.target.value = '';
}

async function clearAllTransactions() {
  if (!confirm('Delete ALL transactions permanently? This cannot be undone.')) return;
  try {
    await Admin.clearTransactions();
    toast('All transactions deleted', 'info');
    await refreshAllData();
    renderMaintenance();
  } catch (e) {
    toast('Failed to clear transactions', 'error');
  }
}

async function deleteAllUsers() {
  if (!confirm('Delete ALL user accounts and all of their data? (Admin accounts will remain)')) return;
  const res = await Admin.deleteAllUsers();
  if (res?.success) {
    toast(`${res.data?.deleted ?? 'All'} users deleted`, 'info');
    await refreshAllData();
    renderMaintenance();
  } else {
    toast(res?.message || 'Failed to delete all users', 'error');
  }
}

async function nuclearReset() {
  const input = prompt('This wipes EVERYTHING. Type "RESET" to confirm:');
  if (input !== 'RESET') { toast('Reset cancelled', 'info'); return; }

  const steps = [Admin.clearTransactions, Admin.deleteAllUsers, Admin.clearNotifications];
  for (const step of steps) {
    const r = await step();
    if (!r?.success) { toast('Reset stopped partway: ' + (r?.message || 'a step failed') + '. Check the data carefully.', 'error'); return; }
  }
  await Admin.clearActivity(); // do this last: it also wipes the log of everything above

  toast('Platform reset complete', 'info');
  await refreshAllData();
  renderOverview();
  renderMaintenance();
}

// ═══════════════════════════════════════════════════════
// PAGINATION
// ═══════════════════════════════════════════════════════
function renderPagination(containerId, currentPage, totalPages, onPageChange, totalItems) {
  const el = document.getElementById(containerId);
  if (!el) return;

  if (totalPages <= 1) { el.innerHTML = ''; return; }

  const start = (currentPage - 1) * PAGE_SIZE + 1;
  const end = Math.min(currentPage * PAGE_SIZE, totalPages * PAGE_SIZE);

  let btns = '';
  for (let i = 1; i <= totalPages; i++) {
    if (totalPages > 7 && i > 2 && i < totalPages - 1 && Math.abs(i - currentPage) > 1) {
      if (i === 3 || i === totalPages - 2) btns += `<span style="padding:0 4px;color:var(--ink-soft)">…</span>`;
      continue;
    }
    btns += `<button class="page-btn ${i === currentPage ? 'active' : ''}" data-page="${i}">${i}</button>`;
  }

  el.innerHTML = `
    <span>Page ${currentPage} of ${totalPages}${totalItems !== undefined ? ' · ' + totalItems + ' total' : ''}</span>
    <div class="page-btns">
      <button class="page-btn" data-page="${Math.max(1, currentPage - 1)}" ${currentPage === 1 ? 'disabled' : ''}>
        <i class="fa-solid fa-chevron-left"></i>
      </button>
      ${btns}
      <button class="page-btn" data-page="${Math.min(totalPages, currentPage + 1)}" ${currentPage === totalPages ? 'disabled' : ''}>
        <i class="fa-solid fa-chevron-right"></i>
      </button>
    </div>`;

  el.querySelectorAll('[data-page]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = Number(btn.dataset.page);
      if (!Number.isFinite(target) || target < 1 || target > totalPages) return;
      onPageChange(target);
    });
  });
}

// ═══════════════════════════════════════════════════════
// PAGE NAVIGATION
// ═══════════════════════════════════════════════════════
const pageTitles = {
  overview: 'Overview', analytics: 'Analytics', users: 'All Users',
  userActivity: 'Activity Log', transactions: 'All Transactions',
  notifications: 'Notifications', feedback: 'Feedback',
  settings: 'Settings', maintenance: 'Maintenance'
};

function showPage(name) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
  document.getElementById('page-' + name).classList.add('active');
  document.getElementById('pageTitle').textContent = pageTitles[name] || name;

  // Mark nav link active
  document.querySelectorAll('.nav-link').forEach(l => {
    const txt = l.textContent.trim();
    if (txt.startsWith(pageTitles[name]?.split(' ')[0] || '_')) l.classList.add('active');
  });

  // Page-specific renders
  if (name === 'overview') renderOverview();
  if (name === 'analytics') renderAnalytics();
  if (name === 'users') { userPage = 1; renderUsersTable(); }
  if (name === 'userActivity') renderActivityLog();
  if (name === 'transactions') { txPage = 1; renderAdminTxTable(); }
  if (name === 'notifications') renderNotifHistory();
  if (name === 'feedback') renderFeedback();
  if (name === 'maintenance') renderMaintenance();

  closeSidebar();
}

function handleGlobalSearch() {
  const q = document.getElementById('globalSearch').value;
  if (q.length > 0) { showPage('users'); document.getElementById('searchUser').value = q; renderUsersTable(); }
}

// ═══════════════════════════════════════════════════════
// SIDEBAR
// ═══════════════════════════════════════════════════════
function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('sidebarOverlay').classList.toggle('open');
}

function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebarOverlay').classList.remove('open');
}

// ═══════════════════════════════════════════════════════
// MODALS
// ═══════════════════════════════════════════════════════
function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

document.querySelectorAll('.modal-overlay').forEach(o => {
  o.addEventListener('click', e => { if (e.target === o) o.classList.remove('open'); });
});

// ═══════════════════════════════════════════════════════
// TOAST
// ═══════════════════════════════════════════════════════
function toast(msg, type = 'success') {
  const container = document.getElementById('toast-container');
  const div = document.createElement('div');
  div.className = 'toast ' + type;
  const icons = { success: 'circle-check', error: 'circle-xmark', info: 'circle-info', warning: 'triangle-exclamation' };
  div.innerHTML = `<i class="fa-solid fa-${icons[type] || 'circle-info'}"></i> ${escapeHtml(msg)}`;
  container.appendChild(div);
  setTimeout(() => { div.style.opacity = '0'; div.style.transition = 'opacity 0.3s'; setTimeout(() => div.remove(), 300); }, 3000);
}

// ═══════════════════════════════════════════════════════
// AUTH
// ═══════════════════════════════════════════════════════
function adminLogout() {
  if (!confirm('Sign out of Admin Panel?')) return;
  Admin.logout();
}

// ═══════════════════════════════════════════════════════
// START
// ═══════════════════════════════════════════════════════
init();