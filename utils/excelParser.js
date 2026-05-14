const XLSX = require('xlsx');
const { normalizePhoneNumber } = require('./numberNormalizer');

function parseExcelContacts(filePath) {
  const workbook = XLSX.readFile(filePath);
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const data = XLSX.utils.sheet_to_json(sheet, { defval: '' });

  const seen = new Set();
  const contacts = [];

  const phoneKeys = ['phone', 'Phone', 'PHONE', 'tel', 'Tel', 'TEL', 'number', 'Number', 'NUMERO', 'numero', 'mobile', 'Mobile', 'gsm', 'GSM'];

  for (const row of data) {
    let rawPhone = '';

    for (const key of phoneKeys) {
      if (row[key] !== undefined && row[key] !== '') {
        rawPhone = String(row[key]).trim();
        break;
      }
    }

    if (!rawPhone) {
      const values = Object.values(row).map(v => String(v).trim()).filter(v => v.length > 0);
      for (const val of values) {
        const digits = val.replace(/\D/g, '');
        if (digits.length >= 9 && digits.length <= 15) {
          rawPhone = val;
          break;
        }
      }
    }

    if (!rawPhone) continue;

    const phone = normalizePhoneNumber(rawPhone);
    if (!phone) continue;

    if (seen.has(phone)) continue;
    seen.add(phone);

    const name = row.name || row.Name || row.nom || row.Nom || row.prenom || row.Prenom || row.NAME || '';

    contacts.push({ phone, name: String(name).trim() });
  }

  return contacts;
}

module.exports = { parseExcelContacts };
