const path = require('path');
const fs = require('fs');
const QueueManager = require('./queueManager');
const ReportGenerator = require('../utils/reportGenerator');
const WhatsAppService = require('./whatsappService');
const logger = require('./logger');

class CampaignManager {
  constructor() {
    this.currentCampaign = null;
    this.campaignHistory = [];
    this.queueManager = null;
    this.maxHistory = 20;
  }

  createCampaign(contacts, message, options = {}) {
    const campaign = {
      id: `cmp_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      status: 'created',
      contacts: contacts.map(c => ({
        phone: c.phone,
        name: c.name || c.phone
      })),
      message,
      safeMode: options.safeMode !== false,
      createdAt: Date.now(),
      startedAt: null,
      completedAt: null,
      stats: { sent: 0, failed: 0, skipped: 0, total: contacts.length },
      results: [],
      error: null
    };

    this.currentCampaign = campaign;
    this._initQueue(campaign, options);
    return campaign;
  }

  _initQueue(campaign, options) {
    this.queueManager = new QueueManager({
      concurrency: 1,
      delayMin: options.delayMin || 15000,
      delayMax: options.delayMax || 45000,
      maxRetries: options.maxRetries || 2,
      safeMode: campaign.safeMode
    });

    this.queueManager.setProcessor(async (contact) => {
      const client = WhatsAppService.getRawClient();
      if (!client) {
        throw new Error('WhatsApp client not available');
      }

      const state = await client.getState().catch(() => 'DISCONNECTED');
      if (state === 'DISCONNECTED' || state === 'UNPAIRED') {
        throw new Error('WhatsApp disconnected');
      }

      const personalized = this._personalizeMessage(campaign.message, contact);

      const numberId = await this._getNumberIdSafe(client, contact.phone);
      if (!numberId) {
        throw new Error('NOT_REGISTERED');
      }

      await client.sendMessage(numberId._serialized, personalized);

      const delay = campaign.safeMode ? this._randomDelay() : 3000;
      return { delay };
    });

    this.queueManager.add(campaign.contacts);
  }

  async _getNumberIdSafe(client, phone, maxRetries = 2) {
    for (let i = 0; i <= maxRetries; i++) {
      try {
        const timeout = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('TIMEOUT')), 25000)
        );
        const result = await Promise.race([client.getNumberId(phone), timeout]);
        return result;
      } catch (err) {
        if (i >= maxRetries) return null;
        await new Promise(r => setTimeout(r, 2000 * (i + 1)));
      }
    }
    return null;
  }

  _personalizeMessage(template, contact) {
    let msg = template;
    msg = msg.replace(/\{\{name\}\}/gi, contact.name || contact.phone);
    msg = msg.replace(/\{\{phone\}\}/gi, contact.phone);
    return msg;
  }

  _randomDelay() {
    return Math.floor(Math.random() * 30001) + 15000;
  }

  async start() {
    if (!this.currentCampaign || !this.queueManager) {
      throw new Error('No campaign created');
    }

    const status = WhatsAppService.getStatus();
    if (status !== 'connected') {
      throw new Error('WhatsApp is not connected');
    }

    this.currentCampaign.status = 'running';
    this.currentCampaign.startedAt = Date.now();
    logger.info(`Campaign ${this.currentCampaign.id} started: ${this.currentCampaign.contacts.length} contacts`);

    this.queueManager.start().catch((err) => {
      logger.error(`Campaign error: ${err.message}`);
      this.currentCampaign.status = 'failed';
      this.currentCampaign.error = err.message;
    });

    this._startMonitor();
  }

  _startMonitor() {
    this._monitorInterval = setInterval(() => {
      if (!this.currentCampaign || !this.queueManager) {
        this._stopMonitor();
        return;
      }

      const qs = this.queueManager.getStatus();
      this.currentCampaign.stats = {
        sent: qs.completed,
        failed: qs.failed,
        skipped: qs.skipped,
        total: qs.total
      };

      if (!qs.isRunning && qs.total > 0) {
        this._finalize();
      }
    }, 2000);
  }

  _stopMonitor() {
    if (this._monitorInterval) {
      clearInterval(this._monitorInterval);
      this._monitorInterval = null;
    }
  }

  async _finalize() {
    this._stopMonitor();
    if (!this.currentCampaign) return;

    this.currentCampaign.completedAt = Date.now();
    this.currentCampaign.status = 'completed';
    this.currentCampaign.results = this.queueManager.getResults() || [];
    this.currentCampaign.stats = {
      sent: this.queueManager.completed,
      failed: this.queueManager.failed,
      skipped: this.queueManager.skipped,
      total: this.queueManager.total
    };

    this._saveReport();
    this._addToHistory();

    logger.complete({
      ...this.currentCampaign.stats,
      campaignId: this.currentCampaign.id,
      reportFile: this.currentCampaign.reportFile || ''
    });

    logger.info(`Campaign ${this.currentCampaign.id} completed`);
  }

  _saveReport() {
    try {
      const reportDir = path.join(__dirname, '..', 'reports');
      if (!fs.existsSync(reportDir)) {
        fs.mkdirSync(reportDir, { recursive: true });
      }
      const fileName = `report_${this.currentCampaign.id}.xlsx`;
      const filePath = path.join(reportDir, fileName);
      ReportGenerator.generateReport(this.currentCampaign.results, filePath);
      this.currentCampaign.reportFile = fileName;
      this.currentCampaign.reportPath = filePath;
    } catch (err) {
      logger.error(`Failed to save report: ${err.message}`);
    }
  }

  _addToHistory() {
    const entry = {
      id: this.currentCampaign.id,
      status: this.currentCampaign.status,
      stats: { ...this.currentCampaign.stats },
      total: this.currentCampaign.contacts.length,
      startedAt: this.currentCampaign.startedAt,
      completedAt: this.currentCampaign.completedAt,
      reportFile: this.currentCampaign.reportFile || null
    };
    this.campaignHistory.unshift(entry);
    if (this.campaignHistory.length > this.maxHistory) {
      this.campaignHistory.pop();
    }
  }

  async resume() {
    if (!this.currentCampaign || !this.queueManager) return;
    this.currentCampaign.status = 'running';
    this.queueManager.resume();
    this._startMonitor();
  }

  async pause() {
    if (!this.currentCampaign || !this.queueManager) return;
    this.currentCampaign.status = 'paused';
    this.queueManager.pause();
  }

  async stop() {
    if (!this.currentCampaign || !this.queueManager) return;
    this.currentCampaign.status = 'stopped';
    this.queueManager.stop();
    this._stopMonitor();
    this._finalize();
  }

  getStatus() {
    if (!this.currentCampaign) {
      return { hasCampaign: false };
    }
    const qs = this.queueManager ? this.queueManager.getStatus() : {};
    return {
      hasCampaign: true,
      campaignId: this.currentCampaign.id,
      status: this.currentCampaign.status,
      message: this.currentCampaign.message?.substring(0, 50) || '',
      stats: { ...this.currentCampaign.stats },
      queue: qs,
      reportFile: this.currentCampaign.reportFile || null
    };
  }

  getHistory() {
    return this.campaignHistory;
  }

  getReportPath() {
    return this.currentCampaign?.reportPath || null;
  }

  reset() {
    this._stopMonitor();
    this.currentCampaign = null;
    this.queueManager = null;
  }
}

module.exports = new CampaignManager();
