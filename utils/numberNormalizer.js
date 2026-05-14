const https = require('https');

const COUNTRY_CODE_DEFAULT = '212';
const MIN_VALID_LENGTH = 9;
const MAX_VALID_LENGTH = 15;

function normalizePhoneNumber(raw) {
  if (!raw || typeof raw !== 'string') return null;

  let cleaned = raw.replace(/[\s\-\(\)\.]/g, '');

  if (cleaned.startsWith('+')) {
    cleaned = cleaned.substring(1);
  }

  if (cleaned.startsWith('00')) {
    cleaned = cleaned.replace(/^00/, '');
  }

  if (cleaned.startsWith('0')) {
    const rest = cleaned.substring(1);
    if (rest.length >= 8 && rest.length <= 12) {
      cleaned = COUNTRY_CODE_DEFAULT + rest;
    }
  }

  if (cleaned.startsWith('212') && cleaned.length > 12) {
    const rest = cleaned.substring(3);
    if (rest.startsWith('0')) {
      cleaned = '212' + rest.substring(1);
    }
  }

  const digitOnly = cleaned.replace(/\D/g, '');

  if (digitOnly.length < MIN_VALID_LENGTH || digitOnly.length > MAX_VALID_LENGTH) {
    return null;
  }

  return digitOnly;
}

function normalizeBatch(numbers) {
  const seen = new Set();
  const result = [];

  for (const raw of numbers) {
    const normalized = normalizePhoneNumber(raw);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }

  return result;
}

function validateNumberExists(client, phone, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('TIMEOUT'));
    }, timeoutMs);

    client.getNumberId(phone)
      .then((result) => {
        clearTimeout(timer);
        resolve(!!result);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function validateNumberExistsWithRetry(client, phone, maxRetries = 2) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await validateNumberExists(client, phone);
    } catch (err) {
      if (attempt >= maxRetries) throw err;
      await new Promise(r => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  return false;
}

module.exports = {
  normalizePhoneNumber,
  normalizeBatch,
  validateNumberExists,
  validateNumberExistsWithRetry,
  COUNTRY_CODE_DEFAULT
};
