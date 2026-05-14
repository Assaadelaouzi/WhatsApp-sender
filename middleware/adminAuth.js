const { authenticateToken, authorizeRoles } = require('./auth');

const superAdminMiddleware = [authenticateToken, authorizeRoles('super_admin')];
const adminOrSuperMiddleware = [authenticateToken, authorizeRoles('admin', 'super_admin')];

module.exports = { superAdminMiddleware, adminOrSuperMiddleware };
