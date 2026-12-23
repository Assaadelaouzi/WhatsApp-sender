const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');
const db = require('../../database/dbService');
const WhatsAppService = require('../../services/whatsappService');
const AuditService = require('../../services/admin/auditService');
const ReportService = require('../../services/admin/reportService');
const EmailService = require('../../services/admin/emailService');

const SALT_ROUNDS = 12;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function _validatePassword(password) {
  const errors = [];
  if (password.length < 8) errors.push('Password must be at least 8 characters');
  if (!/[a-z]/.test(password)) errors.push('Password must contain a lowercase letter');
  if (!/[A-Z]/.test(password)) errors.push('Password must contain an uppercase letter');
  if (!/\d/.test(password)) errors.push('Password must contain a number');
  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) errors.push('Password must contain a special character');
  return errors;
}

function _adminLog(req, action, details = {}) {
  AuditService.log('admin_action', req.user.userId, req.user.email, action, { ...details, ip: req.ip });
}

// ─── Dashboard Stats ────────────────────────────────────────────
exports.getStats = (req, res) => {
  try {
    const users = db.readAll('users');
    const campaigns = db.readAll('campaigns');
    const logs = db.readAll('logs');
    const uploads = db.readAll('uploads');

    const totalSent = campaigns.reduce((s, c) => s + (c.stats?.sent || 0), 0);
    const totalFailed = campaigns.reduce((s, c) => s + (c.stats?.failed || 0), 0);

    const allStatuses = WhatsAppService.getAllStatus();
    const activeSessions = Object.values(allStatuses).filter(s => s === 'connected').length;

    res.json({
      success: true,
      stats: {
        users: { total: users.length, active: users.filter(u => u.lastLogin).length, suspended: users.filter(u => u.suspended).length },
        campaigns: {
          total: campaigns.length,
          running: campaigns.filter(c => c.status === 'running').length,
          paused: campaigns.filter(c => c.status === 'paused').length,
          completed: campaigns.filter(c => c.status === 'completed').length,
          stopped: campaigns.filter(c => c.status === 'stopped').length
        },
        messages: { sent: totalSent, failed: totalFailed },
        whatsapp: { activeSessions, totalSessions: Object.keys(allStatuses).length, statuses: allStatuses },
        uploads: { total: uploads.length, contacts: uploads.reduce((s, u) => s + (u.contactCount || 0), 0) },
        logs: AuditService.getStats(),
        server: {
          uptime: process.uptime(),
          memory: process.memoryUsage(),
          node: process.version
        }
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

// ─── Users Management ──────────────────────────────────────────
exports.getUsers = (req, res) => {
  try {
    const users = db.readAll('users');
    const { search, role, suspended } = req.query;

    let filtered = users;
    if (search) {
      const q = search.toLowerCase();
      filtered = filtered.filter(u => u.name?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q));
    }
    if (role) filtered = filtered.filter(u => u.role === role);
    if (suspended !== undefined) filtered = filtered.filter(u => !!u.suspended === (suspended === 'true'));

    const result = filtered.map(u => ({
      id: u.id, name: u.name, email: u.email, role: u.role,
      suspended: !!u.suspended, createdAt: u.createdAt, lastLogin: u.lastLogin,
      whatsappStatus: WhatsAppService.getStatus(u.id)
    }));

    _adminLog(req, 'Viewed users list');
    res.json({ success: true, users: result, total: result.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.getUser = (req, res) => {
  try {
    const user = db.findById('users', req.params.id);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const campaigns = db.findWhere('campaigns', c => c.userId === user.id);
    const logs = AuditService.getLogs(50, { userId: user.id });

    res.json({
      success: true,
      user: { ...user, password: undefined },
      campaigns: {
        total: campaigns.length,
        completed: campaigns.filter(c => c.status === 'completed').length,
        stats: {
          sent: campaigns.reduce((s, c) => s + (c.stats?.sent || 0), 0),
          failed: campaigns.reduce((s, c) => s + (c.stats?.failed || 0), 0)
        }
      },
      logs,
      whatsappStatus: WhatsAppService.getStatus(user.id)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.createUser = async (req, res) => {
  try {
    const { name, email, password, role } = req.body;
    if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string' || !name.trim() || !email || !password) {
      return res.status(400).json({ success: false, error: 'Name, email, password required' });
    }

    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({ success: false, error: 'Invalid email format' });
    }

    const pwErrors = _validatePassword(password);
    if (pwErrors.length > 0) {
      return res.status(400).json({ success: false, error: pwErrors[0] });
    }

    const existing = db.findWhere('users', u => u.email === email.toLowerCase().trim());
    if (existing.length > 0) {
      return res.status(400).json({ success: false, error: 'Email already exists' });
    }

    const hashed = await bcrypt.hash(password, SALT_ROUNDS);
    const user = {
      id: uuidv4(), name: name.trim(), email: email.toLowerCase().trim(),
      password: hashed, role: role === 'super_admin' ? 'super_admin' : 'user',
      suspended: false, createdAt: new Date().toISOString(), lastLogin: null
    };

    db.insert('users', user);

    ['storage/uploads', 'storage/reports', 'sessions'].forEach(dir => {
      const p = path.join(__dirname, '..', '..', dir, user.id);
      if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
    });

    _adminLog(req, `Created user ${user.email}`, { userId: user.id, role: user.role });
    res.json({ success: true, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.updateUser = async (req, res) => {
  try {
    const { name, role, suspended } = req.body;
    const user = db.findById('users', req.params.id);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const updates = {};
    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
        return res.status(400).json({ success: false, error: 'Invalid name' });
      }
      updates.name = name.trim();
    }
    if (role !== undefined && role !== user.role) {
      if (!['user', 'super_admin'].includes(role)) return res.status(400).json({ success: false, error: 'Invalid role' });
      if (user.id === req.user.userId) return res.status(403).json({ success: false, error: 'You cannot change your own role' });
      updates.role = role;
    }
    if (suspended !== undefined) {
      if (typeof suspended !== 'boolean') return res.status(400).json({ success: false, error: 'Invalid suspended value' });
      if (suspended && user.role === 'super_admin') return res.status(403).json({ success: false, error: 'Cannot suspend super admin' });
      updates.suspended = suspended;
    }

    if (Object.keys(updates).length > 0) {
      db.update('users', req.params.id, updates);
      _adminLog(req, `Updated user ${user.email}`, updates);
    }

    res.json({ success: true, message: 'User updated' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.deleteUser = (req, res) => {
  try {
    const user = db.findById('users', req.params.id);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });
    if (user.role === 'super_admin') return res.status(403).json({ success: false, error: 'Cannot delete super admin' });

    db.deleteById('users', req.params.id);
    WhatsAppService.disconnect(req.params.id).catch((e) => { console.error(`Disconnect error for ${req.params.id}: ${e.message}`); });

    ['storage/uploads', 'storage/reports', 'sessions'].forEach(dir => {
      const p = path.join(__dirname, '..', '..', dir, user.id);
      if (fs.existsSync(p)) try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) {}
    });

    _adminLog(req, `Deleted user ${user.email}`, { userId: user.id });
    res.json({ success: true, message: 'User deleted' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.suspendUser = (req, res) => {
  try {
    const user = db.findById('users', req.params.id);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });
    if (user.role === 'super_admin') return res.status(403).json({ success: false, error: 'Cannot suspend super admin' });

    const suspended = !user.suspended;
    db.update('users', req.params.id, { suspended });
    _adminLog(req, `${suspended ? 'Suspended' : 'Unsuspended'} user ${user.email}`);
    res.json({ success: true, suspended });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.resetPassword = async (req, res) => {
  try {
    const { newPassword } = req.body;
    if (typeof newPassword !== 'string' || !newPassword) {
      return res.status(400).json({ success: false, error: 'Password is required' });
    }
    const pwErrors = _validatePassword(newPassword);
    if (pwErrors.length > 0) {
      return res.status(400).json({ success: false, error: pwErrors[0] });
    }
    const user = db.findById('users', req.params.id);
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    const hashed = await bcrypt.hash(newPassword, SALT_ROUNDS);
    // Also sign the user out everywhere: old refresh tokens stop working.
    db.update('users', req.params.id, { password: hashed, refreshToken: null, tokenVersion: (user.tokenVersion || 0) + 1 });
    _adminLog(req, `Reset password for ${user.email}`);
    res.json({ success: true, message: 'Password reset' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

// ─── Campaigns Monitoring ──────────────────────────────────────
exports.getCampaigns = (req, res) => {
  try {
    const campaigns = db.readAll('campaigns');
    const { status, userId, search } = req.query;
    let filtered = campaigns;

    if (status) filtered = filtered.filter(c => c.status === status);
    if (userId) filtered = filtered.filter(c => c.userId === userId);
    if (search) {
      const q = search.toLowerCase();
      filtered = filtered.filter(c => c.message?.toLowerCase().includes(q) || c.userId?.toLowerCase().includes(q));
    }

    const users = db.readAll('users');
    const enriched = filtered.map(c => {
      const u = users.find(u2 => u2.id === c.userId);
      return { ...c, userName: u?.name || 'Unknown', userEmail: u?.email || '' };
    });

    res.json({
      success: true,
      campaigns: enriched.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 200),
      total: enriched.length
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.getActiveCampaigns = (req, res) => {
  try {
    const campaigns = db.readAll('campaigns').filter(c => c.status === 'running' || c.status === 'paused');
    res.json({ success: true, campaigns });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

// ─── Uploads Management ────────────────────────────────────────
exports.getUploads = (req, res) => {
  try {
    const uploads = db.readAll('uploads');
    const { userId } = req.query;
    let filtered = uploads;
    if (userId) filtered = filtered.filter(u => u.userId === userId);

    const users = db.readAll('users');
    const enriched = filtered.map(u => {
      const user = users.find(x => x.id === u.userId);
      return { ...u, contacts: undefined, userName: user?.name || 'Unknown', userEmail: user?.email || '' };
    });

    res.json({
      success: true,
      uploads: enriched.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt)).slice(0, 200)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.getUploadContacts = (req, res) => {
  try {
    const uploads = db.readAll('uploads');
    const upload = uploads.find(u => u.id === req.params.id);
    if (!upload) return res.status(404).json({ success: false, error: 'Upload not found' });
    res.json({ success: true, contacts: upload.contacts || [], total: (upload.contacts || []).length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.deleteUpload = (req, res) => {
  try {
    const uploads = db.readAll('uploads');
    const upload = uploads.find(u => u.id === req.params.id);
    if (!upload) return res.status(404).json({ success: false, error: 'Upload not found' });

    if (upload.filePath && fs.existsSync(upload.filePath)) {
      try { fs.unlinkSync(upload.filePath); } catch (e) {}
    }

    db.deleteById('uploads', req.params.id);
    _adminLog(req, `Deleted upload ${upload.fileName}`);
    res.json({ success: true, message: 'Upload deleted' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.downloadUpload = (req, res) => {
  try {
    const uploads = db.readAll('uploads');
    const upload = uploads.find(u => u.id === req.params.id);
    if (!upload || !upload.filePath || !fs.existsSync(upload.filePath)) {
      return res.status(404).json({ success: false, error: 'File not found' });
    }
    res.download(upload.filePath, upload.fileName);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

// ─── Reports ───────────────────────────────────────────────────
exports.getReports = (req, res) => {
  try {
    const reports = ReportService.getReports(parseInt(req.query.limit) || 50);
    res.json({ success: true, reports });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.generateReport = (req, res) => {
  try {
    const { type, userId } = req.body;
    let report;
    switch (type) {
      case 'daily': report = ReportService.generateDailyReport(); break;
      case 'user':
        if (!userId) return res.status(400).json({ success: false, error: 'userId required' });
        report = ReportService.generateUserReport(userId);
        break;
      case 'system': report = ReportService.generateSystemReport(); break;
      default: return res.status(400).json({ success: false, error: 'Invalid report type' });
    }
    _adminLog(req, `Generated ${type} report`);
    res.json({ success: true, report });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.getReport = (req, res) => {
  try {
    const reports = db.readAll('reports');
    const report = reports.find(r => r.id === req.params.id);
    if (!report) return res.status(404).json({ success: false, error: 'Report not found' });
    res.json({ success: true, report });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.deleteReport = (req, res) => {
  try {
    ReportService.deleteReport(req.params.id);
    _adminLog(req, 'Deleted report');
    res.json({ success: true, message: 'Report deleted' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.sendReportEmail = async (req, res) => {
  try {
    const { reportId } = req.body;
    let report;
    if (reportId) {
      const reports = db.readAll('reports');
      report = reports.find(r => r.id === reportId);
      if (!report) return res.status(404).json({ success: false, error: 'Report not found' });
    } else {
      report = ReportService.generateDailyReport();
    }
    const sent = await EmailService.sendDailyReport(report);
    _adminLog(req, sent ? 'Sent report email' : 'Failed to send report email');
    res.json({ success: sent, message: sent ? 'Email sent' : 'Email sending failed. Check SMTP config.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

// ─── Logs ──────────────────────────────────────────────────────
exports.getLogs = (req, res) => {
  try {
    const { type, userId, limit } = req.query;
    const logs = AuditService.getLogs(parseInt(limit) || 200, { type, userId });
    res.json({ success: true, logs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.deleteLogs = (req, res) => {
  try {
    db.writeAll('logs', []);
    _adminLog(req, 'Cleared all audit logs');
    res.json({ success: true, message: 'Logs cleared' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

// ─── WhatsApp Sessions ─────────────────────────────────────────
exports.getWhatsAppSessions = (req, res) => {
  try {
    const users = db.readAll('users');
    const sessions = users.map(u => ({
      userId: u.id,
      userName: u.name,
      userEmail: u.email,
      status: WhatsAppService.getStatus(u.id),
      connected: WhatsAppService.isConnected(u.id)
    }));
    res.json({ success: true, sessions });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

exports.disconnectSession = async (req, res) => {
  try {
    await WhatsAppService.disconnect(req.params.id);
    _adminLog(req, `Disconnected WhatsApp session for user ${req.params.id}`);
    res.json({ success: true, message: 'Session disconnected' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};
