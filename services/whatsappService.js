const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const path = require('path');
const fs = require('fs');
const logger = require('./logger');

const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAY_BASE = 5000;
const WATCHDOG_INTERVAL = 30000;
const WATCHDOG_TIMEOUT = 15000;

const isWindows = process.platform === 'win32';
const isRailway = !!process.env.RAILWAY_SERVICE_ID;

const PUPPETEER_OPTIONS = {
  headless: true,
  executablePath: (() => {
    try { return require('puppeteer').executablePath(); } catch (e) { return undefined; }
  })(),
  args: [
    '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
    '--disable-gpu', '--disable-accelerated-2d-canvas', '--no-first-run',
    '--no-zygote', '--disable-extensions',
    '--disable-background-networking', '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows', '--disable-sync',
    '--disable-translate', '--metrics-recording-only', '--mute-audio',
    '--hide-scrollbars', '--disable-component-update', '--disable-default-apps',
    '--disable-domain-reliability', '--disable-ipc-flooding-protection',
    '--disable-print-preview', '--disable-site-isolation-trials',
    ...(isRailway ? ['--single-process', '--max_old_space_size=512'] : []),
    ...(isWindows ? [] : ['--disable-setuid-sandbox'])
  ]
};

class WhatsAppManager {
  constructor() {
    this._users = new Map();
    this._shuttingDown = false;
  }

  _getUserState(userId) {
    if (!this._users.has(userId)) {
      this._users.set(userId, {
        client: null,
        status: 'disconnected',
        qrCode: null,
        isInitialized: false,
        reconnectAttempts: 0,
        watchdogTimer: null,
        shuttingDown: false
      });
    }
    return this._users.get(userId);
  }

  _emit(userId, event, data) {
    if (logger.io) {
      logger.io.to(userId).emit(event, data);
    }
  }

  _cleanupStaleSession(userId) {
    const sessionDir = path.join(__dirname, '..', 'sessions', userId);
    if (!fs.existsSync(sessionDir)) return;
    const lockFiles = ['SingletonLock', 'SingletonSocket', 'SingletonCookie'];
    for (const file of lockFiles) {
      const fp = path.join(sessionDir, `session-${userId}`, file);
      try {
        if (fs.existsSync(fp)) {
          fs.unlinkSync(fp);
          logger.forUser(userId).info(`[${userId}] Removed stale lock file: ${file}`);
        }
      } catch (e) {
        logger.forUser(userId).warn(`[${userId}] Could not remove ${file}: ${e.message}`);
      }
    }
  }

  async initialize(userId) {
    if (this._shuttingDown) return;
    const state = this._getUserState(userId);
    if (state.shuttingDown) return;

    // Destroy existing client if any
    if (state.client) {
      try { await state.client.destroy(); } catch (e) {}
      state.client = null;
      state.isInitialized = false;
    }

    // Clean up stale Chromium lock files from previous crashes
    this._cleanupStaleSession(userId);

    logger.forUser(userId).info(`[${userId}] Initializing WhatsApp...`);

    state.client = new Client({
      authStrategy: new LocalAuth({
        clientId: userId,
        dataPath: path.join(__dirname, '..', 'sessions', userId)
      }),
      puppeteer: PUPPETEER_OPTIONS,
      webVersionCache: { type: 'none' },
      authTimeoutMs: 120000
    });

    this._attachHandlers(userId, state);

    try {
      await state.client.initialize();
      state.isInitialized = true;
      state.reconnectAttempts = 0;
      logger.forUser(userId).info(`[${userId}] WhatsApp initialized`);
      this._startWatchdog(userId, state);
    } catch (err) {
      logger.forUser(userId).error(`[${userId}] Init failed: ${err.message || err}`);
      state.status = 'disconnected';
      state.isInitialized = false;
      state.client = null;
    }
  }

  _attachHandlers(userId, state) {
    const c = state.client;
    if (!c) return;

    c.on('qr', async (qr) => {
      state.status = 'qr';
      state.qrCode = qr;
      try {
        const qrImage = await qrcode.toDataURL(qr);
        this._emit(userId, 'whatsapp:qr', { qr: qrImage, raw: qr });
        this._emit(userId, 'whatsapp:status', { status: 'qr', userId });
      } catch (err) {
        logger.forUser(userId).error(`[${userId}] QR error: ${err.message}`);
      }
    });

    c.on('ready', () => {
      state.status = 'connected';
      state.qrCode = null;
      state.reconnectAttempts = 0;
      logger.forUser(userId).success(`[${userId}] WhatsApp connected`);
      this._emit(userId, 'whatsapp:status', { status: 'connected', userId });
    });

    c.on('authenticated', () => {
      logger.forUser(userId).info(`[${userId}] Authenticated`);
    });

    c.on('auth_failure', (msg) => {
      state.status = 'disconnected';
      logger.forUser(userId).error(`[${userId}] Auth failure: ${msg}`);
      this._emit(userId, 'whatsapp:status', { status: 'disconnected', reason: 'auth_failure', userId });
      this._scheduleReconnect(userId, state);
    });

    c.on('disconnected', (reason) => {
      state.status = 'disconnected';
      logger.forUser(userId).warn(`[${userId}] Disconnected: ${reason || 'unknown'}`);
      this._emit(userId, 'whatsapp:status', { status: 'disconnected', reason, userId });
      if (!this._shuttingDown && !state.shuttingDown) {
        this._scheduleReconnect(userId, state);
      }
    });
  }

