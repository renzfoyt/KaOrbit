const Organization = require("../models/Organization");
const Announcement = require("../models/Announcement");
const {
  validId,
  idOf,
  roleOf,
  loadApprovedOrg,
} = require("../utils/orgAccess");
const { notifyMembers } = require("../utils/notify");

const MAX_PINNED = 3;

const formatAnnouncement = (a) => ({
  id: a._id,
  organization:
    a.organization && a.organization.name
      ? { id: a.organization._id, name: a.organization.name }
      : a.organization,
  author:
    a.author && a.author.name
      ? { id: a.author._id, name: a.author.name }
      : a.author,
  title: a.title,
  body: a.body,
  pinned: a.pinned,
  createdAt: a.createdAt,
  updatedAt: a.updatedAt,
});

const isOfficerRole = (role) => role === "president" || role === "officer";

const handleError = (err, res, next) => {
  if (err.name === "ValidationError") {
    const message = Object.values(err.errors)
      .map((e) => e.message)
      .join(", ");
    return res.status(400).json({ message });
  }
  next(err);
};

// POST /api/organizations/:id/announcements  body: { title, body, pinned? }
exports.createAnnouncement = async (req, res, next) => {
  try {
    const org = await loadApprovedOrg(req, res);
    if (!org) return;

    if (!isOfficerRole(roleOf(org, req.user._id))) {
      return res
        .status(403)
        .json({ message: "Only officers of this organization can post" });
    }

    const { title, body, pinned } = req.body;
    if (!title || !String(title).trim() || !body || !String(body).trim()) {
      return res.status(400).json({ message: "Title and text are required" });
    }
    if (pinned !== undefined && typeof pinned !== "boolean") {
      return res.status(400).json({ message: "pinned must be true or false" });
    }

    if (pinned) {
      const count = await Announcement.countDocuments({
        organization: org._id,
        pinned: true,
      });
      if (count >= MAX_PINNED) {
        return res.status(400).json({
          message: `You can pin at most ${MAX_PINNED} announcements. Unpin one first.`,
        });
      }
    }

    const announcement = await Announcement.create({
      organization: org._id,
      author: req.user._id,
      title,
      body,
      pinned: pinned === true,
    });

    // Everyone in the organization except the person who posted it
    await notifyMembers(
      org,
      {
        type: "announcement_posted",
        message: `New announcement in ${org.name}: ${announcement.title}`,
        ref: {
          kind: "announcement",
          id: announcement._id,
          organization: org._id,
        },
      },
      req.user._id,
    );

    res.status(201).json({
      message: "Announcement posted",
      announcement: formatAnnouncement(announcement),
    });
  } catch (err) {
    handleError(err, res, next);
  }
};

// GET /api/organizations/:id/announcements?page=1&limit=20  (members and admins)
exports.listAnnouncements = async (req, res, next) => {
  try {
    const org = await loadApprovedOrg(req, res);
    if (!org) return;

    if (!roleOf(org, req.user._id) && req.user.role !== "admin") {
      return res
        .status(403)
        .json({ message: "Only members can read announcements" });
    }

    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);
    const filter = { organization: org._id };

    const [items, total] = await Promise.all([
      Announcement.find(filter)
        .sort({ pinned: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("author", "name")
        .lean(),
      Announcement.countDocuments(filter),
    ]);

    res.json({ page, total, announcements: items.map(formatAnnouncement) });
  } catch (err) {
    next(err);
  }
};

// Loads the announcement and checks the caller may change it, or sends the error
const loadModifiable = async (req, res) => {
  const org = await loadApprovedOrg(req, res);
  if (!org) return null;

  const role = roleOf(org, req.user._id);
  if (!isOfficerRole(role)) {
    res
      .status(403)
      .json({ message: "Only officers of this organization can do this" });
    return null;
  }

  if (!validId(req.params.announcementId)) {
    res.status(404).json({ message: "Announcement not found" });
    return null;
  }

  const announcement = await Announcement.findOne({
    _id: req.params.announcementId,
    organization: org._id,
  });
  if (!announcement) {
    res.status(404).json({ message: "Announcement not found" });
    return null;
  }

  const isAuthor = idOf(announcement.author) === String(req.user._id);
  if (!isAuthor && role !== "president") {
    res.status(403).json({
      message: "Only the author or the president can change this announcement",
    });
    return null;
  }

  return { org, announcement };
};

// PUT /api/organizations/:id/announcements/:announcementId  body: { title?, body?, pinned? }
exports.updateAnnouncement = async (req, res, next) => {
  try {
    const loaded = await loadModifiable(req, res);
    if (!loaded) return;
    const { org, announcement } = loaded;

    const { title, body, pinned } = req.body;

    if (title !== undefined) {
      if (!String(title).trim()) {
        return res.status(400).json({ message: "Title cannot be empty" });
      }
      announcement.title = title;
    }
    if (body !== undefined) {
      if (!String(body).trim()) {
        return res.status(400).json({ message: "Text cannot be empty" });
      }
      announcement.body = body;
    }
    if (pinned !== undefined) {
      if (typeof pinned !== "boolean") {
        return res
          .status(400)
          .json({ message: "pinned must be true or false" });
      }
      if (pinned && !announcement.pinned) {
        const count = await Announcement.countDocuments({
          organization: org._id,
          pinned: true,
        });
        if (count >= MAX_PINNED) {
          return res.status(400).json({
            message: `You can pin at most ${MAX_PINNED} announcements. Unpin one first.`,
          });
        }
      }
      announcement.pinned = pinned;
    }

    await announcement.save();
    res.json({
      message: "Announcement updated",
      announcement: formatAnnouncement(announcement),
    });
  } catch (err) {
    handleError(err, res, next);
  }
};

// DELETE /api/organizations/:id/announcements/:announcementId
exports.deleteAnnouncement = async (req, res, next) => {
  try {
    const loaded = await loadModifiable(req, res);
    if (!loaded) return;

    await loaded.announcement.deleteOne();
    res.json({ message: "Announcement deleted" });
  } catch (err) {
    next(err);
  }
};

// GET /api/organizations/announcements/feed?limit=30
// Latest announcements from every organization you belong to
exports.myFeed = async (req, res, next) => {
  try {
    const orgs = await Organization.find({
      status: "approved",
      members: req.user._id,
    })
      .select("_id")
      .lean();

    const limit = Math.min(parseInt(req.query.limit) || 30, 50);

    const items = await Announcement.find({
      organization: { $in: orgs.map((o) => o._id) },
    })
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate("organization", "name")
      .populate("author", "name")
      .lean();

    res.json({ announcements: items.map(formatAnnouncement) });
  } catch (err) {
    next(err);
  }
};
