const path = require('path');
const fs = require('fs');
const ExcelParser = require('../utils/excelParser');
const MessageService = require('../services/messageService');
const CampaignManager = require('../services/campaignManager');
const WhatsAppService = require('../services/whatsappService');
const logger = require('../services/logger');

exports.uploadExcel = (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file uploaded' });
    }

    const filePath = req.file.path;
    const contacts = ExcelParser.parseExcelContacts(filePath);

    if (contacts.length === 0) {
      try { fs.unlinkSync(filePath); } catch (e) {}
      return res.status(400).json({
        success: false,
        error: 'No valid phone numbers found. Ensure file has a "phone" column with valid numbers.'
      });
    }

    MessageService.loadContacts(contacts);

    res.json({
      success: true,
      contacts: contacts.length,
      sample: contacts.slice(0, 3)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.startSending = async (req, res) => {
  try {
    const { message, safeMode } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, error: 'Message is required' });
    }

    if (!MessageService._contacts || MessageService._contacts.length === 0) {
      return res.status(400).json({ success: false, error: 'No contacts loaded. Upload an Excel file first.' });
    }

    if (!WhatsAppService.isConnected()) {
      const connected = await WhatsAppService.ensureConnected();
      if (!connected) {
        return res.status(400).json({ success: false, error: 'WhatsApp is not connected. Scan QR code first.' });
      }
    }

    const safe = safeMode !== false;

    CampaignManager.createCampaign(MessageService._contacts, message, { safeMode: safe });
    CampaignManager.start().catch(err => {
      logger.error(`Campaign error: ${err.message}`);
    });

    res.json({
      success: true,
      message: 'Campaign started',
      campaignId: CampaignManager.currentCampaign?.id
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.stopSending = (req, res) => {
  try {
    CampaignManager.stop();
    res.json({ success: true, message: 'Campaign stopped' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.pauseSending = (req, res) => {
  try {
    CampaignManager.pause();
    res.json({ success: true, message: 'Campaign paused' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.resumeSending = (req, res) => {
  try {
    CampaignManager.resume();
    res.json({ success: true, message: 'Campaign resumed' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.getStatus = (req, res) => {
  try {
    const campaignStatus = CampaignManager.getStatus();
    const whatsappStatus = WhatsAppService.getStatus();
    res.json({
      success: true,
      whatsapp: {
        status: whatsappStatus,
        connected: WhatsAppService.isConnected()
      },
      campaign: campaignStatus,
      history: CampaignManager.getHistory()
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.downloadReport = (req, res) => {
  try {
    const reportPath = CampaignManager.getReportPath();
    if (!reportPath || !fs.existsSync(reportPath)) {
      return res.status(404).json({ success: false, error: 'No report available' });
    }
    res.download(reportPath, path.basename(reportPath));
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.getHistory = (req, res) => {
  try {
    res.json({ success: true, history: CampaignManager.getHistory() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.resetCampaign = (req, res) => {
  try {
    CampaignManager.reset();
    MessageService.reset();
    res.json({ success: true, message: 'Campaign reset' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};
