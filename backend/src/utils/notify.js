const Notification = require("../models/Notification");
const User = require("../models/User");

const MAX_MESSAGE = 300;

// Sends one notification to each recipient (a user id or a list of them).
// It never throws: a failed notification must not break the action that caused it.
// Returns how many notifications were created.
const notify = async (recipients, { type, message, ref } = {}) => {
  try {
    const list = Array.isArray(recipients) ? recipients : [recipients];
    const ids = [...new Set(list.filter(Boolean).map(String))];
    if (!ids.length) return 0;

    const text = String(message ?? "").slice(0, MAX_MESSAGE);
    const docs = ids.map((user) => ({ user, type, message: text, ref }));
    const created = await Notification.insertMany(docs, { ordered: false });
    return created.length;
  } catch (err) {
    console.error("Notification failed:", err.message);
    return 0;
  }
};

// Every administrator (Student Affairs)
const notifyAdmins = async (payload) => {
  try {
    const admins = await User.find({ role: "admin" }).select("_id").lean();
    return await notify(
      admins.map((a) => a._id),
      payload,
    );
  } catch (err) {
    console.error("Notification failed:", err.message);
    return 0;
  }
};

// Officers of an organization, except one person (usually whoever caused it)
const notifyOfficers = (org, payload, exceptUserId) =>
  notify(
    (org.officers || [])
      .map((o) => o.user)
      .filter((id) => id && String(id) !== String(exceptUserId)),
    payload,
  );

// Members of an organization, except one person
const notifyMembers = (org, payload, exceptUserId) =>
  notify(
    (org.members || []).filter((id) => String(id) !== String(exceptUserId)),
    payload,
  );

module.exports = { notify, notifyAdmins, notifyOfficers, notifyMembers };
