const mongoose = require("mongoose");
const Circle = require("../models/Circle");
const { notifyAdmins } = require("../utils/notify");

const validId = (id) => mongoose.isValidObjectId(id);
const MAX_PENDING_PER_STUDENT = 2;

const statusMessage = (circle) => {
  if (circle.status === "pending") {
    return "Pending approval by Student Affairs. It will appear on Discover once approved.";
  }
  if (circle.status === "rejected") {
    const why = circle.rejectionReason ? `: ${circle.rejectionReason}` : "";
    return `Rejected by Student Affairs${why}. You can edit and resubmit it.`;
  }
  return "Approved";
};

const cleanInterests = (interests) =>
  Array.isArray(interests)
    ? [
        ...new Set(
          interests.map((i) => String(i).toLowerCase().trim()).filter(Boolean),
        ),
      ].slice(0, 10)
    : [];

const formatCircle = (circle, userId) => ({
  id: circle._id,
  name: circle.name,
  description: circle.description,
  interests: circle.interests,
  owner: circle.owner,
  status: circle.status,
  statusMessage: statusMessage(circle),
  rejectionReason: circle.status === "rejected" ? circle.rejectionReason : "",
  memberCount: circle.members.length,
  maxMembers: circle.maxMembers,
  isMember: circle.members.some((m) => String(m._id || m) === String(userId)),
});

// POST /api/circles  (starts as pending until Student Affairs approves it)
exports.createCircle = async (req, res, next) => {
  try {
    const { name, description, interests, maxMembers } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ message: "Circle name is required" });
    }

    const pendingCount = await Circle.countDocuments({
      owner: req.user._id,
      status: "pending",
    });
    if (pendingCount >= MAX_PENDING_PER_STUDENT) {
      return res.status(400).json({
        message: `You can only have ${MAX_PENDING_PER_STUDENT} circles waiting for approval at a time`,
      });
    }

    const circle = await Circle.create({
      name,
      description,
      interests: cleanInterests(interests),
      maxMembers,
      owner: req.user._id,
      members: [req.user._id],
    });

    await notifyAdmins({
      type: "admin_review_needed",
      message: `New circle waiting for review: "${circle.name}"`,
      ref: { kind: "circle", id: circle._id },
    });

    res.status(201).json({
      message:
        "Circle submitted. It will appear on Discover once Student Affairs approves it.",
      circle: formatCircle(circle, req.user._id),
    });
  } catch (err) {
    if (err.name === "ValidationError") {
      const message = Object.values(err.errors)
        .map((e) => e.message)
        .join(", ");
      return res.status(400).json({ message });
    }
    next(err);
  }
};

