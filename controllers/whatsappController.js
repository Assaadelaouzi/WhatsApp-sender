const WhatsAppService = require('../services/whatsappService');
const logger = require('../services/logger');

exports.getStatus = async (req, res) => {
  try {
    const userId = req.user.userId;
    res.json({
      success: true,
      status: WhatsAppService.getStatus(userId),
      connected: WhatsAppService.isConnected(userId),
      qr: WhatsAppService.getQR(userId)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.initialize = async (req, res) => {
  try {
    const userId = req.user.userId;
    WhatsAppService.initialize(userId).catch(err => {
      logger.forUser(userId).error(`[${userId}] Init error: ${err.message}`);
    });
    res.json({ success: true, message: 'WhatsApp initializing...' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.disconnect = async (req, res) => {
  try {
    const userId = req.user.userId;
    await WhatsAppService.disconnect(userId);
    res.json({ success: true, message: 'WhatsApp disconnected' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};
