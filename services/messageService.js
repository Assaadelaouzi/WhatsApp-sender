const CampaignManager = require('./campaignManager');

class MessageService {
  constructor() {
    this._contacts = null;
  }

  loadContacts(contacts) {
    this._contacts = contacts;
  }

  getContacts() {
    return this._contacts;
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
  }
}

module.exports = new MessageService();
