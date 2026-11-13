const crypto = require("crypto");

const CODE_TTL_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;

const generateCode = () =>
  String(crypto.randomInt(0, 1000000)).padStart(6, "0");

// The database stores only this hash, never the code itself
const hashCode = (purpose, userId, code) =>
  crypto
    .createHmac("sha256", `${purpose}:${process.env.JWT_SECRET}`)
    .update(`${userId}:${code}`)
    .digest("hex");

const sameHash = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Creates a new code on user[field] (not saved yet; the caller saves).
// Returns { ok: true, code } or { ok: false, reason, retryAfterSeconds }.
const issueCode = (user, field, purpose, now = Date.now()) => {
  const cur = user[field] || {};

  if (cur.lastSentAt && now - cur.lastSentAt.getTime() < RESEND_COOLDOWN_MS) {
    return {
      ok: false,
      reason: "cooldown",
      retryAfterSeconds: Math.ceil(
        (RESEND_COOLDOWN_MS - (now - cur.lastSentAt.getTime())) / 1000,
      ),
    };
  }

  const inWindow = cur.windowStart && now - cur.windowStart.getTime() < HOUR_MS;
  const windowStart = inWindow ? cur.windowStart : new Date(now);
  const sentCount = inWindow ? cur.sentCount || 0 : 0;

  if (sentCount >= MAX_SENDS_PER_HOUR) {
    return {
      ok: false,
      reason: "limit",
      retryAfterSeconds: Math.ceil(
        (windowStart.getTime() + HOUR_MS - now) / 1000,
      ),
    };
  }

  const code = generateCode();
  user[field] = {
    hash: hashCode(purpose, user._id, code),
    expiresAt: new Date(now + CODE_TTL_MS),
    attempts: 0,
    lastSentAt: new Date(now),
    windowStart,
    sentCount: sentCount + 1,
  };
  return { ok: true, code };
};

// Checks a typed code against user[field]. A wrong guess adds one attempt,
// so the caller must save the user afterwards.
// Returns { ok: true } or { ok: false, reason: "none" | "expired" | "locked" | "wrong" }.
const checkCode = (user, field, purpose, submitted, now = Date.now()) => {
  const cur = user[field];
  if (!cur || !cur.hash) return { ok: false, reason: "none" };
  if (cur.expiresAt.getTime() <= now) return { ok: false, reason: "expired" };
  if (cur.attempts >= MAX_ATTEMPTS) return { ok: false, reason: "locked" };

  const given = hashCode(purpose, user._id, String(submitted));
  if (!sameHash(given, cur.hash)) {
    cur.attempts += 1;
    return {
      ok: false,
      reason: "wrong",
      attemptsLeft: MAX_ATTEMPTS - cur.attempts,
    };
  }
  return { ok: true };
};

module.exports = {
  CODE_TTL_MS,
  RESEND_COOLDOWN_MS,
  MAX_ATTEMPTS,
  MAX_SENDS_PER_HOUR,
  hashCode,
  issueCode,
  checkCode,
};
