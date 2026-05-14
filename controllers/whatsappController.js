const WhatsAppService = require('../services/whatsappService');
const logger = require('../services/logger');

exports.getStatus = async (req, res) => {
  try {
    res.json({
      success: true,
      status: WhatsAppService.getStatus(),
      connected: WhatsAppService.isConnected(),
      qr: WhatsAppService.getQR()
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.initialize = async (req, res) => {
  try {
    WhatsAppService.initialize().catch(err => {
      logger.error(`Init error: ${err.message}`);
    });
    res.json({ success: true, message: 'WhatsApp client initializing...' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.disconnect = async (req, res) => {
  try {
    await WhatsAppService.disconnect();
    res.json({ success: true, message: 'WhatsApp disconnected' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};
