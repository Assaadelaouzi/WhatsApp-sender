const MAX_DAILY_LIMIT = 80;
const MAX_RETRIES = 2;
const MAX_ERROR_RATE = 0.2;

function validateDailyLimit(sentToday) {
  return sentToday < MAX_DAILY_LIMIT;
}

function validateErrorRate(failed, total) {
  if (total === 0) return true;
  return (failed / total) <= MAX_ERROR_RATE;
}

function validateMessageLength(message) {
  return message && message.trim().length > 0 && message.length <= 4096;
}

function validatePhoneNumber(phone) {
  const cleaned = phone.replace(/[\s\-\(\)\.\+]/g, '');
  return cleaned.length >= 8 && cleaned.length <= 15 && /^\d+$/.test(cleaned);
}

module.exports = {
  MAX_DAILY_LIMIT,
  MAX_RETRIES,
  MAX_ERROR_RATE,
  validateDailyLimit,
  validateErrorRate,
  validateMessageLength,
  validatePhoneNumber
};