// GET /api/circles?interest=coding&search=study&page=1&limit=20
// Approved circles only
exports.listCircles = async (req, res, next) => {
  try {
    const { interest, search } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);

    const filter = { status: "approved" };
    if (interest) filter.interests = String(interest).toLowerCase().trim();
    if (search) {
      const safe = String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.name = { $regex: safe, $options: "i" };
    }

    const [circles, total] = await Promise.all([
      Circle.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Circle.countDocuments(filter),
    ]);

    res.json({
      page,
      total,
      circles: circles.map((c) => formatCircle(c, req.user._id)),
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/circles/:id
// Approved circles are visible to everyone; pending/rejected only to the owner or an admin
exports.getCircle = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) {
      return res.status(404).json({ message: "Circle not found" });
    }

    const circle = await Circle.findById(req.params.id)
      .populate("owner", "name program")
      .populate("members", "name program yearLevel interests");

    if (!circle) {
      return res.status(404).json({ message: "Circle not found" });
    }

    const isOwner = String(circle.owner._id) === String(req.user._id);
    const isAdmin = req.user.role === "admin";
    if (circle.status !== "approved" && !isOwner && !isAdmin) {
      return res.status(404).json({ message: "Circle not found" });
    }

    res.json({
      circle: {
        ...formatCircle(circle, req.user._id),
        members: circle.members.map((m) => ({
          id: m._id,
          name: m.name,
          program: m.program,
          yearLevel: m.yearLevel,
          interests: m.interests,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/circles/:id/join  (approved circles only)
exports.joinCircle = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!validId(id)) {
      return res.status(404).json({ message: "Circle not found" });
    }

    // Atomic: only adds the user if the circle is approved, not already joined, and has room
    const updated = await Circle.findOneAndUpdate(
      {
        _id: id,
        status: "approved",
        members: { $ne: req.user._id },
        $expr: { $lt: [{ $size: "$members" }, "$maxMembers"] },
      },
      { $addToSet: { members: req.user._id } },
      { returnDocument: "after" },
    );

    if (updated) {
      return res.json({
        message: "Joined circle",
        circle: formatCircle(updated, req.user._id),
      });
    }

    // Join failed, so work out why
    const circle = await Circle.findById(id);
    if (!circle || circle.status !== "approved") {
      return res.status(404).json({ message: "Circle not found" });
    }
    if (circle.members.some((m) => String(m) === String(req.user._id))) {
      return res.status(400).json({ message: "You are already a member" });
    }
    return res.status(400).json({ message: "This circle is full" });
  } catch (err) {
    next(err);
  }
};

// POST /api/circles/:id/leave
exports.leaveCircle = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!validId(id)) {
      return res.status(404).json({ message: "Circle not found" });
    }

    const circle = await Circle.findById(id);
    if (!circle) {
      return res.status(404).json({ message: "Circle not found" });
    }

    if (String(circle.owner) === String(req.user._id)) {
      return res.status(400).json({
        message: "Owners cannot leave their own circle. Delete it instead.",
      });
    }

    const isMember = circle.members.some(
      (m) => String(m) === String(req.user._id),
    );
    if (!isMember) {
      return res.status(400).json({ message: "You are not a member" });
    }

    circle.members.pull(req.user._id);
    await circle.save();

    res.json({ message: "Left circle" });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/circles/:id (owner or admin only)
exports.deleteCircle = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!validId(id)) {
      return res.status(404).json({ message: "Circle not found" });
    }

    const circle = await Circle.findById(id);
    if (!circle) {
      return res.status(404).json({ message: "Circle not found" });
    }

    const isOwner = String(circle.owner) === String(req.user._id);
    if (!isOwner && req.user.role !== "admin") {
      return res
        .status(403)
        .json({ message: "You do not have permission to do this" });
    }

    await circle.deleteOne();
    res.json({ message: "Circle deleted" });
  } catch (err) {
    next(err);
  }
};

// GET /api/circles/mine (circles you own, any status)
exports.myCircles = async (req, res, next) => {
  try {
    const circles = await Circle.find({ owner: req.user._id })
      .sort({ createdAt: -1 })
      .lean();
    res.json({ circles: circles.map((c) => formatCircle(c, req.user._id)) });
  } catch (err) {
    next(err);
  }
};

// PUT /api/circles/:id (owner edits while pending or rejected; rejected goes back to pending)
exports.updateCircle = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) {
      return res.status(404).json({ message: "Circle not found" });
    }

    const circle = await Circle.findById(req.params.id);
    if (!circle) {
      return res.status(404).json({ message: "Circle not found" });
    }

    if (String(circle.owner) !== String(req.user._id)) {
      return circle.status === "approved"
        ? res
            .status(403)
            .json({ message: "You do not have permission to do this" })
        : res.status(404).json({ message: "Circle not found" });
    }

    if (circle.status === "approved") {
      return res.status(400).json({
        message: "Approved circles can no longer be edited here",
      });
    }

    const { name, description, interests, maxMembers } = req.body;

    if (name !== undefined) {
      if (!String(name).trim()) {
        return res.status(400).json({ message: "Circle name cannot be empty" });
      }
      circle.name = name;
    }
    if (description !== undefined) circle.description = description;
    if (interests !== undefined) circle.interests = cleanInterests(interests);
    if (maxMembers !== undefined) circle.maxMembers = maxMembers;

    const wasRejected = circle.status === "rejected";
    if (wasRejected) {
      const pendingCount = await Circle.countDocuments({
        owner: req.user._id,
        status: "pending",
        _id: { $ne: circle._id },
      });
      if (pendingCount >= MAX_PENDING_PER_STUDENT) {
        return res.status(400).json({
          message: `You can only have ${MAX_PENDING_PER_STUDENT} circles waiting for approval at a time`,
        });
      }
      circle.status = "pending";
      circle.rejectionReason = "";
      circle.reviewedBy = undefined;
      circle.reviewedAt = undefined;
    }

    await circle.save();

    if (wasRejected) {
      await notifyAdmins({
        type: "admin_review_needed",
        message: `"${circle.name}" was edited and resubmitted for review`,
        ref: { kind: "circle", id: circle._id },
      });
    }

    res.json({
      message: wasRejected
        ? "Resubmitted for approval by Student Affairs."
        : "Updated. Still pending approval.",
      circle: formatCircle(circle, req.user._id),
    });
  } catch (err) {
    if (err.name === "ValidationError") {
      const message = Object.values(err.errors)
        .map((e) => e.message)
        .join(", ");
      return res.status(400).json({ message });
    }
    next(err);
  }
};
