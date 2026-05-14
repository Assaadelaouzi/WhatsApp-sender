const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { authenticateToken, redirectIfAuthenticated } = require('../middleware/auth');
const { authLimiter, refreshLimiter } = require('../middleware/rateLimiter');

router.post('/register', authLimiter, redirectIfAuthenticated, authController.register);
router.post('/login', authLimiter, redirectIfAuthenticated, authController.login);
router.post('/refresh', refreshLimiter, authController.refresh);
router.post('/logout', authenticateToken, authController.logout);
router.post('/logout-all', authenticateToken, authController.logoutAll);
router.get('/me', authenticateToken, authController.me);

module.exports = router;
