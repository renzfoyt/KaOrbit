const Notification = require("../models/Notification");
const { validId } = require("../utils/orgAccess");

const formatNotification = (n) => ({
  id: n._id,
  type: n.type,
  message: n.message,
  ref:
    n.ref && n.ref.kind
      ? { kind: n.ref.kind, id: n.ref.id, organization: n.ref.organization }
      : null,
  read: n.read,
  createdAt: n.createdAt,
});

// GET /api/notifications?unread=true&page=1&limit=20
exports.listNotifications = async (req, res, next) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);

    const filter = { user: req.user._id };
    if (req.query.unread === "true") filter.read = false;

    const [items, total, unreadCount] = await Promise.all([
      Notification.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments({ user: req.user._id, read: false }),
    ]);

    res.json({
      unreadCount,
      page,
      total,
      notifications: items.map(formatNotification),
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/notifications/unread-count
exports.unreadCount = async (req, res, next) => {
  try {
    const unreadCount = await Notification.countDocuments({
      user: req.user._id,
      read: false,
    });
    res.json({ unreadCount });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/notifications/:id/read
exports.markRead = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) {
      return res.status(404).json({ message: "Notification not found" });
    }

    const n = await Notification.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id },
      { $set: { read: true } },
      { returnDocument: "after" },
    );
    if (!n) return res.status(404).json({ message: "Notification not found" });

    res.json({ notification: formatNotification(n) });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/notifications/read-all
exports.markAllRead = async (req, res, next) => {
  try {
    const result = await Notification.updateMany(
      { user: req.user._id, read: false },
      { $set: { read: true } },
    );
    res.json({ updated: result.modifiedCount });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/notifications/:id
exports.deleteNotification = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) {
      return res.status(404).json({ message: "Notification not found" });
    }

    const removed = await Notification.findOneAndDelete({
      _id: req.params.id,
      user: req.user._id,
    });
    if (!removed) {
      return res.status(404).json({ message: "Notification not found" });
    }

    res.json({ message: "Notification removed" });
  } catch (err) {
    next(err);
  }
};
