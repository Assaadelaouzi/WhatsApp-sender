// Live log/stat events are only ever sent to the socket room of the user they
// belong to (see forUser). Logs without a user go to the console only: they can
// contain other users' emails, phone numbers and errors.
class Logger {
  constructor(userId = null, root = null) {
    this._root = root || this;
    this._userId = userId;
    if (!root) {
      this.io = null;
      this.logs = [];
      this.maxLogs = 5000;
      this._scoped = new Map();
    }
  }

  get io() { return this._root === this ? this._io : this._root.io; }
  set io(v) { if (this._root === this) this._io = v; }

  setIO(io) {
    this._root.io = io;
  }

  forUser(userId) {
    if (!userId) return this._root;
    const root = this._root;
    if (!root._scoped.has(userId)) root._scoped.set(userId, new Logger(userId, root));
    return root._scoped.get(userId);
  }

  _formatTimestamp() {
    return new Date().toISOString();
  }

  _send(event, payload) {
    const io = this.io;
    if (io && this._userId) io.to(this._userId).emit(event, payload);
  }

  _store(entry) {
    const root = this._root;
    root.logs.push(this._userId ? { ...entry, userId: this._userId } : entry);
    if (root.logs.length > root.maxLogs) root.logs.shift();
  }

  _log(type, message, data, consoleFn) {
    const entry = { type, message, data, timestamp: this._formatTimestamp() };
    if (consoleFn) consoleFn(message);
    this._send('message:log', entry);
    this._store(entry);
  }

  info(message, data = null) { this._log('info', message, data, (m) => console.log(`[INFO] ${m}`)); }
  success(message, data = null) { this._log('success', message, data, (m) => console.log(`[OK] ${m}`)); }
  warn(message, data = null) { this._log('warn', message, data, (m) => console.warn(`[WARN] ${m}`)); }
  error(message, data = null) { this._log('error', message, data, (m) => console.error(`[ERROR] ${m}`)); }
  sending(message, data = null) { this._log('sending', message, data, null); }

  delay(seconds, data = null) {
    this._log('delay', `Waiting ${seconds}s before next message...`, data, null);
  }

  stats(stats) {
    this._send('message:stats', stats);
  }

  progress(processed, total) {
    const percent = total > 0 ? Math.round((processed / total) * 100) : 0;
    this._send('message:progress', { processed, total, percent });
  }

  complete(data) {
    this._send('message:complete', data);
  }

  getLogs() {
    return this._root.logs;
  }

  clearLogs() {
    this._root.logs = [];
  }
}

module.exports = new Logger();
