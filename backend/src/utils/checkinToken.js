const crypto = require("crypto");

const WINDOW_MS = 30 * 1000;

const sign = (eventId, windowNumber) =>
  crypto
    .createHmac("sha256", `checkin:${process.env.JWT_SECRET}`)
    .update(`${eventId}:${windowNumber}`)
    .digest("hex")
    .slice(0, 24);

// Token format: <eventId>.<30-second window number>.<signature>
const issueToken = (eventId, now = Date.now()) => {
  const w = Math.floor(now / WINDOW_MS);
  return {
    token: `${eventId}.${w}.${sign(String(eventId), w)}`,
    refreshInSeconds: Math.max(
      1,
      Math.ceil(((w + 1) * WINDOW_MS - now) / 1000),
    ),
  };
};

// Valid during its own window and the one after it (30 to 60 seconds in total)
const verifyToken = (token, now = Date.now()) => {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return { ok: false };

  const [eventId, windowText, signature] = parts;
  if (
    !/^[0-9a-f]{24}$/.test(eventId) ||
    !/^\d{1,12}$/.test(windowText) ||
    !/^[0-9a-f]{24}$/.test(signature)
  ) {
    return { ok: false };
  }

  const w = Number(windowText);
  const current = Math.floor(now / WINDOW_MS);
  if (w > current || w < current - 1) return { ok: false };

  const expected = Buffer.from(sign(eventId, w));
  const given = Buffer.from(signature);
  if (
    expected.length !== given.length ||
    !crypto.timingSafeEqual(expected, given)
  ) {
    return { ok: false };
  }

  return { ok: true, eventId };
};

module.exports = { WINDOW_MS, issueToken, verifyToken };
