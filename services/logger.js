class Logger {
  constructor() {
    this.io = null;
    this.buffer = [];
    this.maxBufferSize = 1000;
    this.logs = [];
    this.maxLogs = 5000;
  }

  setIO(io) {
    this.io = io;
  }

  _formatTimestamp() {
    return new Date().toISOString();
  }

  _emit(entry) {
    if (this.io) {
      this.io.emit('message:log', entry);
    }
  }

  _store(entry) {
    this.logs.push(entry);
    if (this.logs.length > this.maxLogs) {
      this.logs.shift();
    }
  }

  info(message, data = null) {
    const entry = {
      type: 'info',
      message,
      data,
      timestamp: this._formatTimestamp()
    };
    console.log(`[INFO] ${message}`);
    this._emit(entry);
    this._store(entry);
  }

  success(message, data = null) {
    const entry = {
      type: 'success',
      message,
      data,
      timestamp: this._formatTimestamp()
    };
    console.log(`[OK] ${message}`);
    this._emit(entry);
    this._store(entry);
  }

  warn(message, data = null) {
    const entry = {
      type: 'warn',
      message,
      data,
      timestamp: this._formatTimestamp()
    };
    console.warn(`[WARN] ${message}`);
    this._emit(entry);
    this._store(entry);
  }

  error(message, data = null) {
    const entry = {
      type: 'error',
      message,
      data,
      timestamp: this._formatTimestamp()
    };
    console.error(`[ERROR] ${message}`);
    this._emit(entry);
    this._store(entry);
  }

  sending(message, data = null) {
    const entry = {
      type: 'sending',
      message,
      data,
      timestamp: this._formatTimestamp()
    };
    this._emit(entry);
    this._store(entry);
  }

  delay(seconds, data = null) {
    const entry = {
      type: 'delay',
      message: `Waiting ${seconds}s before next message...`,
      data,
      timestamp: this._formatTimestamp()
    };
    this._emit(entry);
    this._store(entry);
  }

  stats(stats) {
    if (this.io) {
      this.io.emit('message:stats', stats);
    }
  }

  progress(processed, total) {
    const percent = total > 0 ? Math.round((processed / total) * 100) : 0;
    if (this.io) {
      this.io.emit('message:progress', { processed, total, percent });
    }
  }

  complete(data) {
    if (this.io) {
      this.io.emit('message:complete', data);
    }
  }

  getLogs() {
    return this.logs;
  }

  clearLogs() {
    this.logs = [];
  }
}

module.exports = new Logger();
