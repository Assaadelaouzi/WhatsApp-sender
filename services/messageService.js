const path = require('path');
const ReportGenerator = require('../utils/reportGenerator');
const Validators = require('../utils/validators');

class MessageService {
  constructor() {
    this.queue = [];
    this.contacts = [];
    this.results = [];
    this.isRunning = false;
    this.isPaused = false;
    this.isSafeMode = true;
    this.currentIndex = 0;
    this.sentCount = 0;
    this.failedCount = 0;
    this.skippedCount = 0;
    this.totalCount = 0;
    this.messageTemplate = '';
    this.io = null;
    this.whatsAppClient = null;
    this.reportPath = '';
    this.campaignId = Date.now().toString();
    this.safetyShutdown = false;
  }

  setIO(io) {
    this.io = io;
  }

  setWhatsAppClient(client) {
    this.whatsAppClient = client;
  }

  loadContacts(contacts) {
    this.contacts = contacts;
    this.totalCount = contacts.length;
    this.buildQueue();
  }

  setMessage(template) {
    this.messageTemplate = template;
    this.buildQueue();
  }

  setSafeMode(enabled) {
    this.isSafeMode = enabled;
  }

  buildQueue() {
    this.queue = this.contacts.map((c, i) => ({
      index: i,
      phone: c.phone,
      name: c.name || '',
      message: this.personalizeMessage(c),
      status: 'pending',
      error: '',
      retries: 0,
      timestamp: null
    }));
  }

  personalizeMessage(contact) {
    if (!this.messageTemplate) return '';
    let msg = this.messageTemplate;
    const name = contact.name || contact.phone;
    msg = msg.replace(/\{\{name\}\}/gi, name);
    msg = msg.replace(/\{\{phone\}\}/gi, contact.phone);
    return msg;
  }

  emitStats() {
    if (!this.io) return;
    this.io.emit('message:stats', {
      total: this.totalCount,
      sent: this.sentCount,
      failed: this.failedCount,
      skipped: this.skippedCount,
      remaining: this.totalCount - this.sentCount - this.failedCount - this.skippedCount,
      currentIndex: this.currentIndex,
      isRunning: this.isRunning,
      isPaused: this.isPaused,
      safetyShutdown: this.safetyShutdown
    });
  }

  emitLog(log) {
    if (!this.io) return;
    this.io.emit('message:log', log);
  }

  emitProgress() {
    if (!this.io) return;
    const processed = this.sentCount + this.failedCount + this.skippedCount;
    const percent = this.totalCount > 0 ? Math.round((processed / this.totalCount) * 100) : 0;
    this.io.emit('message:progress', {
      processed,
      total: this.totalCount,
      percent
    });
  }

