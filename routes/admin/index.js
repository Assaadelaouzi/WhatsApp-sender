const express = require('express');
const router = express.Router();
const path = require('path');
const { superAdminMiddleware } = require('../../middleware/adminAuth');
const adminController = require('../../controllers/admin/adminController');

router.get('/', superAdminMiddleware, (req, res) => {
  res.sendFile(path.join(__dirname, '..', '..', 'public', 'admin.html'));
});

router.get('/api/stats', superAdminMiddleware, adminController.getStats);
router.get('/api/users', superAdminMiddleware, adminController.getUsers);
router.get('/api/users/:id', superAdminMiddleware, adminController.getUser);
router.post('/api/users', superAdminMiddleware, adminController.createUser);
router.put('/api/users/:id', superAdminMiddleware, adminController.updateUser);
router.delete('/api/users/:id', superAdminMiddleware, adminController.deleteUser);
router.patch('/api/users/:id/suspend', superAdminMiddleware, adminController.suspendUser);
router.post('/api/users/:id/reset-password', superAdminMiddleware, adminController.resetPassword);

router.get('/api/campaigns', superAdminMiddleware, adminController.getCampaigns);
router.get('/api/campaigns/active', superAdminMiddleware, adminController.getActiveCampaigns);

router.get('/api/uploads', superAdminMiddleware, adminController.getUploads);
router.delete('/api/uploads/:id', superAdminMiddleware, adminController.deleteUpload);
router.get('/api/uploads/:id/download', superAdminMiddleware, adminController.downloadUpload);
router.get('/api/uploads/:id/contacts', superAdminMiddleware, adminController.getUploadContacts);

router.get('/api/reports', superAdminMiddleware, adminController.getReports);
router.get('/api/reports/:id', superAdminMiddleware, adminController.getReport);
router.post('/api/reports/generate', superAdminMiddleware, adminController.generateReport);
router.delete('/api/reports/:id', superAdminMiddleware, adminController.deleteReport);
router.post('/api/reports/send-email', superAdminMiddleware, adminController.sendReportEmail);

router.get('/api/logs', superAdminMiddleware, adminController.getLogs);
router.delete('/api/logs', superAdminMiddleware, adminController.deleteLogs);

router.get('/api/whatsapp-sessions', superAdminMiddleware, adminController.getWhatsAppSessions);
router.post('/api/whatsapp-sessions/:id/disconnect', superAdminMiddleware, adminController.disconnectSession);

module.exports = router;
