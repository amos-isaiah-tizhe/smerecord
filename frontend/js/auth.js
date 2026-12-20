// Cloudflare tunsetile integration for login and registration forms

let loginTurnstileToken = '';
let registerTurnstileToken = '';

window.onLoginTurnstile = (t) => { loginTurnstileToken = t; };
window.onRegisterTurnstile = (t) => { registerTurnstileToken = t; };

// ──────────────────────────────────────────────
// TAB SWITCHING
// ──────────────────────────────────────────────
function switchTab(tab) {
  // Hide all panels
  document.querySelectorAll('.form-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  hideAlert();

  if (tab === 'login') {
    document.getElementById('loginPanel').classList.add('active');
    document.querySelectorAll('.tab-btn')[0].classList.add('active');
  } else {
    document.getElementById('registerPanel').classList.add('active');
    document.querySelectorAll('.tab-btn')[1].classList.add('active');
  }
}

// ──────────────────────────────────────────────
// SHOW / HIDE PASSWORD
// ──────────────────────────────────────────────
function togglePwd(inputId, btn) {
  const input = document.getElementById(inputId);
  const icon = btn.querySelector('i');

  if (input.type === 'password') {
    input.type = 'text';
    icon.classList.replace('fa-eye', 'fa-eye-slash');
  } else {
    input.type = 'password';
    icon.classList.replace('fa-eye-slash', 'fa-eye');
  }
}

// ──────────────────────────────────────────────
// ALERTS
// ──────────────────────────────────────────────
function showAlert(msg, type = 'error') {
  const box = document.getElementById('authAlert');
  if (!box) return;
  box.textContent = msg;
  box.className = 'alert ' + type;
  box.style.display = 'block';
}

function hideAlert() {
  const box = document.getElementById('authAlert');
  if (!box) return;
}

// ──────────────────────────────────────────────
// LOGIN HANDLER
// This sends a request to the backend API.
// For now it checks localStorage (demo mode).
// ──────────────────────────────────────────────
async function handleLogin() {
  const businessEl = document.getElementById('loginBusiness');
  const passwordEl = document.getElementById('loginPassword');
  const btn = document.getElementById('loginBtn');

  if (!businessEl || !passwordEl || !btn) return;

  const business = businessEl.value.trim();
  const password = passwordEl.value;

  hideAlert();

  // Normal form validation
  if (!business || !password) {
    showAlert('Please fill in all fields.');
    return;
  }

  // Turnstile validation
  // On localhost Turnstile never fires its callback (error 300010 — site key
  // not valid for localhost), so loginTurnstileToken stays empty and the form
  // would block forever. Skip the guard in dev; production always enforces it.
  const _isDev = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  if (!loginTurnstileToken && !_isDev) {
    showAlert('Please complete the bot check.');
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Signing in...';

  try {

    const res = await Auth.login({
      businessName: business,
      password,
      turnstileToken: loginTurnstileToken,
    });

    if (res && res.success) {

      setToken(res.data.token);
      setSession(res.data.user);

      window.location.href = 'dashboard.html';

    } else {

      showAlert(res?.message || 'Invalid business name or password.');

      if (res?.code === 'EMAIL_NOT_VERIFIED') {
        const alertBox = document.getElementById('authAlert');
        const link = document.createElement('button');
        link.type = 'button';
        link.textContent = 'Resend verification email';
        link.style.cssText = 'display:block;margin-top:8px;background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit;';
        link.addEventListener('click', async () => {
          link.disabled = true;
          const r = await Auth.resendVerification({ businessName: business, password });
          showAlert(r?.message || 'Could not send the email. Please try again.');
        });
        alertBox.appendChild(link);
      }

      // Reset Turnstile
      turnstile.reset();
      loginTurnstileToken = '';
    }

  } catch (err) {

    showAlert('Something went wrong. Please try again.');

    // Reset Turnstile
    turnstile.reset();
    loginTurnstileToken = '';

  } finally {

    btn.disabled = false;
    btn.innerHTML = 'Sign In';
  }
}
// ──────────────────────────────────────────────
// REGISTER HANDLER
// ──────────────────────────────────────────────
async function handleRegister() {
  const fullNameEl = document.getElementById('regName');
  const businessNameEl = document.getElementById('regBusiness');
  const emailEl = document.getElementById('regEmail');
  const passwordEl = document.getElementById('regPassword');
  const confirmEl = document.getElementById('regConfirm');
  const btn = document.getElementById('registerBtn');

  if (!fullNameEl || !businessNameEl || !emailEl || !passwordEl || !confirmEl || !btn) return;

  const fullName = fullNameEl.value.trim();
  const businessName = businessNameEl.value.trim();
  const email = emailEl.value.trim();
  const password = passwordEl.value;
  const confirm = confirmEl.value;

  hideAlert();

  if (!fullName || !businessName || !email || !password || !confirm) {
    showAlert('Please fill in all fields.');
    return;
  }

  if (!email.includes('@')) {
    showAlert('Please enter a valid email address.');
    return;
  }

  if (password.length < 6) {
    showAlert('Password must be at least 6 characters.');
    return;
  }

  if (password !== confirm) {
    showAlert('Passwords do not match.');
    return;
  }

  // ── TURNSTILE CHECK ──
  // Same localhost bypass as handleLogin — see comment there.
  const _isDev = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  if (!registerTurnstileToken && !_isDev) {
    showAlert('Please complete the bot check.');
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Creating account...';

  try {

    // ── REAL API CALL ──
    const res = await Auth.register({
      fullName,
      businessName,
      email,
      password,
      turnstileToken: registerTurnstileToken,
    });

    if (res && res.success && res.data.token) {

      // Local development only: the server skips email verification there
      setToken(res.data.token);
      setSession(res.data.user);
      window.location.href = 'dashboard.html';

    } else if (res && res.success) {

      // Live site: no login yet, the account opens after the email link is clicked
      lastRegistration = { businessName, password };
      showRegisterDone(res.message, res.data.emailSent);

    } else {

      showAlert(res?.message || 'Registration failed. Please try again.');
      if (res?.code === 'BUSINESS_NAME_TAKEN') renderBusinessHint(false, res.message, res.suggestions);
      if (res?.code === 'EMAIL_INVALID') renderEmailHint(false, res.message, res.suggestion);

      // Reset Turnstile
      turnstile.reset();
      registerTurnstileToken = '';

      // Reset Turnstile
      turnstile.reset();
      registerTurnstileToken = '';
    }

  } catch (err) {

    showAlert('Something went wrong. Please try again.');

    // Reset Turnstile
    turnstile.reset();
    registerTurnstileToken = '';

  } finally {

    btn.disabled = false;
    btn.innerHTML = 'Create Account';
  }
}

// ──────────────────────────────────────────────
// LIVE CHECKS ON THE REGISTER FORM
// ──────────────────────────────────────────────
let lastRegistration = null;       // kept only in memory, only until the page is left
let bizTimer = null, emailTimer = null, bizSeq = 0, emailSeq = 0;

function renderBusinessHint(ok, message, suggestions) {
  const box = document.getElementById('bizHint');
  if (!box) return;
  box.className = 'field-hint ' + (ok ? 'ok' : 'bad');
  box.textContent = message || '';
  if (!ok && suggestions && suggestions.length) {
    box.append(' Try one of these:');
    const chips = document.createElement('div');
    chips.className = 'chips';
    suggestions.forEach(s => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'chip'; b.textContent = s;
      b.addEventListener('click', () => {
        document.getElementById('regBusiness').value = s;
        checkBusinessName();
      });
      chips.appendChild(b);
    });
    box.appendChild(chips);
  }
}

function renderEmailHint(ok, message, suggestion) {
  const box = document.getElementById('emailHint');
  if (!box) return;
  box.className = 'field-hint ' + (ok ? 'ok' : 'bad');
  box.textContent = message || '';
  if (!ok && suggestion) {
    const chips = document.createElement('div');
    chips.className = 'chips';
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.textContent = 'Use ' + suggestion;
    b.addEventListener('click', () => {
      document.getElementById('regEmail').value = suggestion;
      checkEmailAddress();
    });
    chips.appendChild(b);
    box.appendChild(chips);
  }
}

async function checkBusinessName() {
  const name = document.getElementById('regBusiness').value.trim();
  const box = document.getElementById('bizHint');
  if (name.length < 2) { box.textContent = ''; box.className = 'field-hint'; return; }
  const seq = ++bizSeq;
  const res = await Auth.checkBusiness(name);
  if (seq !== bizSeq || !res?.success) return;       // an older answer, or the check failed (the server checks again on submit)
  renderBusinessHint(res.data.available, res.data.message, res.data.suggestions);
}

async function checkEmailAddress() {
  const email = document.getElementById('regEmail').value.trim();
  const box = document.getElementById('emailHint');
  if (!email.includes('@')) { box.textContent = ''; box.className = 'field-hint'; return; }
  const seq = ++emailSeq;
  const res = await Auth.checkEmail(email);
  if (seq !== emailSeq || !res?.success) return;
  if (res.data.valid) { box.textContent = ''; box.className = 'field-hint'; }
  else renderEmailHint(false, res.data.message, res.data.suggestion);
}

function showRegisterDone(message, emailSent) {
  document.querySelectorAll('.form-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('regDoneMsg').textContent = message || 'Check your email to verify your account.';
  document.getElementById('registerDonePanel').classList.add('active');
  hideAlert();
}

async function handleResend() {
  const btn = document.getElementById('resendBtn');
  if (!lastRegistration) { switchTab('login'); showAlert('Enter your details and sign in to get a new link.', 'error'); return; }
  btn.disabled = true;
  const r = await Auth.resendVerification(lastRegistration);
  document.getElementById('regDoneMsg').textContent = r?.message || 'Could not send the email. Please try again.';
  setTimeout(() => { btn.disabled = false; }, 30000);        // one resend every 30 seconds
}

// ── If already logged in, skip to dashboard ──
if (getToken()) {
  window.location.href = 'dashboard.html';
}
// Allow Enter key to submit login
document.addEventListener('keydown', function (e) {
  if (e.key === 'Enter') {
    const loginPanel = document.getElementById('loginPanel');
    const registerPanel = document.getElementById('registerPanel');
    const loginActive = loginPanel?.classList.contains('active');
    if (loginActive) handleLogin();
    else if (registerPanel?.classList.contains('active')) handleRegister();
  }
});

// Attach handlers for elements changed to data-attributes
function attachAuthHandlers() {
  document.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('[data-toggle-pwd]').forEach(btn => {
    btn.addEventListener('click', () => togglePwd(btn.dataset.togglePwd, btn));
  });

  document.getElementById('loginBtn')?.addEventListener('click', handleLogin);
  document.getElementById('registerBtn')?.addEventListener('click', handleRegister);

  document.getElementById('regBusiness')?.addEventListener('input', () => { clearTimeout(bizTimer); bizTimer = setTimeout(checkBusinessName, 500); });
  document.getElementById('regEmail')?.addEventListener('blur', checkEmailAddress);
  document.getElementById('resendBtn')?.addEventListener('click', handleResend);
  document.getElementById('backToLoginBtn')?.addEventListener('click', () => { lastRegistration = null; switchTab('login'); });
}

attachAuthHandlers();