  async sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  randomDelay() {
    const min = 15000;
    const max = 45000;
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  async sendMessage(item) {
    const client = this.whatsAppClient;
    if (!client) {
      throw new Error('WhatsApp client not available');
    }

    const numberId = await client.getNumberId(item.phone);
    if (!numberId) {
      throw new Error('NOT_REGISTERED');
    }

    await client.sendMessage(numberId._serialized, item.message);
    return true;
  }

  getNextItem() {
    for (let i = this.currentIndex; i < this.queue.length; i++) {
      if (this.queue[i].status === 'pending' || this.queue[i].status === 'retrying') {
        return this.queue[i];
      }
    }
    return null;
  }

  async start() {
    if (this.isRunning) return;
    if (!this.whatsAppClient) {
      this.emitLog({ type: 'error', message: 'WhatsApp not connected. Please scan QR code first.' });
      return;
    }
    if (this.queue.length === 0) {
      this.emitLog({ type: 'error', message: 'No contacts loaded. Upload an Excel file first.' });
      return;
    }
    if (!this.messageTemplate || !this.messageTemplate.trim()) {
      this.emitLog({ type: 'error', message: 'No message provided. Write a message in the editor.' });
      return;
    }

    this.isRunning = true;
    this.isPaused = false;
    this.safetyShutdown = false;

    if (this.currentIndex === 0) {
      this.sentCount = 0;
      this.failedCount = 0;
      this.skippedCount = 0;
      this.results = [];
    }

    this.emitStats();
    this.emitLog({ type: 'info', message: `Starting campaign: ${this.totalCount} contacts` });

    await this.processQueue();
  }

  async processQueue() {
    while (this.isRunning) {
      if (this.safetyShutdown) {
        this.isRunning = false;
        this.emitLog({ type: 'warn', message: 'SAFETY SHUTDOWN: Stopped due to high error rate.' });
        this.emitStats();
        break;
      }

      if (this.isPaused) {
        await this.sleep(1000);
        continue;
      }

      const clientStatus = this.whatsAppClient ? 'connected' : 'disconnected';
      if (clientStatus !== 'connected') {
        this.isRunning = false;
        this.emitLog({ type: 'error', message: 'WhatsApp disconnected. Sending stopped.' });
        this.emitStats();
        break;
      }

      if (this.currentIndex >= this.queue.length) {
        this.isRunning = false;
        await this.finalize();
        this.emitStats();
        break;
      }

      const dailyCheck = Validators.validateDailyLimit(this.sentCount);
      if (!dailyCheck) {
        this.isRunning = false;
        this.emitLog({ type: 'warn', message: `Daily limit reached (${Validators.MAX_DAILY_LIMIT} messages). Sending stopped.` });
        this.emitStats();
        break;
      }

      const item = this.queue[this.currentIndex];
      if (!item || item.status === 'sent' || item.status === 'failed' || item.status === 'skipped') {
        this.currentIndex++;
        continue;
      }

      this.emitLog({
        type: 'sending',
        message: `Sending to ${item.phone}${item.name ? ' (' + item.name + ')' : ''}`,
        phone: item.phone,
        index: this.currentIndex + 1,
        total: this.totalCount
      });

      try {
        await this.sendMessage(item);
        item.status = 'sent';
        item.timestamp = new Date().toISOString();
        this.sentCount++;
        this.results.push({
          phone: item.phone,
          name: item.name,
          status: 'SENT',
          error: '',
          timestamp: item.timestamp
        });
        this.emitLog({ type: 'success', message: `✓ Sent to ${item.phone}`, phone: item.phone });
      } catch (err) {
        const errMsg = err.message || 'Unknown error';
        if (errMsg === 'NOT_REGISTERED') {
          item.status = 'skipped';
          this.skippedCount++;
          this.results.push({
            phone: item.phone,
            name: item.name,
            status: 'NOT_REGISTERED',
            error: 'Number not registered on WhatsApp',
            timestamp: new Date().toISOString()
          });
          this.emitLog({ type: 'warn', message: `⚠ ${item.phone} is NOT registered on WhatsApp`, phone: item.phone });
        } else {
          if (item.retries < Validators.MAX_RETRIES) {
            item.retries++;
            item.status = 'retrying';
            this.emitLog({ type: 'warn', message: `↻ Retry ${item.retries}/${Validators.MAX_RETRIES} for ${item.phone}: ${errMsg}`, phone: item.phone });
            await this.sleep(this.randomDelay());
            continue;
          } else {
            item.status = 'failed';
            this.failedCount++;
            this.results.push({
              phone: item.phone,
              name: item.name,
              status: 'FAILED',
              error: errMsg,
              timestamp: new Date().toISOString()
            });
            this.emitLog({ type: 'error', message: `✗ Failed to send to ${item.phone}: ${errMsg}`, phone: item.phone });
          }
        }
      }

      const processedTotal = this.sentCount + this.failedCount + this.skippedCount;
      if (!Validators.validateErrorRate(this.failedCount, processedTotal) && processedTotal >= 5) {
        this.safetyShutdown = true;
        this.emitLog({ type: 'warn', message: `SAFETY: Error rate exceeded ${Math.round(Validators.MAX_ERROR_RATE * 100)}%. Initiating safety shutdown.` });
      }

      this.currentIndex++;
      this.emitStats();
      this.emitProgress();

      if (this.isRunning && !this.isPaused && this.currentIndex < this.queue.length) {
        const delay = this.isSafeMode ? this.randomDelay() : 3000;
        this.emitLog({ type: 'delay', message: `Waiting ${Math.round(delay / 1000)}s before next message...` });
        await this.sleep(delay);
      }
    }
  }

  pause() {
    if (!this.isRunning) return;
    this.isPaused = true;
    this.emitLog({ type: 'info', message: '⏸ Campaign paused.' });
    this.emitStats();
  }

  resume() {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.emitLog({ type: 'info', message: '▶ Campaign resumed.' });
    this.emitStats();
    if (this.isRunning) {
      this.processQueue();
    }
  }

  stop() {
    this.isRunning = false;
    this.isPaused = false;
    this.emitLog({ type: 'info', message: '⏹ Campaign stopped by user.' });
    this.emitStats();
  }

  async finalize() {
    const reportFileName = `report_${Date.now()}.xlsx`;
    const reportDir = path.join(__dirname, '..', 'reports');
    this.reportPath = path.join(reportDir, reportFileName);

    if (this.results.length > 0) {
      ReportGenerator.generateReport(this.results, this.reportPath);
    }

    this.emitLog({ type: 'info', message: `Campaign finished. Sent: ${this.sentCount}, Failed: ${this.failedCount}, Skipped: ${this.skippedCount}` });
    this.emitProgress();

    if (this.io) {
      this.io.emit('message:complete', {
        sent: this.sentCount,
        failed: this.failedCount,
        skipped: this.skippedCount,
        total: this.totalCount,
        reportFile: reportFileName
      });
    }
  }

  getReportPath() {
    return this.reportPath;
  }

  getStatus() {
    return {
      isRunning: this.isRunning,
      isPaused: this.isPaused,
      safeMode: this.isSafeMode,
      sentCount: this.sentCount,
      failedCount: this.failedCount,
      skippedCount: this.skippedCount,
      totalCount: this.totalCount,
      currentIndex: this.currentIndex,
      safetyShutdown: this.safetyShutdown
    };
  }

  reset() {
    this.queue = [];
    this.contacts = [];
    this.results = [];
    this.isRunning = false;
    this.isPaused = false;
    this.currentIndex = 0;
    this.sentCount = 0;
    this.failedCount = 0;
    this.skippedCount = 0;
    this.totalCount = 0;
    this.messageTemplate = '';
    this.safetyShutdown = false;
    this.reportPath = '';
    this.campaignId = Date.now().toString();
  }
}

module.exports = new MessageService();
