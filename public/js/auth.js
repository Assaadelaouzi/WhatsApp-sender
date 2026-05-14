const Auth = (() => {
  let _refreshPromise = null;

  function getCookie(name) {
    const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
    return match ? decodeURIComponent(match[2]) : null;
  }

  function clearCookie(name) {
    document.cookie = name + '=; Path=/; Expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax';
  }

  async function request(url, options = {}) {
    const config = {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...options.headers },
      ...options
    };

    if (config.body && typeof config.body === 'object' && !(config.body instanceof FormData)) {
      config.body = JSON.stringify(config.body);
    }

    if (config.body instanceof FormData) {
      delete config.headers['Content-Type'];
    }

    let res = await fetch(url, config);

    if (res.status === 401 && !url.includes('/auth/login') && !url.includes('/auth/register')) {
      const refreshed = await _attemptRefresh();
      if (refreshed) {
        res = await fetch(url, config);
      } else {
        _redirectToLogin();
        throw new Error('Unauthorized');
      }
    }

    if (res.status === 403) {
      window.location.href = '/403';
      throw new Error('Forbidden');
    }

    return res.json();
  }

  async function _attemptRefresh() {
    if (_refreshPromise) return _refreshPromise;

    _refreshPromise = fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }
    }).then(async (res) => {
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          _updateUserUI(data.data);
          return true;
        }
      }
      _clearAuthState();
      return false;
    }).catch(() => {
      _clearAuthState();
      return false;
    }).finally(() => {
      _refreshPromise = null;
    });

    return _refreshPromise;
  }

  function _updateUserUI(user) {
    const nameEl = document.getElementById('userName');
    const emailEl = document.getElementById('userEmail');
    const avatarEl = document.getElementById('userAvatar');
    if (nameEl) nameEl.textContent = user.name;
    if (emailEl) emailEl.textContent = user.email;
    if (avatarEl) avatarEl.textContent = user.name.charAt(0).toUpperCase();
  }

  function _clearAuthState() {
    clearCookie('accessToken');
    clearCookie('refreshToken');
    clearCookie('userId');
    clearCookie('userName');
  }

  function _redirectToLogin() {
    _clearAuthState();
    window.location.href = '/login';
  }

  async function checkAuth() {
    try {
      const data = await request('/api/auth/me');
      if (data.success) {
        _updateUserUI(data.data);
        return data.data;
      }
      _redirectToLogin();
      return null;
    } catch {
      _redirectToLogin();
      return null;
    }
  }

  async function login(email, password, rememberMe = false) {
    const data = await request('/api/auth/login', {
      method: 'POST',
      body: { email, password, rememberMe }
    });

    if (data.success) {
      window.location.href = '/dashboard';
    }

    return data;
  }

  async function register(name, email, password) {
    return request('/api/auth/register', {
      method: 'POST',
      body: { name, email, password }
    });
  }

  async function logout() {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } catch {}
    _redirectToLogin();
  }

  async function logoutAll() {
    try {
      await request('/api/auth/logout-all', { method: 'POST' });
    } catch {}
    _redirectToLogin();
  }

  async function getUser() {
    const data = await request('/api/auth/me');
    return data.success ? data.data : null;
  }

  return {
    request,
    checkAuth,
    login,
    register,
    logout,
    logoutAll,
    getUser,
    getCookie,
    redirectToLogin: _redirectToLogin
  };
})();

window.req = Auth.request.bind(Auth);
