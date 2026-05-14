const nodemailer = require('nodemailer');

class EmailService {
  constructor() {
    this.transporter = null;
    this._initialized = false;
  }

  init() {
    if (this._initialized) return;
    const host = process.env.SMTP_HOST;
    const port = parseInt(process.env.SMTP_PORT || '587');
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (!host || !user || !pass) {
      console.warn('[EMAIL] SMTP not configured. Email reports disabled. Set SMTP_HOST, SMTP_USER, SMTP_PASS env vars.');
      this._initialized = true;
      return;
    }

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass }
    });

    this._initialized = true;
    console.log('[EMAIL] SMTP configured:', host);
  }

  async sendReport(to, subject, htmlContent) {
    this.init();
    if (!this.transporter) return false;

    try {
      await this.transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER || 'noreply@whatsapp-sender.com',
        to,
        subject,
        html: htmlContent
      });
      console.log('[EMAIL] Report sent to:', to);
      return true;
    } catch (err) {
      console.error('[EMAIL] Send failed:', err.message);
      return false;
    }
  }

  async sendDailyReport(report) {
    const html = this._buildHtmlReport(report);
    return this.sendReport(
      process.env.ADMIN_EMAIL || 'admin@admin.com',
      `Daily Report - ${new Date().toLocaleDateString()}`,
      html
    );
  }

  _buildHtmlReport(report) {
    const d = report.data;
    return `
    <!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#f5f5f5;margin:0;padding:20px}
      .container{max-width:600px;margin:0 auto;background:white;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,0.1)}
      .header{background:#075E54;color:white;padding:24px;text-align:center}
      .header h1{margin:0;font-size:20px}
      .header p{margin:8px 0 0;opacity:.8;font-size:13px}
      .body{padding:24px}
      .section{margin-bottom:24px}
      .section h2{font-size:15px;color:#075E54;margin:0 0 12px;padding-bottom:8px;border-bottom:2px solid #25D366}
      .stat{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #eee;font-size:13px}
      .stat-label{color:#666}
      .stat-value{font-weight:600;color:#1a1a2e}
      .footer{text-align:center;padding:16px;color:#999;font-size:11px}
    </style></head><body>
    <div class="container">
      <div class="header"><h1>WhatsApp Bulk Sender Report</h1><p>${new Date(report.generatedAt).toLocaleString()}</p></div>
      <div class="body">
        <div class="section">
          <h2>Users</h2>
          <div class="stat"><span class="stat-label">Total Users</span><span class="stat-value">${d.users.total}</span></div>
          <div class="stat"><span class="stat-label">Active (ever logged in)</span><span class="stat-value">${d.users.active}</span></div>
          <div class="stat"><span class="stat-label">New Today</span><span class="stat-value">${d.users.newToday}</span></div>
        </div>
        <div class="section">
          <h2>Campaigns</h2>
          <div class="stat"><span class="stat-label">Total</span><span class="stat-value">${d.campaigns.total}</span></div>
          <div class="stat"><span class="stat-label">Active Now</span><span class="stat-value">${d.campaigns.active}</span></div>
          <div class="stat"><span class="stat-label">Completed</span><span class="stat-value">${d.campaigns.completed}</span></div>
        </div>
        <div class="section">
          <h2>Messages</h2>
          <div class="stat"><span class="stat-label">Sent</span><span class="stat-value">${d.messages.sent}</span></div>
          <div class="stat"><span class="stat-label">Failed</span><span class="stat-value">${d.messages.failed}</span></div>
          <div class="stat"><span class="stat-label">Skipped</span><span class="stat-value">${d.messages.skipped}</span></div>
        </div>
        <div class="section">
          <h2>Activity</h2>
          <div class="stat"><span class="stat-label">Logins Today</span><span class="stat-value">${d.logins.today}</span></div>
          <div class="stat"><span class="stat-label">Log Events Today</span><span class="stat-value">${d.logs.today}</span></div>
          <div class="stat"><span class="stat-label">Errors Today</span><span class="stat-value">${d.logs.errors}</span></div>
        </div>
      </div>
      <div class="footer">Generated automatically by WhatsApp Bulk Sender</div>
    </div></body></html>`;
  }
}

module.exports = new EmailService();
