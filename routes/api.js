const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const { apiLimiter } = require('../middleware/rateLimiter');

const WhatsAppController = require('../controllers/whatsappController');
const MessageController = require('../controllers/messageController');

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const userId = req.user?.userId || 'temp';
    const uploadDir = path.join(__dirname, '..', 'storage', 'uploads', userId);
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    cb(null, `contacts_${Date.now()}${path.extname(file.originalname)}`);
  }
});

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if (['.xlsx', '.xls', '.csv'].includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Only .xlsx, .xls, and .csv files are allowed'));
  }
};

const upload = multer({ storage, fileFilter, limits: { fileSize: 10 * 1024 * 1024 } });

router.use(authenticateToken);
router.use(apiLimiter);

router.get('/whatsapp/status', WhatsAppController.getStatus);
router.post('/whatsapp/init', WhatsAppController.initialize);
router.post('/whatsapp/disconnect', WhatsAppController.disconnect);

router.post('/upload-excel', upload.single('file'), MessageController.uploadExcel);
router.post('/send/start', MessageController.startSending);
router.post('/send/stop', MessageController.stopSending);
router.post('/send/pause', MessageController.pauseSending);
router.post('/send/resume', MessageController.resumeSending);
router.get('/status', MessageController.getStatus);
router.get('/report/download', MessageController.downloadReport);
router.get('/history', MessageController.getHistory);
router.post('/reset', MessageController.resetCampaign);

router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ success: false, error: 'File too large. Max 10MB.' });
    return res.status(400).json({ success: false, error: err.message });
  }
  if (err) return res.status(400).json({ success: false, error: err.message });
  next();
});

module.exports = router;
