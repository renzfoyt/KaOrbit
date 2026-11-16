require("dotenv").config();
const dns = require("dns");

if (process.env.USE_PUBLIC_DNS === "true") {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
}

const mongoose = require("mongoose");
const User = require("../src/models/User");
const Organization = require("../src/models/Organization");
const Circle = require("../src/models/Circle");
const MembershipRequest = require("../src/models/MembershipRequest");
const Announcement = require("../src/models/Announcement");
const Event = require("../src/models/Event");
const Attendance = require("../src/models/Attendance");
const Notification = require("../src/models/Notification");
const AuditLog = require("../src/models/AuditLog");
const { currentVersion } = require("../src/utils/privacyNotice");

const BASE = `http://localhost:${process.env.PORT || 5000}`;
const DOMAIN = process.env.ALLOWED_EMAIL_DOMAIN;
const RUN = Date.now();
const PASSWORD = "Smoke12345";
const SMOKE_EMAIL = /^smoke\./;
// Test organizations are named "Smoke <something> <13-digit run id>"
const STRAY_ORG = /^Smoke .* \d{13}$/;
// Notification text that mentions a test organization or circle
const STRAY_TEXT = /Smoke .* \d{13}/;

let passed = 0;
let failed = 0;

const check = (name, ok, detail) => {
  if (ok) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    const extra = detail !== undefined ? `  -> ${JSON.stringify(detail)}` : "";
    console.log(`  FAIL  ${name}${extra}`);
  }
};

const section = (title) => console.log(`\n${title}`);

const api = async (method, path, token, body) => {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body:
      body !== undefined && method !== "GET" && method !== "HEAD"
        ? JSON.stringify(body)
        : undefined,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    // some responses have no body
  }
  return { status: res.status, data };
};

// The fields every registration must send to accept the privacy notice
const consentFields = () => ({
  acceptPrivacyNotice: true,
  privacyNoticeVersion: currentVersion(),
});

// Registers a throwaway @DOMAIN student. admin: true promotes it in the database.
// verified: false leaves the email unverified.
const makeUser = async (label, { admin = false, verified = true } = {}) => {
  const email = `smoke.${RUN}.${label}@${DOMAIN}`;
  const reg = await api("POST", "/api/auth/register", null, {
    name: `Smoke ${label}`,
    email,
    password: PASSWORD,
    program: "BSCS",
    yearLevel: 2,
    interests: ["coding"],
    ...consentFields(),
  });
  if (reg.status !== 201) {
    throw new Error(`Could not register ${label}: ${JSON.stringify(reg.data)}`);
  }

  if (verified) {
    await User.updateOne(
      { _id: reg.data.user.id },
      { $set: { emailVerified: true, emailVerifiedAt: new Date() } },
    );
  }

  if (!admin) {
    return { id: reg.data.user.id, email, token: reg.data.token };
  }

  await User.updateOne({ _id: reg.data.user.id }, { $set: { role: "admin" } });
  const login = await api("POST", "/api/auth/login", null, {
    email,
    password: PASSWORD,
  });
  return { id: reg.data.user.id, email, token: login.data.token };
};

// Removes every account whose email starts with "smoke." and what it created,
// plus test organizations whose creator account no longer exists
const cleanupSmoke = async () => {
  const users = await User.find({ email: SMOKE_EMAIL }).select("_id");
  const ids = users.map((u) => u._id);
  const orgs = await Organization.find({
    $or: [{ creator: { $in: ids } }, { name: STRAY_ORG }],
  }).select("_id");
  const orgIds = orgs.map((o) => o._id);
  await Notification.deleteMany({
    $or: [{ user: { $in: ids } }, { message: STRAY_TEXT }],
  });
  // Entries by test accounts, plus anything logged since this run started
  // (a deleted test account leaves entries whose actor no longer exists)
  await AuditLog.deleteMany({
    $or: [{ actor: { $in: ids } }, { createdAt: { $gte: new Date(RUN) } }],
  });
  if (!ids.length && !orgIds.length) return;

  await MembershipRequest.deleteMany({
    $or: [{ user: { $in: ids } }, { organization: { $in: orgIds } }],
  });
  await Announcement.deleteMany({
    $or: [{ author: { $in: ids } }, { organization: { $in: orgIds } }],
  });
  await Attendance.deleteMany({
    $or: [{ user: { $in: ids } }, { organization: { $in: orgIds } }],
  });
  await Event.deleteMany({ organization: { $in: orgIds } });
  await Event.updateMany(
    { going: { $in: ids } },
    { $pull: { going: { $in: ids } } },
  );
  await Organization.deleteMany({ _id: { $in: orgIds } });
  await Circle.deleteMany({ owner: { $in: ids } });
  await Circle.updateMany(
    { members: { $in: ids } },
    { $pull: { members: { $in: ids } } },
  );
  await Organization.updateMany(
    { $or: [{ members: { $in: ids } }, { "officers.user": { $in: ids } }] },
    { $pull: { members: { $in: ids }, officers: { user: { $in: ids } } } },
  );
  await User.deleteMany({ _id: { $in: ids } });
};

const run = async (title, fn) => {
  console.log(`\n=== ${title} ===`);
  try {
    if (process.env.MAIL_MODE !== "log") {
      throw new Error(
        "Set MAIL_MODE=log in .env and restart the server before running tests, so test accounts are never emailed",
      );
    }
    await mongoose.connect(process.env.MONGO_URI);
    const ping = await fetch(`${BASE}/api/auth/me`).catch(() => null);
    if (!ping) {
      throw new Error(
        `Server not reachable at ${BASE}. Start it with "npm run dev" in another terminal.`,
      );
    }
    await cleanupSmoke();
    await fn();
  } catch (err) {
    failed++;
    console.log(`\n  ERROR  ${err.message}`);
  } finally {
    try {
      await cleanupSmoke();
    } catch {
      // ignore cleanup problems
    }
    await mongoose.disconnect();
    console.log(`\nResult: ${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  }
};

module.exports = { RUN, api, check, section, makeUser, consentFields, run };