  _scheduleReconnect(userId, state) {
    if (this._shuttingDown || state.shuttingDown) return;
    if (state.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      logger.forUser(userId).error(`[${userId}] Max reconnects reached`);
      return;
    }

    state.reconnectAttempts++;
    const delay = Math.min(RECONNECT_DELAY_BASE * Math.pow(2, state.reconnectAttempts - 1), 60000);

    logger.forUser(userId).info(`[${userId}] Reconnecting in ${Math.round(delay / 1000)}s (${state.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})`);

    setTimeout(() => {
      if (!this._shuttingDown && !state.shuttingDown) {
        state.isInitialized = false;
        state.client = null;
        this.initialize(userId).catch(err => {
          logger.forUser(userId).error(`[${userId}] Reconnect failed: ${err.message}`);
        });
      }
    }, delay);
  }

  _startWatchdog(userId, state) {
    this._stopWatchdog(userId, state);
    if (this._shuttingDown || state.shuttingDown) return;

    state.watchdogTimer = setInterval(async () => {
      if (this._shuttingDown || state.shuttingDown || state.status !== 'connected') return;

      try {
        const timeout = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('WATCHDOG_TIMEOUT')), WATCHDOG_TIMEOUT)
        );
        const s = await Promise.race([state.client.getState(), timeout]);
        if (s === 'DISCONNECTED' || s === 'UNPAIRED') {
          logger.forUser(userId).warn(`[${userId}] Watchdog: disconnected`);
          state.status = 'disconnected';
          this._emit(userId, 'whatsapp:status', { status: 'disconnected', reason: 'watchdog', userId });
          this._scheduleReconnect(userId, state);
        }
      } catch (err) {
        if (this._shuttingDown || state.shuttingDown) return;
        logger.forUser(userId).warn(`[${userId}] Watchdog: ${err.message}`);
        if (state.status === 'connected') {
          try { await state.client.destroy(); } catch (e) {}
          state.status = 'disconnected';
          state.isInitialized = false;
          state.client = null;
          this._emit(userId, 'whatsapp:status', { status: 'disconnected', reason: 'watchdog_recovery', userId });
          this._scheduleReconnect(userId, state);
        }
      }
    }, WATCHDOG_INTERVAL);
  }

  _stopWatchdog(userId, state) {
    if (state.watchdogTimer) {
      clearInterval(state.watchdogTimer);
      state.watchdogTimer = null;
    }
  }

  getStatus(userId) {
    const state = this._users.get(userId);
    if (!state) return 'disconnected';
    return state.status;
  }

  getQR(userId) {
    const state = this._users.get(userId);
    return state?.qrCode || null;
  }

  getClient(userId) {
    const state = this._users.get(userId);
    return state?.client || null;
  }

  isConnected(userId) {
    const state = this._users.get(userId);
    return state?.status === 'connected' && state?.client !== null;
  }

  async ensureConnected(userId) {
    const state = this._getUserState(userId);
    if (state.status === 'connected' && state.client) return true;

    if (!state.isInitialized) {
      await this.initialize(userId);
    }

    for (let i = 0; i < 15; i++) {
      if (state.status === 'connected') return true;
      await new Promise(r => setTimeout(r, 2000));
    }
    return state.status === 'connected';
  }

  async disconnect(userId) {
    const state = this._users.get(userId);
    if (!state) return;

    state.shuttingDown = true;
    this._stopWatchdog(userId, state);

    if (state.client) {
      try { await state.client.destroy(); } catch (e) {}
      state.client = null;
    }

    state.status = 'disconnected';
    state.isInitialized = false;
    logger.forUser(userId).info(`[${userId}] WhatsApp disconnected`);
  }

  async disconnectAll() {
    this._shuttingDown = true;
    for (const [userId] of this._users) {
      await this.disconnect(userId);
    }
    this._users.clear();
  }

  getAllStatus() {
    const statuses = {};
    for (const [userId, state] of this._users) {
      statuses[userId] = state.status;
    }
    return statuses;
  }
}

module.exports = new WhatsAppManager();
