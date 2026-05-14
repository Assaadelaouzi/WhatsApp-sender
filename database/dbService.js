const fs = require('fs');
const path = require('path');

const DB_DIR = path.join(__dirname);

class DbService {
  constructor() {
    this._locks = {};
    this._ensureDbDir();
  }

  _ensureDbDir() {
    if (!fs.existsSync(DB_DIR)) {
      fs.mkdirSync(DB_DIR, { recursive: true });
    }
  }

  _filePath(name) {
    return path.join(DB_DIR, `${name}.json`);
  }

  _lock(name) {
    if (this._locks[name]) {
      throw new Error(`Database lock contention on "${name}"`);
    }
    this._locks[name] = true;
  }

  _unlock(name) {
    delete this._locks[name];
  }

  _ensureFile(name) {
    const fp = this._filePath(name);
    if (!fs.existsSync(fp)) {
      fs.writeFileSync(fp, '[]', 'utf-8');
    }
  }

  readAll(name) {
    this._ensureFile(name);
    const fp = this._filePath(name);
    try {
      const raw = fs.readFileSync(fp, 'utf-8');
      return JSON.parse(raw);
    } catch {
      return [];
    }
  }

  writeAll(name, data) {
    this._lock(name);
    try {
      const fp = this._filePath(name);
      fs.writeFileSync(fp, JSON.stringify(data, null, 2), 'utf-8');
    } finally {
      this._unlock(name);
    }
  }

  findById(name, id, field = 'id') {
    const records = this.readAll(name);
    return records.find(r => r[field] === id) || null;
  }

  findWhere(name, predicate) {
    return this.readAll(name).filter(predicate);
  }

  insert(name, record) {
    const records = this.readAll(name);
    records.push(record);
    this.writeAll(name, records);
    return record;
  }

  update(name, id, updates, field = 'id') {
    const records = this.readAll(name);
    const idx = records.findIndex(r => r[field] === id);
    if (idx === -1) return null;
    records[idx] = { ...records[idx], ...updates };
    this.writeAll(name, records);
    return records[idx];
  }

  deleteById(name, id, field = 'id') {
    const records = this.readAll(name);
    const filtered = records.filter(r => r[field] !== id);
    if (filtered.length === records.length) return false;
    this.writeAll(name, filtered);
    return true;
  }

  count(name) {
    return this.readAll(name).length;
  }
}

module.exports = new DbService();
