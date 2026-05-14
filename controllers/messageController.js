const path = require('path');
const fs = require('fs');
const ExcelParser = require('../utils/excelParser');
const MessageService = require('../services/messageService');
const WhatsAppService = require('../services/whatsappService');

exports.uploadExcel = (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file uploaded.' });
    }

    const filePath = req.file.path;
    const contacts = ExcelParser.parseExcelContacts(filePath);

    if (contacts.length === 0) {
      fs.unlinkSync(filePath);
      return res.status(400).json({
        success: false,
        error: 'No valid phone numbers found in the file. Make sure there is a "phone" column.'
      });
    }

    MessageService.loadContacts(contacts);

    res.json({
      success: true,
      contacts: contacts.length,
      sample: contacts.slice(0, 5)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.startSending = async (req, res) => {
  try {
    const { message, safeMode } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, error: 'Message is required.' });
    }

    MessageService.setMessage(message);
    if (typeof safeMode === 'boolean') {
      MessageService.setSafeMode(safeMode);
    }

    const client = await WhatsAppService.getClient();
    if (WhatsAppService.getStatus() !== 'connected') {
      return res.status(400).json({ success: false, error: 'WhatsApp is not connected. Scan QR code first.' });
    }

    MessageService.setWhatsAppClient(client);

    MessageService.start();

    res.json({ success: true, message: 'Campaign started.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.stopSending = (req, res) => {
  try {
    MessageService.stop();
    res.json({ success: true, message: 'Campaign stopped.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.pauseSending = (req, res) => {
  try {
    MessageService.pause();
    res.json({ success: true, message: 'Campaign paused.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.resumeSending = (req, res) => {
  try {
    MessageService.resume();
    res.json({ success: true, message: 'Campaign resumed.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.getStatus = (req, res) => {
  try {
    const status = MessageService.getStatus();
    res.json({ success: true, ...status });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.downloadReport = (req, res) => {
  try {
    const reportPath = MessageService.getReportPath();
    if (!reportPath || !fs.existsSync(reportPath)) {
      return res.status(404).json({ success: false, error: 'No report available.' });
    }
    res.download(reportPath, path.basename(reportPath));
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};
