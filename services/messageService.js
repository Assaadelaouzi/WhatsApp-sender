const CampaignManager = require('./campaignManager');

class MessageService {
  constructor() {
    // Contacts are kept per user so one user can never send to (or see)
    // another user's uploaded contact list.
    this._contacts = new Map();
  }

  loadContacts(userId, contacts) {
    if (!userId) throw new Error('userId required');
    this._contacts.set(userId, contacts);
  }

  getContacts(userId) {
    return this._contacts.get(userId) || null;
  }

  async startCampaign(userId, contacts, message, safeMode = true) {
    CampaignManager.createCampaign(userId, contacts, message, { safeMode });
    await CampaignManager.start(userId);
  }

  getStatus(userId) {
    const s = CampaignManager.getStatus(userId);
    return {
      hasCampaign: s.hasCampaign,
      campaignId: s.campaignId,
      campaignStatus: s.status,
      isRunning: s.queue?.isRunning || false,
      isPaused: s.queue?.isPaused || false,
      sentCount: s.stats?.sent || 0,
      failedCount: s.stats?.failed || 0,
      skippedCount: s.stats?.skipped || 0,
      totalCount: s.stats?.total || 0,
      remaining: s.queue?.remaining || 0,
      reportFile: s.reportFile
    };
  }

  getCampaignStatus(userId) {
    return CampaignManager.getStatus(userId);
  }

  getReportPath(userId) {
    return CampaignManager.getReportPath(userId);
  }

  getHistory(userId) {
    return CampaignManager.getHistory(userId);
  }

  reset(userId) {
    CampaignManager.reset(userId);
    this._contacts.delete(userId);
  }
}

module.exports = new MessageService();
