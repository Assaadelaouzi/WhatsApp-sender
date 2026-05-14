const express = require('express');
const path = require('path');
const router = express.Router();
const { authenticateToken, redirectIfAuthenticated, optionalAuth } = require('../middleware/auth');

router.get('/login', redirectIfAuthenticated, (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'login.html'));
});

router.get('/register', redirectIfAuthenticated, (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'register.html'));
});

router.get('/dashboard', authenticateToken, (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

router.get('/', redirectIfAuthenticated, (req, res) => {
  res.redirect('/login');
});

module.exports = router;
