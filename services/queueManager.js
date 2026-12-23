const logger = require('./logger');

class QueueManager {
  constructor(options = {}) {
    this.log = logger.forUser(options.userId);
    this.queue = [];
    this.isRunning = false;
    this.isPaused = false;
    this.concurrency = options.concurrency || 1;
    this.delayMin = options.delayMin || 15000;
    this.delayMax = options.delayMax || 45000;
    this.maxRetries = options.maxRetries || 2;
    this.safeMode = options.safeMode !== false;
    this.processFn = null;
    this.completed = 0;
    this.failed = 0;
    this.skipped = 0;
    this.total = 0;
    this.results = [];
    this.activeCount = 0;
    this._stopped = false;
  }

  setProcessor(fn) {
    this.processFn = fn;
  }

  add(items) {
    const mapped = items.map((item, i) => ({
      id: `${Date.now()}-${this.total + i}`,
      data: item,
      retries: 0,
      errors: [],
      addedAt: Date.now()
    }));
    this.queue.push(...mapped);
    this.total += items.length;
    return this;
  }

  clear() {
    this.queue = [];
    this.completed = 0;
    this.failed = 0;
    this.skipped = 0;
    this.total = 0;
    this.results = [];
    this.activeCount = 0;
  }

  _randomDelay() {
    if (!this.safeMode) return 3000;
    return Math.floor(Math.random() * (this.delayMax - this.delayMin + 1)) + this.delayMin;
  }

  _exponentialBackoff(attempt) {
    return Math.min(1000 * Math.pow(2, attempt), 30000);
  }

  async _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async start() {
    if (this.isRunning) return;
    if (!this.processFn) throw new Error('No processor function set');
    if (this.queue.length === 0) return;

    this.isRunning = true;
    this.isPaused = false;
    this._stopped = false;

    this.log.info(`Queue started: ${this.queue.length} items, concurrency=${this.concurrency}, safeMode=${this.safeMode}`);

    await this._processLoop();
  }

  async _processLoop() {
    while (this.isRunning && !this._stopped) {
      if (this.isPaused) {
        await this._sleep(500);
        continue;
      }

      if (this.queue.length === 0 && this.activeCount === 0) {
        this.isRunning = false;
        this.log.info('Queue completed');
        return;
      }

      const item = this.queue.shift();
      if (!item) {
        await this._sleep(200);
        continue;
      }

      this.activeCount++;
      this._processItem(item).finally(() => {
        this.activeCount--;
      });

      if (this.concurrency === 1 && this.activeCount > 0) {
        const delay = this._randomDelay();
        this.log.delay(Math.round(delay / 1000));
        await this._sleep(delay);
      }

      if (this._stopped) break;
    }
  }

  async _processItem(item) {
    let success = false;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (this._stopped || this.isPaused) {
        this.queue.unshift(item);
        return;
      }

      try {
        const startTime = Date.now();
        const result = await this._executeWithTimeout(item);
        const elapsed = Date.now() - startTime;

        this.completed++;
        item.status = 'sent';
        item.completedAt = Date.now();
        this.results.push({
          phone: item.data.phone,
          name: item.data.name || '',
          status: 'SENT',
          error: '',
          timestamp: new Date().toISOString(),
          elapsed
        });

        this.log.success(`Sent to ${item.data.phone}${item.data.name ? ' (' + item.data.name + ')' : ''} (${elapsed}ms)`);
        success = true;
        break;

      } catch (err) {
        const errMsg = err.message || 'Unknown error';

        if (errMsg === 'NOT_REGISTERED') {
          this.skipped++;
          this.results.push({
            phone: item.data.phone,
            name: item.data.name || '',
            status: 'NOT_REGISTERED',
            error: 'Number not registered on WhatsApp',
            timestamp: new Date().toISOString()
          });
          this.log.warn(`Not registered: ${item.data.phone}`);
          success = true;
          break;
        }

        if (errMsg === 'TIMEOUT') {
          this.log.warn(`Timeout on ${item.data.phone} (attempt ${attempt + 1}/${this.maxRetries + 1})`);
        } else {
          this.log.warn(`Error on ${item.data.phone}: ${errMsg} (attempt ${attempt + 1}/${this.maxRetries + 1})`);
        }

        item.errors.push(errMsg);

        if (attempt < this.maxRetries && !this._stopped && !this.isPaused) {
          const backoff = this._exponentialBackoff(attempt);
          this.log.warn(`Retrying ${item.data.phone} in ${backoff}ms...`);
          await this._sleep(backoff);
        }
      }
    }

    if (!success) {
      this.failed++;
      const lastError = item.errors[item.errors.length - 1] || 'Unknown';
      this.results.push({
        phone: item.data.phone,
        name: item.data.name || '',
        status: 'FAILED',
        error: lastError,
        timestamp: new Date().toISOString()
      });
      this.log.error(`Failed to send to ${item.data.phone} after ${this.maxRetries + 1} attempts: ${lastError}`);
    }

    this._emitStats();
    this.log.progress(this.completed + this.failed + this.skipped, this.total);
  }

  async _executeWithTimeout(item, timeoutMs = 60000) {
    const timer = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('TIMEOUT')), timeoutMs);
    });
    return Promise.race([this.processFn(item.data), timer]);
  }

  _emitStats() {
    this.log.stats({
      total: this.total,
      sent: this.completed,
      failed: this.failed,
      skipped: this.skipped,
      remaining: this.queue.length + this.activeCount,
      isRunning: this.isRunning,
      isPaused: this.isPaused
    });
  }

  pause() {
    if (!this.isRunning) return;
    this.isPaused = true;
    this.log.info('Queue paused');
    this._emitStats();
  }

  resume() {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.log.info('Queue resumed');
    this._emitStats();
    if (this.isRunning) {
      this._processLoop();
    }
  }

  stop() {
    this.isRunning = false;
    this.isPaused = false;
    this._stopped = true;
    this.log.info('Queue stopped');
    this._emitStats();
  }

  getStatus() {
    return {
      queueLength: this.queue.length,
      isRunning: this.isRunning,
      isPaused: this.isPaused,
      completed: this.completed,
      failed: this.failed,
      skipped: this.skipped,
      total: this.total,
      safeMode: this.safeMode,
      activeCount: this.activeCount,
      remaining: this.queue.length + this.activeCount
    };
  }

  getResults() {
    return this.results;
  }
}

module.exports = QueueManager;
