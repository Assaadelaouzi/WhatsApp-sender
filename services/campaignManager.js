const path = require('path');
const fs = require('fs');
const QueueManager = require('./queueManager');
const ReportGenerator = require('../utils/reportGenerator');
const WhatsAppService = require('./whatsappService');
const logger = require('./logger');
const db = require('../database/dbService');

class CampaignManager {
  constructor() {
    this._campaigns = new Map();
  }

  _getUserCampaigns(userId) {
    if (!this._campaigns.has(userId)) {
      this._campaigns.set(userId, { current: null, history: [], queueManager: null });
    }
    return this._campaigns.get(userId);
  }

  createCampaign(userId, contacts, message, options = {}) {
    const uc = this._getUserCampaigns(userId);
    const campaign = {
      id: `cmp_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      userId,
      status: 'created',
      contacts: contacts.map(c => ({ phone: c.phone, name: c.name || c.phone })),
      message,
      safeMode: options.safeMode !== false,
      createdAt: Date.now(),
      startedAt: null,
      completedAt: null,
      reportFile: null,
      reportPath: null,
      stats: { sent: 0, failed: 0, skipped: 0, total: contacts.length }
    };

    uc.current = campaign;
    uc.queueManager = this._initQueue(userId, campaign, options);
    return campaign;
  }

  _initQueue(userId, campaign, options) {
    const qm = new QueueManager({
      userId,
      concurrency: 1,
      delayMin: options.delayMin || 15000,
      delayMax: options.delayMax || 45000,
      maxRetries: options.maxRetries || 2,
      safeMode: campaign.safeMode
    });

    const _send = async (contact) => {
      const client = WhatsAppService.getClient(userId);
      if (!client) throw new Error('WhatsApp client not available');

      const state = await client.getState().catch(() => 'DISCONNECTED');
      if (state === 'DISCONNECTED' || state === 'UNPAIRED') throw new Error('WhatsApp disconnected');

      const personalized = this._personalize(campaign.message, contact);
      const numberId = await this._getNumberIdSafe(client, contact.phone);
      if (!numberId) throw new Error('NOT_REGISTERED');
      await client.sendMessage(numberId._serialized, personalized);
    };

    qm.setProcessor(async (contact) => {
      try {
        await _send(contact);
      } catch (err) {
        const msg = err.message || '';
        if (msg.includes('detached') || msg.includes('Frame') || msg === 'WhatsApp disconnected') {
          logger.forUser(userId).warn(`[${userId}] Connection lost, waiting for reconnect...`);
          for (let i = 0; i < 45; i++) {
            await new Promise(r => setTimeout(r, 2000));
            try {
              await _send(contact);
              return;
            } catch (retryErr) {
              const retryMsg = retryErr.message || '';
              if (retryMsg === 'NOT_REGISTERED') throw retryErr;
            }
          }
          throw new Error('WhatsApp disconnected');
        }
        throw err;
      }
    });

    qm.add(campaign.contacts);
    return qm;
  }

  async _getNumberIdSafe(client, phone, maxRetries = 2) {
    for (let i = 0; i <= maxRetries; i++) {
      try {
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), 25000));
        return await Promise.race([client.getNumberId(phone), timeout]);
      } catch (err) {
        if (i >= maxRetries) return null;
        await new Promise(r => setTimeout(r, 2000 * (i + 1)));
      }
    }
    return null;
  }

  _personalize(template, contact) {
    let msg = template;
    msg = msg.replace(/\{\{name\}\}/gi, contact.name || contact.phone);
    msg = msg.replace(/\{\{phone\}\}/gi, contact.phone);
    return msg;
  }

  async start(userId) {
    const uc = this._getUserCampaigns(userId);
    if (!uc.current || !uc.queueManager) throw new Error('No campaign created');

    if (!WhatsAppService.isConnected(userId)) throw new Error('WhatsApp is not connected');

    uc.current.status = 'running';
    uc.current.startedAt = Date.now();
    logger.forUser(userId).info(`[${userId}] Campaign ${uc.current.id} started (${uc.current.contacts.length} contacts)`);

    uc.queueManager.start().catch(err => {
      logger.forUser(userId).error(`[${userId}] Campaign error: ${err.message}`);
      uc.current.status = 'failed';
    });

    this._startMonitor(userId);
  }

  _startMonitor(userId) {
    const uc = this._getUserCampaigns(userId);
    if (uc._monitor) clearInterval(uc._monitor);

    uc._monitor = setInterval(() => {
      const uc2 = this._getUserCampaigns(userId);
      if (!uc2.current || !uc2.queueManager) { this._stopMonitor(userId); return; }

      const qs = uc2.queueManager.getStatus();
      uc2.current.stats = { sent: qs.completed, failed: qs.failed, skipped: qs.skipped, total: qs.total };

      if (!qs.isRunning && qs.total > 0) this._finalize(userId);
    }, 2000);
  }

  _stopMonitor(userId) {
    const uc = this._getUserCampaigns(userId);
    if (uc._monitor) { clearInterval(uc._monitor); uc._monitor = null; }
  }

  _finalize(userId) {
    const uc = this._getUserCampaigns(userId);
    if (uc._finalizing) return;
    uc._finalizing = true;
    this._stopMonitor(userId);
    if (!uc.current) return;

    uc.current.completedAt = Date.now();
    uc.current.status = 'completed';
    uc.current.stats = {
      sent: uc.queueManager.completed,
      failed: uc.queueManager.failed,
      skipped: uc.queueManager.skipped,
      total: uc.queueManager.total
    };

    this._saveReport(userId);
    this._saveCampaignRecord(userId);

    logger.forUser(userId).complete({ ...uc.current.stats, campaignId: uc.current.id, userId });
    logger.forUser(userId).info(`[${userId}] Campaign ${uc.current.id} completed`);
  }

  _saveReport(userId) {
    const uc = this._getUserCampaigns(userId);
    try {
      const dir = path.join(__dirname, '..', 'storage', 'reports', userId);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

      const fileName = `report_${uc.current.id}.xlsx`;
      const filePath = path.join(dir, fileName);
      const results = uc.queueManager.getResults() || [];
      ReportGenerator.generateReport(results, filePath);
      uc.current.reportFile = fileName;
      uc.current.reportPath = filePath;
    } catch (err) {
      logger.forUser(userId).error(`[${userId}] Report save failed: ${err.message}`);
    }
  }

  _saveCampaignRecord(userId) {
    const uc = this._getUserCampaigns(userId);
    if (!uc.current) return;

    const record = {
      campaignId: uc.current.id,
      userId,
      status: uc.current.status,
      stats: uc.current.stats,
      contactsCount: uc.current.contacts.length,
      message: uc.current.message?.substring(0, 100),
      safeMode: uc.current.safeMode,
      createdAt: new Date(uc.current.createdAt).toISOString(),
      startedAt: uc.current.startedAt ? new Date(uc.current.startedAt).toISOString() : null,
      completedAt: uc.current.completedAt ? new Date(uc.current.completedAt).toISOString() : null,
      reportFile: uc.current.reportFile
    };

    try {
      db.insert('campaigns', record);
    } catch (err) {
      logger.forUser(userId).error(`[${userId}] DB save failed: ${err.message}`);
    }
  }

  async resume(userId) {
    const uc = this._getUserCampaigns(userId);
    if (!uc.current || !uc.queueManager) return;
    uc.current.status = 'running';
    uc.queueManager.resume();
    this._startMonitor(userId);
  }

  async pause(userId) {
    const uc = this._getUserCampaigns(userId);
    if (!uc.current || !uc.queueManager) return;
    uc.current.status = 'paused';
    uc.queueManager.pause();
  }

  async stop(userId) {
    const uc = this._getUserCampaigns(userId);
    if (!uc.current || !uc.queueManager) return;
    uc.current.status = 'stopped';
    uc.queueManager.stop();
    this._stopMonitor(userId);
    this._finalize(userId);
  }

  getStatus(userId) {
    const uc = this._getUserCampaigns(userId);
    if (!uc.current) return { hasCampaign: false };

    const qs = uc.queueManager ? uc.queueManager.getStatus() : {};
    return {
      hasCampaign: true,
      campaignId: uc.current.id,
      status: uc.current.status,
      safeMode: uc.current.safeMode,
      stats: { ...uc.current.stats },
      queue: qs,
      reportFile: uc.current.reportFile
    };
  }

  getHistory(userId) {
    try {
      return db.findWhere('campaigns', c => c.userId === userId)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(0, 20);
    } catch {
      return [];
    }
  }

  getReportPath(userId) {
    const uc = this._getUserCampaigns(userId);
    return uc.current?.reportPath || null;
  }

  getReportFile(userId) {
    const uc = this._getUserCampaigns(userId);
    return uc.current?.reportFile || null;
  }

  reset(userId) {
    const uc = this._getUserCampaigns(userId);
    this._stopMonitor(userId);
    uc.current = null;
    uc.queueManager = null;
  }
}

module.exports = new CampaignManager();
