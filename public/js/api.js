// Cliente HTTP para a API do VeloPDV

const TOKEN_KEY = 'velopdv_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function api(path, options = {}) {
  const token = getToken();
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options = { ...options, body: JSON.stringify(options.body) };
  }

  const res = await fetch(path, { ...options, headers });
  const contentType = res.headers.get('content-type') || '';
  if (res.status === 401 && path !== '/api/auth/login') {
    setToken('');
    window.dispatchEvent(new CustomEvent('velopdv:unauthorized'));
    const data = contentType.includes('json') ? await res.json() : {};
    throw new Error(data.error || 'Sessão expirada.');
  }
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    if (contentType.includes('json')) {
      const data = await res.json();
      msg = data.error || msg;
    } else {
      msg = await res.text();
    }
    throw new Error(msg);
  }
  if (contentType.includes('json')) return res.json();
  return res.text();
}

export async function downloadWithAuth(path, fallbackFilename) {
  const res = await fetch(path, {
    headers: { Authorization: `Bearer ${getToken()}` }
  });
  if (!res.ok) throw new Error('Falha ao baixar arquivo.');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
