const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const ExcelParser = require('../utils/excelParser');
const MessageService = require('../services/messageService');
const CampaignManager = require('../services/campaignManager');
const WhatsAppService = require('../services/whatsappService');
const logger = require('../services/logger');
const db = require('../database/dbService');

exports.uploadExcel = (req, res) => {
  try {
    const userId = req.user.userId;

    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file uploaded' });
    }

    const filePath = req.file.path;
    const contacts = ExcelParser.parseExcelContacts(filePath);

    if (contacts.length === 0) {
      try { fs.unlinkSync(filePath); } catch (e) {}
      return res.status(400).json({
        success: false,
        error: 'No valid phone numbers found. Ensure file has a "phone" column.'
      });
    }

    MessageService.loadContacts(userId, contacts);
    logger.forUser(userId).info(`[${userId}] Loaded ${contacts.length} contacts`);

    db.insert('uploads', {
      id: uuidv4(), userId, fileName: req.file.originalname,
      filePath: '', contactCount: contacts.length,
      contacts: contacts.slice(0, 500),
      uploadedAt: new Date().toISOString()
    });

    try { fs.unlinkSync(filePath); } catch (e) {}

    res.json({ success: true, contacts: contacts.length, sample: contacts.slice(0, 3) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.startSending = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { message, safeMode } = req.body;

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, error: 'Message is required' });
    }

    const contacts = MessageService.getContacts(userId);
    if (!contacts || contacts.length === 0) {
      return res.status(400).json({ success: false, error: 'No contacts loaded. Upload an Excel file first.' });
    }

    if (!WhatsAppService.isConnected(userId)) {
      const connected = await WhatsAppService.ensureConnected(userId);
      if (!connected) {
        return res.status(400).json({ success: false, error: 'WhatsApp not connected. Scan QR code first.' });
      }
    }

    const safe = safeMode !== false;
    CampaignManager.createCampaign(userId, contacts, message, { safeMode: safe });
    CampaignManager.start(userId).catch(err => {
      logger.forUser(userId).error(`[${userId}] Campaign error: ${err.message}`);
    });

    res.json({ success: true, message: 'Campaign started', campaignId: CampaignManager.getStatus(userId)?.campaignId });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.stopSending = (req, res) => {
  try {
    CampaignManager.stop(req.user.userId);
    res.json({ success: true, message: 'Campaign stopped' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.pauseSending = (req, res) => {
  try {
    CampaignManager.pause(req.user.userId);
    res.json({ success: true, message: 'Campaign paused' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.resumeSending = (req, res) => {
  try {
    CampaignManager.resume(req.user.userId);
    res.json({ success: true, message: 'Campaign resumed' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.getStatus = (req, res) => {
  try {
    const userId = req.user.userId;
    const campaignStatus = CampaignManager.getStatus(userId);
    const whatsappStatus = WhatsAppService.getStatus(userId);

    res.json({
      success: true,
      user: { id: userId, name: req.user.email },
      whatsapp: { status: whatsappStatus, connected: WhatsAppService.isConnected(userId) },
      campaign: campaignStatus,
      history: CampaignManager.getHistory(userId)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.downloadReport = (req, res) => {
  try {
    const userId = req.user.userId;
    const reportPath = CampaignManager.getReportPath(userId);
    const reportFile = CampaignManager.getReportFile(userId);

    if (!reportPath || !fs.existsSync(reportPath)) {
      return res.status(404).json({ success: false, error: 'No report available' });
    }
    res.download(reportPath, reportFile || path.basename(reportPath));
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.getHistory = (req, res) => {
  try {
    const history = CampaignManager.getHistory(req.user.userId);
    res.json({ success: true, history });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.resetCampaign = (req, res) => {
  try {
    MessageService.reset(req.user.userId);
    res.json({ success: true, message: 'Campaign reset' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};
