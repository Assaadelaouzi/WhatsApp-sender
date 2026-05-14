const WhatsAppService = require('../services/whatsappService');

function setupSocket(io) {
  WhatsAppService.setIO(io);

  io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);

    socket.emit('whatsapp:status', {
      status: WhatsAppService.getStatus(),
      qr: WhatsAppService.getQR()
    });

    socket.on('disconnect', () => {
      console.log('Client disconnected:', socket.id);
    });
  });
}

module.exports = setupSocket;
