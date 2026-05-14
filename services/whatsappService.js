const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const logger = require('./logger');

const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAY_BASE = 5000;
const WATCHDOG_INTERVAL = 30000;
const WATCHDOG_TIMEOUT = 15000;

const PUPPETEER_OPTIONS = {
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--disable-accelerated-2d-canvas',
    '--no-first-run',
    '--no-zygote',
    '--single-process',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-sync',
    '--disable-translate',
    '--metrics-recording-only',
    '--mute-audio',
    '--hide-scrollbars',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-domain-reliability',
    '--disable-ipc-flooding-protection',
    '--disable-print-preview',
    '--disable-site-isolation-trials',
    '--window-size=800,600',
    '--max_old_space_size=512'
  ]
};

const VERSION_CACHE_URL = 'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.3000.1014516526-alpha.html';

class WhatsAppService {
  constructor() {
    this.client = null;
    this.status = 'disconnected';
    this.qrCodeData = null;
    this.isInitialized = false;
    this.reconnectAttempts = 0;
    this._watchdogTimer = null;
    this._shuttingDown = false;
  }

  async initialize() {
    if (this._shuttingDown) return;
    if (this.isInitialized && this.client) {
      logger.info('WhatsApp already initialized');
      return;
    }

    logger.info('Initializing WhatsApp client...');

    this.client = new Client({
      authStrategy: new LocalAuth({
        clientId: 'whatsapp-sender',
        dataPath: './sessions'
      }),
      puppeteer: PUPPETEER_OPTIONS,
      webVersionCache: {
        type: 'remote',
        remotePath: VERSION_CACHE_URL
      }
    });

    this._attachHandlers();

    try {
      await this.client.initialize();
      this.isInitialized = true;
      this.reconnectAttempts = 0;
      logger.info('WhatsApp client initialized');
      this._startWatchdog();
    } catch (err) {
      logger.error(`WhatsApp initialization failed: ${err.message}`);
      this.status = 'disconnected';
      this.isInitialized = false;
      this.client = null;
    }
  }

  _attachHandlers() {
    const c = this.client;
    if (!c) return;

    c.on('qr', async (qr) => {
      this.status = 'qr';
      this.qrCodeData = qr;
      try {
        const qrImage = await qrcode.toDataURL(qr);
        logger.info('QR code generated - scan with WhatsApp');
        if (logger.io) {
          logger.io.emit('whatsapp:qr', { qr: qrImage, raw: qr });
          logger.io.emit('whatsapp:status', { status: 'qr' });
        }
      } catch (err) {
        logger.error(`QR generation failed: ${err.message}`);
      }
    });

    c.on('ready', () => {
      this.status = 'connected';
      this.qrCodeData = null;
      this.reconnectAttempts = 0;
      logger.success('WhatsApp client connected');
      if (logger.io) {
        logger.io.emit('whatsapp:status', { status: 'connected' });
      }
    });

    c.on('authenticated', () => {
      logger.info('WhatsApp authenticated');
    });

    c.on('auth_failure', (msg) => {
      this.status = 'disconnected';
      logger.error(`Auth failure: ${msg}`);
      if (logger.io) {
        logger.io.emit('whatsapp:status', { status: 'disconnected', reason: 'auth_failure' });
      }
      this._scheduleReconnect();
    });

    c.on('disconnected', (reason) => {
      this.status = 'disconnected';
      logger.warn(`WhatsApp disconnected: ${reason || 'unknown'}`);
      if (logger.io) {
        logger.io.emit('whatsapp:status', { status: 'disconnected', reason });
      }
      if (!this._shuttingDown) {
        this._scheduleReconnect();
      }
    });
  }

  _scheduleReconnect() {
    if (this._shuttingDown) return;
    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      logger.error(`Max reconnection attempts (${MAX_RECONNECT_ATTEMPTS}) reached`);
      return;
    }

    this.reconnectAttempts++;
    const delay = RECONNECT_DELAY_BASE * Math.pow(2, this.reconnectAttempts - 1);
    const maxDelay = 60000;
    const finalDelay = Math.min(delay, maxDelay);

    logger.info(`Reconnecting in ${Math.round(finalDelay / 1000)}s (attempt ${this.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})`);

    setTimeout(() => {
      if (!this._shuttingDown) {
        logger.info('Attempting reconnection...');
        this.isInitialized = false;
        this.client = null;
        this.initialize().catch(err => {
          logger.error(`Reconnection failed: ${err.message}`);
        });
      }
    }, finalDelay);
  }

  _startWatchdog() {
    this._stopWatchdog();
    if (this._shuttingDown) return;

    this._watchdogTimer = setInterval(async () => {
      if (this._shuttingDown || this.status !== 'connected') return;

      try {
        const timeout = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('WATCHDOG_TIMEOUT')), WATCHDOG_TIMEOUT)
        );
        const state = await Promise.race([this.client.getState(), timeout]);
        if (state === 'DISCONNECTED' || state === 'UNPAIRED') {
          logger.warn('Watchdog detected disconnected state');
          this.status = 'disconnected';
          if (logger.io) {
            logger.io.emit('whatsapp:status', { status: 'disconnected', reason: 'watchdog' });
          }
          this._scheduleReconnect();
        }
      } catch (err) {
        if (this._shuttingDown) return;
        logger.warn(`Watchdog: ${err.message}`);
        if (this.status === 'connected') {
          try {
            await this.client.destroy();
          } catch (e) {}
          this.status = 'disconnected';
          this.isInitialized = false;
          this.client = null;
          if (logger.io) {
            logger.io.emit('whatsapp:status', { status: 'disconnected', reason: 'watchdog_recovery' });
          }
          this._scheduleReconnect();
        }
      }
    }, WATCHDOG_INTERVAL);
  }

  _stopWatchdog() {
    if (this._watchdogTimer) {
      clearInterval(this._watchdogTimer);
      this._watchdogTimer = null;
    }
  }

  getStatus() {
    return this.status;
  }

  getQR() {
    return this.qrCodeData;
  }

  getRawClient() {
    return this.client;
  }

  isConnected() {
    return this.status === 'connected' && this.client !== null;
  }

  async getClient() {
    if (!this.client || !this.isInitialized) {
      await this.initialize();
    }
    return this.client;
  }

  async ensureConnected() {
    if (this.status === 'connected' && this.client) return true;

    if (!this.isInitialized) {
      await this.initialize();
    }

    for (let i = 0; i < 10; i++) {
      if (this.status === 'connected') return true;
      await new Promise(r => setTimeout(r, 2000));
    }
    return this.status === 'connected';
  }

  async disconnect() {
    this._shuttingDown = true;
    this._stopWatchdog();

    if (this.client) {
      try {
        await this.client.destroy();
      } catch (e) {}
      this.client = null;
    }

    this.status = 'disconnected';
    this.isInitialized = false;
    logger.info('WhatsApp client disconnected');
  }
}

module.exports = new WhatsAppService();
