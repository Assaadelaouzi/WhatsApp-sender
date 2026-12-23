const { verifyAccessToken, verifyRefreshToken, rotateRefreshToken, generateAccessToken, revokeRefreshToken, REFRESH_EXPIRES_MS } = require('../services/tokenService');
const db = require('../database/dbService');

const ROLES_HIERARCHY = { super_admin: 3, admin: 2, manager: 1, user: 0 };

function _extractToken(req) {
  let token = req.cookies?.accessToken;
  if (!token && req.headers.authorization) {
    const parts = req.headers.authorization.split(' ');
    if (parts[0] === 'Bearer' && parts[1]) token = parts[1];
  }
  return token;
}

function _isApiRequest(req) {
  const path = req.originalUrl || req.url;
  return req.xhr || path.startsWith('/api/') || req.path.startsWith('/api/') || req.headers.accept?.includes('json');
}

function _respond(req, res, statusCode, data) {
  if (_isApiRequest(req)) {
    return res.status(statusCode).json(data);
  }
  if (statusCode === 401) return res.redirect('/login');
  if (statusCode === 403) return res.redirect('/403');
  return res.redirect('/login');
}

function authenticateToken(req, res, next) {
  const token = _extractToken(req);
  if (!token) return _respond(req, res, 401, { success: false, error: 'Authentication required' });

  try {
    const decoded = verifyAccessToken(token);
    const user = db.findById('users', decoded.userId);
    if (!user) return _respond(req, res, 401, { success: false, error: 'User not found' });
    if (user.suspended) return _respond(req, res, 403, { success: false, error: 'Account suspended' });

    // Role comes from the database, not the token, so a demoted user loses
    // access immediately instead of when the token expires.
    req.user = { userId: user.id, email: user.email, role: user.role || 'user' };
    req.userRecord = user;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return _handleExpiredToken(req, res, next);
    }
    return _respond(req, res, 401, { success: false, error: 'Invalid token' });
  }
}

function _handleExpiredToken(req, res, next) {
  const refreshToken = req.cookies?.refreshToken;
  if (!refreshToken) return _respond(req, res, 401, { success: false, error: 'Token expired. Please login again.' });

  try {
    const { user } = verifyRefreshToken(refreshToken);
    if (user.suspended) {
      revokeRefreshToken(user.id);
      return _respond(req, res, 403, { success: false, error: 'Account suspended' });
    }

    const newRefreshToken = rotateRefreshToken(user);
    const newAccessToken = generateAccessToken(user);

    const cookieOpts = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' };
    res.cookie('accessToken', newAccessToken, { ...cookieOpts, maxAge: 15 * 60 * 1000 });
    res.cookie('refreshToken', newRefreshToken, { ...cookieOpts, maxAge: REFRESH_EXPIRES_MS });
    res.cookie('userId', user.id, { ...cookieOpts, httpOnly: false, maxAge: REFRESH_EXPIRES_MS });
    res.cookie('userName', user.name, { ...cookieOpts, httpOnly: false, maxAge: REFRESH_EXPIRES_MS });

    req.user = { userId: user.id, email: user.email, role: user.role };
    req.userRecord = user;
    req.tokenRefreshed = true;
    next();
  } catch (refreshErr) {
    return _respond(req, res, 401, { success: false, error: 'Session expired. Please login again.' });
  }
}

function optionalAuth(req, res, next) {
  const token = _extractToken(req);
  if (token) {
    try {
      const decoded = verifyAccessToken(token);
      const user = db.findById('users', decoded.userId);
      if (user && !user.suspended) {
        req.user = { userId: user.id, email: user.email, role: user.role || 'user' };
        req.userRecord = user;
      }
    } catch {}
  }
  next();
}

function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return _respond(req, res, 401, { success: false, error: 'Authentication required' });

    const userRole = req.user.role || 'user';
    const userLevel = ROLES_HIERARCHY[userRole] ?? -1;

    const hasAccess = allowedRoles.some(role => {
      const allowedLevel = ROLES_HIERARCHY[role] ?? -1;
      return userLevel >= allowedLevel;
    });

    if (!hasAccess) return _respond(req, res, 403, { success: false, error: 'Insufficient permissions' });
    next();
  };
}

function redirectIfAuthenticated(req, res, next) {
  const token = _extractToken(req);
  if (token) {
    try {
      verifyAccessToken(token);
      return res.redirect('/dashboard');
    } catch {}
  }
  const refreshToken = req.cookies?.refreshToken;
  if (refreshToken) {
    try {
      const { user } = verifyRefreshToken(refreshToken);
      if (user && !user.suspended) return res.redirect('/dashboard');
    } catch {}
  }
  next();
}

function verifyRefreshTokenMiddleware(req, res, next) {
  const token = req.body?.refreshToken || req.cookies?.refreshToken || req.headers['x-refresh-token'];
  if (!token) return res.status(400).json({ success: false, error: 'Refresh token required' });

  try {
    const { user } = verifyRefreshToken(token);
    req.user = { userId: user.id, email: user.email, role: user.role };
    req.userRecord = user;
    req.refreshToken = token;
    next();
  } catch (err) {
    return res.status(401).json({ success: false, error: 'Invalid or expired refresh token' });
  }
}

function requireNotSuspended(req, res, next) {
  if (req.userRecord?.suspended) {
    return _respond(req, res, 403, { success: false, error: 'Account suspended' });
  }
  next();
}

module.exports = {
  authenticateToken,
  optionalAuth,
  authorizeRoles,
  redirectIfAuthenticated,
  verifyRefreshToken: verifyRefreshTokenMiddleware,
  requireNotSuspended
};
