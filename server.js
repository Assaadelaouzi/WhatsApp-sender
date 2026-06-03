const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const indexRoutes = require('./routes/index');
const authRoutes = require('./routes/auth');
const apiRoutes = require('./routes/api');
const adminRoutes = require('./routes/admin');
const WhatsAppService = require('./services/whatsappService');
const CampaignManager = require('./services/campaignManager');
const logger = require('./services/logger');
const db = require('./database/dbService');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { verifyAccessToken } = require('./services/tokenService');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  pingTimeout: 60000,
  pingInterval: 25000,
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

const SALT_ROUNDS = 12;

function seedSuperAdmin() {
  const users = db.readAll('users');
  const superAdminExists = users.some(u => u.email === 'admin@admin.com');
  if (!superAdminExists) {
    bcrypt.hash('admin@2026_!Whatssap', SALT_ROUNDS).then(hash => {
      const admin = {
        id: uuidv4(),
        name: 'Super Admin',
        email: 'admin@admin.com',
        password: hash,
        role: 'super_admin',
        createdAt: new Date().toISOString(),
        lastLogin: null
      };
      db.insert('users', admin);
      console.log('Seeded super admin: admin@admin.com');

      const dirs = [
        path.join(__dirname, 'storage', 'uploads', admin.id),
        path.join(__dirname, 'storage', 'reports', admin.id),
        path.join(__dirname, 'sessions', admin.id)
      ];
      for (const d of dirs) {
        if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
      }
    }).catch(err => {
      console.error('Failed to seed super admin:', err.message);
    });
  } else {
    console.log('Super admin already exists');
  }
}

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));
app.use(cookieParser());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use('/', indexRoutes);
app.use('/api/auth', authRoutes);
app.use('/api', apiRoutes);
app.use('/admin', adminRoutes);

io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token ||
      socket.handshake.query?.token ||
      extractCookie(socket.handshake.headers.cookie, 'accessToken');

    if (token) {
      const decoded = verifyAccessToken(token);
      socket.userId = decoded.userId;
      socket.userEmail = decoded.email;
    }
    next();
  } catch (err) {
    next();
  }
});

function extractCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`${name}=([^;]+)`));
  return match ? match[1] : null;
}

io.on('connection', (socket) => {
  logger.setIO(io);

  if (socket.userId) {
    socket.join(socket.userId);
    logger.info(`Socket ${socket.id} joined room ${socket.userId}`);

    socket.emit('whatsapp:status', {
      status: WhatsAppService.getStatus(socket.userId),
      connected: WhatsAppService.isConnected(socket.userId),
      qr: WhatsAppService.getQR(socket.userId),
      userId: socket.userId
    });

    const cs = CampaignManager.getStatus(socket.userId);
    if (cs.hasCampaign) {
      socket.emit('message:stats', cs.stats || {});
    }

    const history = CampaignManager.getHistory(socket.userId);
    if (history.length > 0) socket.emit('campaign:history', history);
  }

  socket.on('disconnect', () => {});
});

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    userCount: db.count('users')
  });
});

app.get('/403', (req, res) => {
  res.status(403).sendFile(path.join(__dirname, 'public', '403.html'));
});

app.use((req, res) => {
  if (req.accepts('html')) {
    res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
  } else {
    res.status(404).json({ success: false, error: 'Not found' });
  }
});

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ success: false, error: 'Internal server error' });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);

  ['uploads', 'reports', 'sessions', 'storage/uploads', 'storage/reports'].forEach(dir => {
    const p = path.join(__dirname, dir);
    if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
  });

  seedSuperAdmin();
});

function cleanup() {
  console.log('\nShutting down...');
  WhatsAppService.disconnectAll().catch((e) => { console.error(`Cleanup disconnect error: ${e.message}`); });
  server.close(() => { process.exit(0); });
  setTimeout(() => process.exit(1), 10000);
}

process.on('SIGTERM', cleanup);
process.on('SIGINT', cleanup);
process.on('uncaughtException', (err) => console.error('Uncaught:', err));
process.on('unhandledRejection', (reason) => console.error('Unhandled:', reason));
