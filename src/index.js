require('dotenv').config();
const http   = require('http');
const { Server } = require('socket.io');
const { createLogger, format, transports } = require('winston');

const PORT         = parseInt(process.env.PORT || '6060');
const CORS_ORIGINS = process.env.CORS_ORIGINS || '*';

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: format.combine(
    format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    format.colorize(),
    format.printf(({ level, message, timestamp }) => `${timestamp} [${level}]: ${message}`)
  ),
  transports: [new transports.Console()],
});

// ── Servidor HTTP + Socket.IO ─────────────────────────────────────────────────
const server = http.createServer();
const io = new Server(server, {
  cors: { origin: CORS_ORIGINS, methods: ['GET', 'POST'] },
});

// ── Registro de impresoras conectadas ─────────────────────────────────────────
// Map: nombre → socket
const printers = new Map();

io.on('connection', (socket) => {
  logger.info(`Socket conectado: ${socket.id}`);

  // ── Print-agent: registrarse ────────────────────────────────────────────────
  socket.on('register_printer', ({ nombre }) => {
    if (!nombre) {
      logger.warn(`register_printer sin nombre desde ${socket.id}`);
      return;
    }

    // Si ya había un socket con ese nombre, lo reemplazamos
    if (printers.has(nombre)) {
      logger.warn(`Impresora "${nombre}" ya estaba registrada — reemplazando conexión`);
    }

    printers.set(nombre, socket.id);
    socket.data.printerName = nombre;
    socket.join(`printer:${nombre}`);

    logger.info(`🖨️  Impresora registrada: "${nombre}" (socket: ${socket.id})`);
    socket.emit('register_ok', { nombre, message: 'Registrado correctamente' });

    // Confirmar estado a todos los frontends
    io.emit('printers_update', getPrintersList());
  });

  // ── Frontend: solicitar impresión ───────────────────────────────────────────
  socket.on('print_request', ({ requestId, printer_id, formato, data }, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const nombre = printer_id || 'default';

    logger.info(`print_request → impresora "${nombre}" | formato: ${formato} | requestId: ${requestId}`);

    if (!printers.has(nombre)) {
      const msg = `Impresora "${nombre}" no está conectada`;
      logger.warn(msg);
      reply({ success: false, error: msg });
      return;
    }

    // Emitir al room de esa impresora
    io.to(`printer:${nombre}`).emit('print_job', {
      requestId,
      formato,
      data,
    });

    // Ack inmediato al frontend: el job fue enrutado
    reply({ success: true, routed: true });
  });

  // ── Frontend: consultar impresoras disponibles ──────────────────────────────
  socket.on('get_printers', (_, ack) => {
    if (typeof ack === 'function') ack(getPrintersList());
  });

  // ── Desconexión ─────────────────────────────────────────────────────────────
  socket.on('disconnect', (reason) => {
    const nombre = socket.data.printerName;
    if (nombre && printers.get(nombre) === socket.id) {
      printers.delete(nombre);
      logger.info(`🖨️  Impresora desconectada: "${nombre}" (${reason})`);
      io.emit('printers_update', getPrintersList());
    } else {
      logger.info(`Socket desconectado: ${socket.id} (${reason})`);
    }
  });
});

// ── Helpers ──────────────────────────────────────────────────────────────────
const getPrintersList = () =>
  Array.from(printers.entries()).map(([nombre, socketId]) => ({
    nombre,
    online: true,
    socketId,
  }));

// ── Arranque ─────────────────────────────────────────────────────────────────
server.listen(PORT, '0.0.0.0', () => {
  logger.info(`✅ eFactura WS Server escuchando en puerto ${PORT}`);
  logger.info(`   CORS: ${CORS_ORIGINS}`);
});

process.on('uncaughtException', (err) => {
  logger.error(`💥 Error no capturado: ${err.message}`);
});
process.on('unhandledRejection', (reason) => {
  logger.error(`💥 Promesa rechazada: ${reason}`);
});
