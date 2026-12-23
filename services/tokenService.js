const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const db = require('../database/dbService');

const ACCESS_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const REFRESH_SECRET = process.env.REFRESH_SECRET || crypto.randomBytes(32).toString('hex');

const ACCESS_EXPIRES = '15m';
const REFRESH_EXPIRES = '7d';
const REFRESH_EXPIRES_MS = 7 * 24 * 60 * 60 * 1000;

if (!process.env.JWT_SECRET) {
  console.warn('[WARN] JWT_SECRET not set. Using auto-generated key. Sessions invalidated on restart.');
}
if (!process.env.REFRESH_SECRET) {
  console.warn('[WARN] REFRESH_SECRET not set. Using auto-generated key. Refresh tokens invalidated on restart.');
}

function generateAccessToken(user) {
  return jwt.sign(
    { userId: user.id, email: user.email, role: user.role || 'user' },
    ACCESS_SECRET,
    { expiresIn: ACCESS_EXPIRES, algorithm: 'HS256' }
  );
}

function generateRefreshToken(user) {
  const token = jwt.sign(
    { userId: user.id, tokenVersion: user.tokenVersion || 0 },
    REFRESH_SECRET,
    { expiresIn: REFRESH_EXPIRES, algorithm: 'HS256' }
  );
  db.update('users', user.id, { refreshToken: token });
  return token;
}

function verifyAccessToken(token) {
  return jwt.verify(token, ACCESS_SECRET, { algorithms: ['HS256'] });
}

function verifyRefreshToken(token) {
  const decoded = jwt.verify(token, REFRESH_SECRET, { algorithms: ['HS256'] });
  const user = db.findById('users', decoded.userId);
  if (!user || user.refreshToken !== token) {
    throw new Error('Refresh token not valid or has been rotated');
  }
  return { valid: true, user };
}

function rotateRefreshToken(user) {
  db.update('users', user.id, { tokenVersion: (user.tokenVersion || 0) + 1 });
  const updatedUser = db.findById('users', user.id);
  const newRefreshToken = generateRefreshToken(updatedUser);
  return newRefreshToken;
}

function revokeRefreshToken(userId) {
  db.update('users', userId, { refreshToken: null });
}

module.exports = {
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  rotateRefreshToken,
  revokeRefreshToken,
  ACCESS_SECRET,
  REFRESH_SECRET,
  ACCESS_EXPIRES,
  REFRESH_EXPIRES_MS
};
