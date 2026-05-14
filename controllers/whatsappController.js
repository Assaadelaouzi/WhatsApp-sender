const WhatsAppService = require('../services/whatsappService');

exports.getStatus = async (req, res) => {
  try {
    const status = WhatsAppService.getStatus();
    res.json({
      success: true,
      status,
      qr: WhatsAppService.getQR()
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.initialize = async (req, res) => {
  try {
    await WhatsAppService.initialize();
    res.json({ success: true, message: 'WhatsApp client initializing...' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.disconnect = async (req, res) => {
  try {
    await WhatsAppService.disconnect();
    res.json({ success: true, message: 'WhatsApp disconnected.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};
