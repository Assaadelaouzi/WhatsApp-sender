const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const https = require('https');

const WA_VERSION_URL = 'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.3000.1014516526-alpha.html';

function fetchLatestWaVersion() {
  return new Promise((resolve) => {
    https.get('https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/version.json', (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (json.version) {
            resolve(`https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/${json.version}.html`);
            return;
          }
        } catch (e) {}
        resolve(WA_VERSION_URL);
      });
    }).on('error', () => resolve(WA_VERSION_URL));
  });
}

class WhatsAppService {
  constructor() {
    this.client = null;
    this.status = 'disconnected';
    this.qrCodeData = null;
    this.io = null;
    this.isInitialized = false;
  }

  setIO(io) {
    this.io = io;
  }

  async initialize() {
    if (this.isInitialized) return;

    const webVersionCacheUrl = await fetchLatestWaVersion();

    this.client = new Client({
      authStrategy: new LocalAuth({
        clientId: 'whatsapp-sender',
        dataPath: './sessions'
      }),
      puppeteer: {
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
      },
      webVersionCache: {
        type: 'remote',
        remotePath: webVersionCacheUrl
      }
    });

    this.client.on('qr', async (qr) => {
      this.status = 'qr';
      this.qrCodeData = qr;
      try {
        const qrImage = await qrcode.toDataURL(qr);
        if (this.io) {
          this.io.emit('whatsapp:qr', { qr: qrImage, raw: qr });
        }
      } catch (err) {
        console.error('QR generation error:', err);
      }
    });

    this.client.on('ready', () => {
      this.status = 'connected';
      this.qrCodeData = null;
      console.log('WhatsApp client is ready!');
      if (this.io) {
        this.io.emit('whatsapp:status', { status: 'connected' });
      }
    });

    this.client.on('disconnected', (reason) => {
      this.status = 'disconnected';
      console.log('WhatsApp client disconnected:', reason);
      if (this.io) {
        this.io.emit('whatsapp:status', { status: 'disconnected', reason });
      }
    });

    this.client.on('auth_failure', (msg) => {
      this.status = 'disconnected';
      console.error('Auth failure:', msg);
      if (this.io) {
        this.io.emit('whatsapp:status', { status: 'disconnected', reason: 'auth_failure' });
      }
    });

    try {
      await this.client.initialize();
      this.isInitialized = true;
    } catch (err) {
      console.error('Failed to initialize WhatsApp client:', err);
      this.status = 'disconnected';
    }
  }

  async getClient() {
    if (!this.client) {
      await this.initialize();
    }
    return this.client;
  }

  getStatus() {
    return this.status;
  }

  getQR() {
    return this.qrCodeData;
  }

  async disconnect() {
    if (this.client) {
      try {
        await this.client.destroy();
      } catch (e) {
        // ignore destroy errors
      }
      this.client = null;
      this.isInitialized = false;
      this.status = 'disconnected';
    }
  }
}

module.exports = new WhatsAppService();
