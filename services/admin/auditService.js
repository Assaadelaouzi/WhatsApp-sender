const { v4: uuidv4 } = require('uuid');
const db = require('../../database/dbService');

class AuditService {
  log(type, userId, userEmail, action, details = {}) {
    try {
      const entry = {
        id: uuidv4(),
        type,
        userId: userId || 'system',
        userEmail: userEmail || 'system',
        action,
        details,
        ip: details.ip || '',
        timestamp: new Date().toISOString()
      };
      db.insert('logs', entry);
      return entry;
    } catch (err) {
      console.error('Audit log error:', err.message);
    }
  }

  getLogs(limit = 100, filter = {}) {
    try {
      let logs = db.readAll('logs');
      if (filter.type) logs = logs.filter(l => l.type === filter.type);
      if (filter.userId) logs = logs.filter(l => l.userId === filter.userId);
      return logs.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, limit);
    } catch {
      return [];
    }
  }

  getRecentLogs(minutes = 60) {
    const cutoff = Date.now() - minutes * 60 * 1000;
    return this.getLogs(500).filter(l => new Date(l.timestamp).getTime() > cutoff);
  }

  getStats() {
    try {
      const logs = db.readAll('logs');
      return {
        total: logs.length,
        logins: logs.filter(l => l.type === 'login').length,
        campaigns: logs.filter(l => l.type === 'campaign').length,
        adminActions: logs.filter(l => l.type === 'admin_action').length,
        uploads: logs.filter(l => l.type === 'upload').length,
        errors: logs.filter(l => l.type === 'error').length,
        last24h: logs.filter(l => {
          const age = Date.now() - new Date(l.timestamp).getTime();
          return age < 24 * 60 * 60 * 1000;
        }).length
      };
    } catch {
      return { total: 0, logins: 0, campaigns: 0, adminActions: 0, uploads: 0, errors: 0, last24h: 0 };
    }
  }
}

module.exports = new AuditService();
