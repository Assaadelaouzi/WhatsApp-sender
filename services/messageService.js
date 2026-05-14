const CampaignManager = require('./campaignManager');
const logger = require('./logger');

class MessageService {
  loadContacts(contacts) {
    this._contacts = contacts;
    return contacts;
  }

  async startCampaign(contacts, message, safeMode = true) {
    CampaignManager.createCampaign(contacts, message, { safeMode });
    await CampaignManager.start();
  }

  pause() {
    CampaignManager.pause();
  }

  resume() {
    CampaignManager.resume();
  }

  stop() {
    CampaignManager.stop();
  }

  getStatus() {
    const s = CampaignManager.getStatus();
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

  getCampaignStatus() {
    return CampaignManager.getStatus();
  }

  getReportPath() {
    return CampaignManager.getReportPath();
  }

  getHistory() {
    return CampaignManager.getHistory();
  }

  reset() {
    CampaignManager.reset();
  }
}

module.exports = new MessageService();
