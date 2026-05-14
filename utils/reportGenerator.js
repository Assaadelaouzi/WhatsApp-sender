const XLSX = require('xlsx');
const path = require('path');

function generateReport(results, filePath) {
  const data = results.map(r => ({
    phone: r.phone,
    name: r.name || '',
    status: r.status,
    error: r.error || '',
    timestamp: r.timestamp || new Date().toISOString()
  }));

  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Report');
  XLSX.writeFile(wb, filePath);
  return filePath;
}

module.exports = { generateReport };
