const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const indexRoutes = require('./routes/index');
const apiRoutes = require('./routes/api');
const setupSocket = require('./sockets/whatsappSocket');
const WhatsAppService = require('./services/whatsappService');
const MessageService = require('./services/messageService');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.use('/', indexRoutes);
app.use('/api', apiRoutes);

io.on('connection', (socket) => {
  WhatsAppService.setIO(io);
  MessageService.setIO(io);

  socket.emit('whatsapp:status', {
    status: WhatsAppService.getStatus(),
    qr: WhatsAppService.getQR()
  });

  socket.on('disconnect', () => {});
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
});
