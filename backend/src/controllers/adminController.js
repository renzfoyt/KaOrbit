const mongoose = require("mongoose");
const Organization = require("../models/Organization");

const validId = (id) => mongoose.isValidObjectId(id);
const STATUSES = ["pending", "approved", "rejected"];
const CREATOR_FIELDS = "name email program yearLevel";

const formatForAdmin = (org) => ({
  id: org._id,
  name: org.name,
  description: org.description,
  category: org.category,
  status: org.status,
  rejectionReason: org.rejectionReason,
  creator: org.creator
    ? {
        id: org.creator._id,
        name: org.creator.name,
        email: org.creator.email,
        program: org.creator.program,
        yearLevel: org.creator.yearLevel,
      }
    : null,
  reviewedBy: org.reviewedBy,
  reviewedAt: org.reviewedAt,
  createdAt: org.createdAt,
});

// Loads an organization that can still be reviewed, or sends the error response
const loadReviewable = async (req, res) => {
  if (!validId(req.params.id)) {
    res.status(404).json({ message: "Organization not found" });
    return null;
  }

  const org = await Organization.findById(req.params.id);
  if (!org) {
    res.status(404).json({ message: "Organization not found" });
    return null;
  }

  if (String(org.creator) === String(req.user._id)) {
    res.status(403).json({ message: "You cannot review your own submission" });
    return null;
  }

  if (org.status !== "pending") {
    res
      .status(400)
      .json({ message: `This organization was already ${org.status}` });
    return null;
  }

  return org;
};

// GET /api/admin/organizations?status=pending&page=1&limit=20
exports.listOrganizations = async (req, res, next) => {
  try {
    const status = STATUSES.includes(req.query.status)
      ? req.query.status
      : "pending";
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);

    const [orgs, total] = await Promise.all([
      Organization.find({ status })
        .sort({ createdAt: status === "pending" ? 1 : -1 }) // oldest first in the queue
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("creator", CREATOR_FIELDS)
        .lean(),
      Organization.countDocuments({ status }),
    ]);

    res.json({
      status,
      page,
      total,
      organizations: orgs.map(formatForAdmin),
    });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/admin/organizations/:id/approve
exports.approveOrganization = async (req, res, next) => {
  try {
    const org = await loadReviewable(req, res);
    if (!org) return;

    // The status filter makes this safe if two admins click at the same time
    const updated = await Organization.findOneAndUpdate(
      { _id: org._id, status: "pending" },
      {
        $set: {
          status: "approved",
          rejectionReason: "",
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
          officers: [{ user: org.creator, title: "President" }],
        },
        $addToSet: { members: org.creator },
      },
      { new: true },
    ).populate("creator", CREATOR_FIELDS);

    if (!updated) {
      return res
        .status(409)
        .json({
          message: "This organization was just reviewed by someone else",
        });
    }

    res.json({
      message: "Organization approved. The creator is now its president.",
      organization: formatForAdmin(updated),
    });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/admin/organizations/:id/reject  body: { "reason": "..." }
exports.rejectOrganization = async (req, res, next) => {
  try {
    const reason = String(req.body.reason || "").trim();
    if (!reason) {
      return res
        .status(400)
        .json({ message: "A rejection reason is required" });
    }
    if (reason.length > 500) {
      return res
        .status(400)
        .json({ message: "Reason must be 500 characters or fewer" });
    }

    const org = await loadReviewable(req, res);
    if (!org) return;

    const updated = await Organization.findOneAndUpdate(
      { _id: org._id, status: "pending" },
      {
        $set: {
          status: "rejected",
          rejectionReason: reason,
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
        },
      },
      { new: true },
    ).populate("creator", CREATOR_FIELDS);

    if (!updated) {
      return res
        .status(409)
        .json({
          message: "This organization was just reviewed by someone else",
        });
    }

    res.json({
      message: "Organization rejected. The creator can edit and resubmit it.",
      organization: formatForAdmin(updated),
    });
  } catch (err) {
    next(err);
  }
};
