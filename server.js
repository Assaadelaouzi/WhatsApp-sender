const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const indexRoutes = require('./routes/index');
const apiRoutes = require('./routes/api');
const WhatsAppService = require('./services/whatsappService');
const CampaignManager = require('./services/campaignManager');
const logger = require('./services/logger');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  pingTimeout: 60000,
  pingInterval: 25000
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use('/', indexRoutes);
app.use('/api', apiRoutes);

io.on('connection', (socket) => {
  logger.setIO(io);
  CampaignManager.getStatus();

  socket.emit('whatsapp:status', {
    status: WhatsAppService.getStatus(),
    connected: WhatsAppService.isConnected(),
    qr: WhatsAppService.getQR()
  });

  const cs = CampaignManager.getStatus();
  if (cs.hasCampaign) {
    socket.emit('message:stats', cs.stats || {});
  }

  socket.emit('campaign:history', CampaignManager.getHistory());

  socket.on('disconnect', () => {});
});

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    whatsapp: WhatsAppService.getStatus(),
    campaign: CampaignManager.getStatus()?.stats || {}
  });
});

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ success: false, error: 'Internal server error' });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);

  ['uploads', 'reports', 'sessions'].forEach(dir => {
    const p = path.join(__dirname, dir);
    if (!fs.existsSync(p)) {
      fs.mkdirSync(p, { recursive: true });
    }
  });

  WhatsAppService.initialize().catch(err => {
    console.error('Initial WhatsApp init failed:', err.message);
  });
});

function cleanup() {
  console.log('\nShutting down gracefully...');
  CampaignManager.stop();
  WhatsAppService.disconnect().catch(() => {});
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000);
}

process.on('SIGTERM', cleanup);
process.on('SIGINT', cleanup);
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});
