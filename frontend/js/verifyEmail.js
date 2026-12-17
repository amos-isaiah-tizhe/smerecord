(async () => {
  const msg = document.getElementById('msg');
  const token = new URLSearchParams(location.search).get('token');
  if (!token) { msg.textContent = 'This verification link is incomplete.'; return; }
  try {
    const res = await fetch('/api/auth/verify-email/' + encodeURIComponent(token));
    msg.textContent = (await res.json()).message;
  } catch (e) {
    msg.textContent = 'Could not verify right now. Please open the link again.';
  }
})();
