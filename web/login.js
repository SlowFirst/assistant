// 登录页：用令牌换 cookie。
const form = document.getElementById('login-form');
const input = document.getElementById('token');
const button = document.getElementById('submit');
const error = document.getElementById('error');
const show = document.getElementById('show');

show?.addEventListener('change', () => {
  input.type = show.checked ? 'text' : 'password';
});

// 已经登录过就直接进主界面
try {
  const me = await fetch('/api/me');
  if (me.ok) location.replace('/');
} catch {
  /* 忽略 */
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const token = input.value.trim();
  if (!token) return;

  button.disabled = true;
  button.textContent = '验证中…';
  error.hidden = true;

  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });

    if (res.ok) {
      location.replace('/');
      return;
    }

    const payload = await res.json().catch(() => ({}));
    throw new Error(payload.error ?? `HTTP ${res.status}`);
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
    input.select();
  } finally {
    button.disabled = false;
    button.textContent = '进入';
  }
});
