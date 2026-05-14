const { v4: uuidv4 } = require('uuid');
const db = require('../../database/dbService');
const AuditService = require('./auditService');

class ReportService {
  generateDailyReport() {
    const users = db.readAll('users');
    const campaigns = db.readAll('campaigns');
    const logs = db.readAll('logs');
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();

    const todayCampaigns = campaigns.filter(c => c.createdAt >= todayStart);
    const todayLogs = logs.filter(l => l.timestamp >= todayStart);
    const todayLogins = todayLogs.filter(l => l.type === 'login');

    const totalSent = campaigns.reduce((sum, c) => sum + (c.stats?.sent || 0), 0);
    const totalFailed = campaigns.reduce((sum, c) => sum + (c.stats?.failed || 0), 0);
    const totalSkipped = campaigns.reduce((sum, c) => sum + (c.stats?.skipped || 0), 0);

    const report = {
      id: uuidv4(),
      type: 'daily',
      title: `Daily Report - ${now.toLocaleDateString()}`,
      generatedAt: now.toISOString(),
      data: {
        users: {
          total: users.length,
          active: users.filter(u => u.lastLogin).length,
          newToday: users.filter(u => u.createdAt >= todayStart).length
        },
        campaigns: {
          total: campaigns.length,
          today: todayCampaigns.length,
          active: campaigns.filter(c => c.status === 'running' || c.status === 'paused').length,
          completed: campaigns.filter(c => c.status === 'completed').length
        },
        messages: {
          sent: totalSent,
          failed: totalFailed,
          skipped: totalSkipped,
          total: totalSent + totalFailed + totalSkipped
        },
        logins: {
          today: todayLogins.length,
          unique: new Set(todayLogins.map(l => l.userId)).size
        },
        logs: {
          today: todayLogs.length,
          errors: todayLogs.filter(l => l.type === 'error').length
        }
      }
    };

    try {
      db.insert('reports', report);
    } catch (err) {
      console.error('Report save error:', err.message);
    }

    return report;
  }

  generateUserReport(userId) {
    const users = db.readAll('users');
    const user = users.find(u => u.id === userId);
    if (!user) return null;

    const campaigns = db.readAll('campaigns').filter(c => c.userId === userId);
    const logs = db.readAll('logs').filter(l => l.userId === userId);

    const report = {
      id: uuidv4(),
      type: 'user_report',
      title: `User Report - ${user.email}`,
      generatedAt: new Date().toISOString(),
      data: {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          createdAt: user.createdAt,
          lastLogin: user.lastLogin
        },
        campaigns: {
          total: campaigns.length,
          completed: campaigns.filter(c => c.status === 'completed').length,
          stats: {
            sent: campaigns.reduce((s, c) => s + (c.stats?.sent || 0), 0),
            failed: campaigns.reduce((s, c) => s + (c.stats?.failed || 0), 0),
            skipped: campaigns.reduce((s, c) => s + (c.stats?.skipped || 0), 0)
          }
        },
        activity: {
          totalLogs: logs.length,
          logins: logs.filter(l => l.type === 'login').length,
          lastAction: logs.length > 0 ? logs.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0] : null
        }
      }
    };

    try {
      db.insert('reports', report);
    } catch (err) {
      console.error('User report error:', err.message);
    }

    return report;
  }

  generateSystemReport() {
    const users = db.readAll('users');
    const campaigns = db.readAll('campaigns');
    const logs = db.readAll('logs');
    const uploads = db.readAll('uploads');

    const totalSent = campaigns.reduce((s, c) => s + (c.stats?.sent || 0), 0);
    const totalFailed = campaigns.reduce((s, c) => s + (c.stats?.failed || 0), 0);

    const report = {
      id: uuidv4(),
      type: 'system',
      title: 'System Health Report',
      generatedAt: new Date().toISOString(),
      data: {
        users: { total: users.length, admins: users.filter(u => u.role === 'super_admin').length, regular: users.filter(u => u.role !== 'super_admin').length },
        campaigns: { total: campaigns.length, completed: campaigns.filter(c => c.status === 'completed').length, running: campaigns.filter(c => c.status === 'running').length },
        messages: { sent: totalSent, failed: totalFailed, successRate: totalSent + totalFailed > 0 ? Math.round((totalSent / (totalSent + totalFailed)) * 100) + '%' : 'N/A' },
        uploads: { total: uploads.length, totalContacts: uploads.reduce((s, u) => s + (u.contactCount || 0), 0) },
        logs: { total: logs.length, errors: logs.filter(l => l.type === 'error').length, last24h: logs.filter(l => (Date.now() - new Date(l.timestamp).getTime()) < 86400000).length }
      }
    };

    try {
      db.insert('reports', report);
    } catch (err) {
      console.error('System report error:', err.message);
    }

    return report;
  }

  getReports(limit = 50) {
    try {
      return db.readAll('reports').sort((a, b) => new Date(b.generatedAt) - new Date(a.generatedAt)).slice(0, limit);
    } catch {
      return [];
    }
  }

  deleteReport(reportId) {
    return db.deleteById('reports', reportId);
  }
}

module.exports = new ReportService();
