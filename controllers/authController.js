const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');
const db = require('../database/dbService');
const { generateAccessToken, generateRefreshToken, verifyRefreshToken, rotateRefreshToken, revokeRefreshToken, REFRESH_EXPIRES_MS } = require('../services/tokenService');
const logger = require('../services/logger');

const SALT_ROUNDS = 12;

function _cookieOpts(maxAge, httpOnly = true) {
  return {
    httpOnly,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge
  };
}

function _setAuthCookies(res, user, accessToken, refreshToken) {
  res.cookie('accessToken', accessToken, _cookieOpts(15 * 60 * 1000));
  res.cookie('refreshToken', refreshToken, _cookieOpts(REFRESH_EXPIRES_MS));
  res.cookie('userId', user.id, _cookieOpts(REFRESH_EXPIRES_MS, false));
  res.cookie('userName', user.name, _cookieOpts(REFRESH_EXPIRES_MS, false));
}

function _createUserStorage(userId) {
  for (const dir of ['storage/uploads', 'storage/reports', 'sessions']) {
    const p = path.join(__dirname, '..', dir, userId);
    if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
  }
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN = 8;
const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{8,}$/;

function _validatePassword(password) {
  const errors = [];
  if (password.length < PASSWORD_MIN) errors.push(`Password must be at least ${PASSWORD_MIN} characters`);
  if (!/[a-z]/.test(password)) errors.push('Password must contain a lowercase letter');
  if (!/[A-Z]/.test(password)) errors.push('Password must contain an uppercase letter');
  if (!/\d/.test(password)) errors.push('Password must contain a number');
  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) errors.push('Password must contain a special character');
  return errors;
}

exports.register = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string' || !name.trim() || !email || !password) {
      return res.status(400).json({ success: false, message: 'Name, email, and password are required', error: 'Missing required fields' });
    }

    if (name.trim().length > 100 || email.length > 254 || password.length > 128) {
      return res.status(400).json({ success: false, message: 'Name, email or password is too long', error: 'Invalid input' });
    }

    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({ success: false, message: 'Invalid email format', error: 'Invalid email' });
    }

    const pwErrors = _validatePassword(password);
    if (pwErrors.length > 0) {
      return res.status(400).json({ success: false, message: pwErrors[0], error: pwErrors[0] });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const existing = db.findWhere('users', u => u.email === normalizedEmail);
    if (existing.length > 0) {
      return res.status(409).json({ success: false, message: 'Email already registered', error: 'Email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
    const user = {
      id: uuidv4(),
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      role: 'user',
      refreshToken: null,
      tokenVersion: 0,
      suspended: false,
      createdAt: new Date().toISOString(),
      lastLogin: null
    };

    db.insert('users', user);
    _createUserStorage(user.id);

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    _setAuthCookies(res, user, accessToken, refreshToken);

    logger.info(`User registered: ${user.email}`);

    res.json({ success: true, message: 'Registration successful', data: { id: user.id, name: user.name, email: user.email } });
  } catch (err) {
    logger.error(`Register error: ${err.message}`);
    res.status(500).json({ success: false, message: 'Registration failed', error: 'Internal server error' });
  }
};

exports.login = async (req, res) => {
  try {
    const { email, password, rememberMe } = req.body;

    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password || email.length > 254 || password.length > 128) {
      return res.status(400).json({ success: false, message: 'Email and password are required', error: 'Missing credentials' });
    }

    const users = db.findWhere('users', u => u.email === email.toLowerCase().trim());
    if (users.length === 0) {
      logger.warn(`Login failed: unknown email ${email}`);
      return res.status(401).json({ success: false, message: 'Invalid email or password', error: 'Invalid credentials' });
    }

    const user = users[0];
    if (user.suspended) {
      logger.warn(`Login blocked: suspended account ${email}`);
      return res.status(403).json({ success: false, message: 'Account suspended', error: 'Account suspended' });
    }

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      logger.warn(`Login failed: wrong password for ${email}`);
      return res.status(401).json({ success: false, message: 'Invalid email or password', error: 'Invalid credentials' });
    }

    db.update('users', user.id, { lastLogin: new Date().toISOString() });
    _createUserStorage(user.id);

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    _setAuthCookies(res, user, accessToken, refreshToken);

    logger.info(`User logged in: ${user.email}`);

    res.json({
      success: true,
      message: 'Login successful',
      data: { id: user.id, name: user.name, email: user.email, role: user.role }
    });
  } catch (err) {
    logger.error(`Login error: ${err.message}`);
    res.status(500).json({ success: false, message: 'Login failed', error: 'Internal server error' });
  }
};

exports.refresh = (req, res) => {
  const token = req.cookies?.refreshToken || req.body?.refreshToken || req.headers['x-refresh-token'];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Refresh token required', error: 'No refresh token' });
  }

  try {
    const { user } = verifyRefreshToken(token);
    if (user.suspended) {
      revokeRefreshToken(user.id);
      return res.status(403).json({ success: false, message: 'Account suspended', error: 'Account suspended' });
    }

    const newRefreshToken = rotateRefreshToken(user);
    const newAccessToken = generateAccessToken(user);
    _setAuthCookies(res, user, newAccessToken, newRefreshToken);

    res.json({ success: true, message: 'Token refreshed', data: { id: user.id, name: user.name, email: user.email, role: user.role } });
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Invalid or expired refresh token', error: 'Refresh token invalid' });
  }
};

exports.logout = (req, res) => {
  const userId = req.user?.userId || req.cookies?.userId;
  if (userId) revokeRefreshToken(userId);

  res.clearCookie('accessToken', { path: '/' });
  res.clearCookie('refreshToken', { path: '/' });
  res.clearCookie('userId', { path: '/' });
  res.clearCookie('userName', { path: '/' });

  res.json({ success: true, message: 'Logged out successfully' });
};

exports.logoutAll = (req, res) => {
  const userId = req.user?.userId;
  if (userId) {
    db.update('users', userId, { refreshToken: null, tokenVersion: (db.findById('users', userId)?.tokenVersion || 0) + 1 });
  }

  res.clearCookie('accessToken', { path: '/' });
  res.clearCookie('refreshToken', { path: '/' });
  res.clearCookie('userId', { path: '/' });
  res.clearCookie('userName', { path: '/' });

  res.json({ success: true, message: 'Logged out from all devices' });
};

exports.me = (req, res) => {
  const user = db.findById('users', req.user.userId);
  if (!user) return res.status(404).json({ success: false, message: 'User not found', error: 'Not found' });

  res.json({
    success: true,
    data: {
      id: user.id, name: user.name, email: user.email, role: user.role,
      suspended: !!user.suspended, createdAt: user.createdAt, lastLogin: user.lastLogin
    }
  });
};
