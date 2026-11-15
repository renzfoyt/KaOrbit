const mongoose = require("mongoose");
const Organization = require("../models/Organization");
const { notifyAdmins } = require("../utils/notify");

const MAX_PENDING = 2;
const validId = (id) => mongoose.isValidObjectId(id);
const idOf = (v) => String(v && v._id ? v._id : v);
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const statusMessage = (org) => {
  if (org.status === "pending") {
    return "Pending approval by Student Affairs. You can manage this organization once it is approved.";
  }
  if (org.status === "rejected") {
    const why = org.rejectionReason ? `: ${org.rejectionReason}` : "";
    return `Rejected by Student Affairs${why}. You can edit and resubmit it.`;
  }
  return "Approved";
};

const formatOrg = (org, userId) => {
  const base = {
    id: org._id,
    name: org.name,
    description: org.description,
    category: org.category,
    status: org.status,
    statusMessage: statusMessage(org),
    rejectionReason: org.status === "rejected" ? org.rejectionReason : "",
    creator: org.creator,
    memberCount: org.members.length,
    createdAt: org.createdAt,
  };

  if (userId) {
    base.isMember = org.members.some((m) => idOf(m) === String(userId));
    base.isOfficer = (org.officers || []).some(
      (o) => o.user && idOf(o.user) === String(userId),
    );
  }

  return base;
};

// Case-insensitive name check
const nameTaken = (name, excludeId) => {
  const filter = { name: String(name).trim() };
  if (excludeId) filter._id = { $ne: excludeId };
  return Organization.findOne(filter)
    .collation({ locale: "en", strength: 2 })
    .lean();
};

const countPending = (userId, excludeId) => {
  const filter = { creator: userId, status: "pending" };
  if (excludeId) filter._id = { $ne: excludeId };
  return Organization.countDocuments(filter);
};

const handleError = (err, res, next) => {
  if (err.name === "ValidationError") {
    const message = Object.values(err.errors)
      .map((e) => e.message)
      .join(", ");
    return res.status(400).json({ message });
  }
  if (err.code === 11000) {
    return res
      .status(409)
      .json({ message: "An organization with this name already exists" });
  }
  next(err);
};

// POST /api/organizations
exports.createOrganization = async (req, res, next) => {
  try {
    const { name, description, category } = req.body;

    if (
      !name ||
      !String(name).trim() ||
      !description ||
      !String(description).trim()
    ) {
      return res
        .status(400)
        .json({ message: "Name and description are required" });
    }

    if ((await countPending(req.user._id)) >= MAX_PENDING) {
      return res.status(400).json({
        message: `You can have at most ${MAX_PENDING} organizations waiting for approval`,
      });
    }

    if (await nameTaken(name)) {
      return res
        .status(409)
        .json({ message: "An organization with this name already exists" });
    }

    // status is never read from the request, so it always starts as pending
    const org = await Organization.create({
      name,
      description,
      category,
      creator: req.user._id,
    });

    await notifyAdmins({
      type: "admin_review_needed",
      message: `New organization waiting for review: "${org.name}"`,
      ref: { kind: "organization", id: org._id, organization: org._id },
    });

    res.status(201).json({
      message:
        "Submitted for approval by Student Affairs. You will be able to manage this organization once it is approved.",
      organization: formatOrg(org, req.user._id),
    });
  } catch (err) {
    handleError(err, res, next);
  }
};

// GET /api/organizations?search=photo&category=arts&page=1&limit=20
// Approved organizations only
exports.listOrganizations = async (req, res, next) => {
  try {
    const { search, category } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);

    const filter = { status: "approved" };
    if (category) {
      filter.category = {
        $regex: `^${escapeRegex(category)}$`,
        $options: "i",
      };
    }
    if (search) {
      filter.name = { $regex: escapeRegex(search), $options: "i" };
    }

    const [orgs, total] = await Promise.all([
      Organization.find(filter)
        .sort({ name: 1 })
        .collation({ locale: "en", strength: 2 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Organization.countDocuments(filter),
    ]);

    res.json({
      page,
      total,
      organizations: orgs.map((o) => formatOrg(o, req.user._id)),
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/organizations/mine
exports.myOrganizations = async (req, res, next) => {
  try {
    const orgs = await Organization.find({ creator: req.user._id })
      .sort({ createdAt: -1 })
      .lean();
    res.json({
      organizations: orgs.map((o) => formatOrg(o, req.user._id)),
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/organizations/:id (approved = anyone, otherwise creator or admin)
exports.getOrganization = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) {
      return res.status(404).json({ message: "Organization not found" });
    }

    const org = await Organization.findById(req.params.id)
      .populate("officers.user", "name program")
      .lean();
    if (!org) {
      return res.status(404).json({ message: "Organization not found" });
    }

    const isCreator = String(org.creator) === String(req.user._id);
    if (org.status !== "approved" && !isCreator && req.user.role !== "admin") {
      return res.status(404).json({ message: "Organization not found" });
    }

    res.json({
      organization: {
        ...formatOrg(org, req.user._id),
        officers: (org.officers || [])
          .filter((o) => o.user)
          .map((o) => ({
            id: o.user._id,
            name: o.user.name,
            program: o.user.program,
            title: o.title,
          })),
      },
    });
  } catch (err) {
    next(err);
  }
};

// PUT /api/organizations/:id (creator edits while pending or rejected)
exports.updateOrganization = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) {
      return res.status(404).json({ message: "Organization not found" });
    }

    const org = await Organization.findById(req.params.id);
    if (!org) {
      return res.status(404).json({ message: "Organization not found" });
    }

    if (String(org.creator) !== String(req.user._id)) {
      return org.status === "approved"
        ? res
            .status(403)
            .json({ message: "You do not have permission to do this" })
        : res.status(404).json({ message: "Organization not found" });
    }

    if (org.status === "approved") {
      return res.status(400).json({
        message: "Approved organizations can only be changed by their officers",
      });
    }

    const { name, description, category } = req.body;

    if (name !== undefined) {
      if (!String(name).trim()) {
        return res.status(400).json({ message: "Name cannot be empty" });
      }
      if (await nameTaken(name, org._id)) {
        return res
          .status(409)
          .json({ message: "An organization with this name already exists" });
      }
      org.name = name;
    }
    if (description !== undefined) org.description = description;
    if (category !== undefined) org.category = category;

    const wasRejected = org.status === "rejected";
    if (wasRejected) {
      if ((await countPending(req.user._id, org._id)) >= MAX_PENDING) {
        return res.status(400).json({
          message: `You can have at most ${MAX_PENDING} organizations waiting for approval`,
        });
      }
      org.status = "pending";
      org.rejectionReason = "";
      org.reviewedBy = undefined;
      org.reviewedAt = undefined;
    }

       await org.save();

    if (wasRejected) {
      await notifyAdmins({
        type: "admin_review_needed",
        message: `"${org.name}" was edited and resubmitted for review`,
        ref: { kind: "organization", id: org._id, organization: org._id },
      });
    }

    res.json({
      message: wasRejected
        ? "Resubmitted for approval by Student Affairs."
        : "Updated. Still pending approval.",
      organization: formatOrg(org, req.user._id),
    });
  } catch (err) {
    handleError(err, res, next);
  }
};
