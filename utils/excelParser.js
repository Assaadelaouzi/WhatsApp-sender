const XLSX = require('xlsx');

function parseExcelContacts(filePath) {
  const workbook = XLSX.readFile(filePath);
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const data = XLSX.utils.sheet_to_json(sheet, { defval: '' });

  const contacts = [];

  for (const row of data) {
    const phoneRaw = String(row.phone || row.Phone || row.PHONE || row.tel || row.Tel || row.number || row.Number || '').trim();
    if (!phoneRaw) continue;

    let phone = phoneRaw.replace(/[\s\-\(\)\.\+]/g, '');

    if (phone.startsWith('00')) {
      phone = phone.replace(/^00/, '');
    }

    if (!phone.startsWith('0') && phone.length >= 10 && phone.length <= 15) {
      if (phone.startsWith('212') && phone.length === 12) {
      } else if (phone.startsWith('1') && phone.length === 11) {
      } else if (phone.startsWith('966') && phone.length === 12) {
      } else if (phone.startsWith('971') && phone.length === 12) {
      }
    }

    if (phone.length >= 8 && phone.length <= 15) {
      contacts.push({
        phone,
        name: row.name || row.Name || row.nom || row.Nom || '',
        raw: row
      });
    }
  }

  return contacts;
}

module.exports = { parseExcelContacts };
