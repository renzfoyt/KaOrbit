const AuditLog = require("../models/AuditLog");

const MAX_KEYS = 10;
const MAX_TEXT = 300;

// Keeps only short text, numbers, and true/false under plain key names.
// Nothing nested, so a careless caller cannot log something sensitive by accident.
const cleanDetails = (details) => {
  if (!details || typeof details !== "object" || Array.isArray(details)) {
    return undefined;
  }
  const out = {};
  for (const [key, value] of Object.entries(details)) {
    if (Object.keys(out).length >= MAX_KEYS) break;
    if (!/^[A-Za-z0-9_]+$/.test(key)) continue;
    if (typeof value === "string") out[key] = value.slice(0, MAX_TEXT);
    else if (typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
    }
  }
  return Object.keys(out).length ? out : undefined;
};

// Records who did what. Pass req.user (or a user id) as actor.
// It never throws: a logging problem must not block the action it records.
// Returns true when the entry was saved.
const audit = async ({ actor, action, target, details } = {}) => {
  try {
    await AuditLog.create({
      actor: actor && actor._id ? actor._id : actor,
      actorRole: actor && actor.role ? String(actor.role) : undefined,
      action,
      target,
      details: cleanDetails(details),
    });
    return true;
  } catch (err) {
    console.error("Audit log failed:", err.message);
    return false;
  }
};

module.exports = { audit };
