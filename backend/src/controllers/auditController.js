const AuditLog = require("../models/AuditLog");
const User = require("../models/User");
const { validId } = require("../utils/orgAccess");

const { ACTIONS } = AuditLog;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const isText = (v) => typeof v === "string";

// GET /api/admin/audit-log?action=&actor=&targetId=&from=&to=&page=1&limit=50
exports.listAuditLog = async (req, res, next) => {
  try {
    const { action, actor, targetId, from, to } = req.query;
    const filter = {};

    if (action !== undefined) {
      if (!isText(action) || !ACTIONS.includes(action)) {
        return res.status(400).json({ message: "Unknown action" });
      }
      filter.action = action;
    }
    if (actor !== undefined) {
      if (!isText(actor) || !validId(actor)) {
        return res.status(400).json({ message: "actor must be a user id" });
      }
      filter.actor = actor;
    }
    if (targetId !== undefined) {
      if (!isText(targetId) || !validId(targetId)) {
        return res.status(400).json({ message: "targetId must be an id" });
      }
      filter["target.id"] = targetId;
    }

    const range = {};
    if (from !== undefined) {
      const d = new Date(isText(from) ? from : NaN);
      if (Number.isNaN(d.getTime())) {
        return res.status(400).json({ message: "from must be a valid date" });
      }
      range.$gte = d;
    }
    if (to !== undefined) {
      const d = new Date(isText(to) ? to : NaN);
      if (Number.isNaN(d.getTime())) {
        return res.status(400).json({ message: "to must be a valid date" });
      }
      // A date-only "to" includes that whole day
      range.$lte = DATE_ONLY.test(to) ? new Date(d.getTime() + DAY_MS - 1) : d;
    }
    if (range.$gte && range.$lte && range.$lte < range.$gte) {
      return res.status(400).json({ message: "to must not be before from" });
    }
    if (Object.keys(range).length) filter.createdAt = range;

    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);

    const [items, total] = await Promise.all([
      AuditLog.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AuditLog.countDocuments(filter),
    ]);

    // Names are looked up now, so deleted accounts leave no name behind
    const actorIds = [
      ...new Set(items.filter((e) => e.actor).map((e) => String(e.actor))),
    ];
    const users = actorIds.length
      ? await User.find({ _id: { $in: actorIds } })
          .select("name")
          .lean()
      : [];
    const names = new Map(users.map((u) => [String(u._id), u.name]));

    res.json({
      page,
      total,
      entries: items.map((e) => ({
        id: e._id,
        at: e.createdAt,
        action: e.action,
        actor: e.actor
          ? {
              id: e.actor,
              name: names.get(String(e.actor)) ?? null,
              role: e.actorRole || null,
            }
          : null,
        target:
          e.target && e.target.kind
            ? { kind: e.target.kind, id: e.target.id }
            : null,
        details: e.details || null,
      })),
    });
  } catch (err) {
    next(err);
  }
};
