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
const crypto = require('crypto');
const { verifyAccessToken } = require('./services/tokenService');

const app = express();
app.disable('x-powered-by');

// Behind Railway's (or any) reverse proxy, trust exactly one hop so req.ip is the
// real client IP: rate limits then apply per client, not to everyone at once.
// Not enabled locally, where trusting X-Forwarded-For would let clients spoof it.
if (process.env.TRUST_PROXY || process.env.RAILWAY_ENVIRONMENT) {
  app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
}

const server = http.createServer(app);
// No wildcard CORS: the dashboard is served from this same origin. Set
// CORS_ORIGIN (comma-separated) only if a different front-end origin needs access.
const corsOrigins = (process.env.CORS_ORIGIN || '').split(',').map(o => o.trim()).filter(Boolean);
const io = new Server(server, {
  pingTimeout: 60000,
  pingInterval: 25000,
  ...(corsOrigins.length ? { cors: { origin: corsOrigins, methods: ['GET', 'POST'], credentials: true } } : {})
});

const SALT_ROUNDS = 12;

// The first super admin comes from ADMIN_EMAIL / ADMIN_PASSWORD. Without
// ADMIN_PASSWORD a random one is generated and printed once to the server log.
// No credentials are kept in the source code.
function seedSuperAdmin() {
  const users = db.readAll('users');
  if (users.some(u => u.role === 'super_admin')) {
    console.log('Super admin already exists');
    return;
  }
  const email = (process.env.ADMIN_EMAIL || 'admin@admin.com').toLowerCase().trim();
  let password = process.env.ADMIN_PASSWORD;
  const generated = !password;
  if (generated) password = crypto.randomBytes(18).toString('base64url') + 'aA1!';
  {
    bcrypt.hash(password, SALT_ROUNDS).then(hash => {
      const admin = {
        id: uuidv4(),
        name: 'Super Admin',
        email,
        password: hash,
        role: 'super_admin',
        createdAt: new Date().toISOString(),
        lastLogin: null
      };
      db.insert('users', admin);
      console.log(`Seeded super admin: ${email}`);
      if (generated) {
        console.log(`Generated super admin password (shown once, change it after login): ${password}`);
      }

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
  }
}

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use('/', indexRoutes);
app.use('/api/auth', authRoutes);
app.use('/api', apiRoutes);
app.use('/admin', adminRoutes);

// Only authenticated, non-suspended users may open a socket. (Tokens are not
// accepted in the query string, where they would end up in proxy logs.)
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token ||
      extractCookie(socket.handshake.headers.cookie, 'accessToken');
    if (!token) return next(new Error('Authentication required'));

    const decoded = verifyAccessToken(token);
    const user = db.findById('users', decoded.userId);
    if (!user || user.suspended) return next(new Error('Authentication required'));

    socket.userId = user.id;
    socket.userEmail = user.email;
    next();
  } catch (err) {
    next(new Error('Authentication required'));
  }
});

function extractCookie(cookieHeader, name) {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1 && part.slice(0, idx).trim() === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch { return null; }
    }
  }
  return null;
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

// Public health check: keep it minimal (no memory or user counts).
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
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
