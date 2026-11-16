const mongoose = require("mongoose");
const Organization = require("../models/Organization");
const User = require("../models/User");
const { notify } = require("../utils/notify");

const validId = (id) => mongoose.isValidObjectId(id);
const idOf = (v) => String(v && v._id ? v._id : v);

// Loads an approved organization (full document), or sends the error
const loadOrg = async (req, res) => {
  if (!validId(req.params.id)) {
    res.status(404).json({ message: "Organization not found" });
    return null;
  }
  const org = await Organization.findById(req.params.id);
  if (!org || org.status !== "approved") {
    res.status(404).json({ message: "Organization not found" });
    return null;
  }
  return org;
};

// "president" | "officer" | "member" | null (not part of the organization)
const roleOf = (org, userId) => {
  const uid = String(userId);
  const officer = org.officers.find((o) => o.user && idOf(o.user) === uid);
  if (officer) {
    return String(officer.title).toLowerCase() === "president"
      ? "president"
      : "officer";
  }
  if (org.members.some((m) => idOf(m) === uid)) return "member";
  return null;
};

const removeFromOrg = (orgId, userId) =>
  Organization.updateOne(
    { _id: orgId },
    { $pull: { members: userId, officers: { user: userId } } },
  );

const orgRef = (org) => ({
  kind: "organization",
  id: org._id,
  organization: org._id,
});

// GET /api/organizations/:id/members?page=1&limit=50  (members and admins only)
exports.listMembers = async (req, res, next) => {
  try {
    const org = await loadOrg(req, res);
    if (!org) return;

    if (!roleOf(org, req.user._id) && req.user.role !== "admin") {
      return res
        .status(403)
        .json({ message: "Only members can see the member list" });
    }

    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);

    const users = await User.find({ _id: { $in: org.members } })
      .select("name program yearLevel")
      .lean();

    const rank = { president: 0, officer: 1, member: 2 };
    const members = users
      .map((u) => {
        const role = roleOf(org, u._id) || "member";
        const officer = org.officers.find(
          (o) => o.user && idOf(o.user) === String(u._id),
        );
        return {
          id: u._id,
          name: u.name,
          program: u.program,
          yearLevel: u.yearLevel,
          role,
          title: officer ? officer.title : "Member",
        };
      })
      .sort(
        (a, b) =>
          rank[a.role] - rank[b.role] || String(a.name).localeCompare(b.name),
      );

    res.json({
      page,
      total: members.length,
      members: members.slice((page - 1) * limit, page * limit),
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/organizations/:id/leave
exports.leaveOrganization = async (req, res, next) => {
  try {
    const org = await loadOrg(req, res);
    if (!org) return;

    const role = roleOf(org, req.user._id);
    if (!role) {
      return res.status(400).json({ message: "You are not a member" });
    }
    if (role === "president") {
      return res.status(400).json({
        message: "Transfer the presidency to another member before leaving",
      });
    }

    await removeFromOrg(org._id, req.user._id);
    res.json({ message: "You left the organization" });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/organizations/:id/members/:userId  (officers remove members)
exports.removeMember = async (req, res, next) => {
  try {
    const org = await loadOrg(req, res);
    if (!org) return;

    const myRole = roleOf(org, req.user._id);
    if (myRole !== "president" && myRole !== "officer") {
      return res
        .status(403)
        .json({ message: "Only officers of this organization can do this" });
    }

    if (!validId(req.params.userId)) {
      return res.status(404).json({ message: "That student is not a member" });
    }
    const targetId = req.params.userId;

    if (targetId === String(req.user._id)) {
      return res
        .status(400)
        .json({ message: "Use the leave option to remove yourself" });
    }

    const targetRole = roleOf(org, targetId);
    if (!targetRole) {
      return res.status(404).json({ message: "That student is not a member" });
    }
    if (targetRole === "president") {
      return res
        .status(403)
        .json({ message: "The president cannot be removed" });
    }
    if (targetRole === "officer" && myRole !== "president") {
      return res
        .status(403)
        .json({ message: "Only the president can remove an officer" });
    }

    await removeFromOrg(org._id, targetId);

    await notify(targetId, {
      type: "removed_from_organization",
      message: `You were removed from ${org.name}.`,
      ref: orgRef(org),
    });

    res.json({ message: "Member removed" });
  } catch (err) {
    next(err);
  }
};

// PUT /api/organizations/:id/officers/:userId  body: { "title": "Treasurer" }
// President only. Makes a member an officer, or changes an officer's title.
exports.setOfficer = async (req, res, next) => {
  try {
    const org = await loadOrg(req, res);
    if (!org) return;

    if (roleOf(org, req.user._id) !== "president") {
      return res
        .status(403)
        .json({ message: "Only the president can manage officers" });
    }

    if (!validId(req.params.userId)) {
      return res.status(404).json({ message: "That student is not a member" });
    }
    const targetId = req.params.userId;

    const targetRole = roleOf(org, targetId);
    if (!targetRole) {
      return res
        .status(404)
        .json({ message: "That student must be a member first" });
    }
    if (targetRole === "president") {
      return res.status(400).json({
        message:
          "The president's title can only change by transferring the presidency",
      });
    }

    const title = String(req.body.title || "").trim();
    if (!title) {
      return res.status(400).json({ message: "A title is required" });
    }
    if (title.length > 40) {
      return res
        .status(400)
        .json({ message: "Title must be 40 characters or fewer" });
    }
    if (title.toLowerCase() === "president") {
      return res.status(400).json({
        message: "Use transfer presidency to name a new president",
      });
    }

    const existing = org.officers.find(
      (o) => o.user && idOf(o.user) === targetId,
    );
    if (existing) {
      existing.title = title;
    } else {
      org.officers.push({ user: targetId, title });
    }
    await org.save();

    await notify(targetId, {
      type: "officer_role_changed",
      message: existing
        ? `Your title in ${org.name} was changed to ${title}.`
        : `You were made ${title} of ${org.name}.`,
      ref: orgRef(org),
    });

    res.json({
      message: existing ? "Title updated" : "Officer added",
      officer: { id: targetId, title },
    });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/organizations/:id/officers/:userId  (president demotes an officer)
exports.removeOfficer = async (req, res, next) => {
  try {
    const org = await loadOrg(req, res);
    if (!org) return;

    if (roleOf(org, req.user._id) !== "president") {
      return res
        .status(403)
        .json({ message: "Only the president can manage officers" });
    }

    if (!validId(req.params.userId)) {
      return res
        .status(404)
        .json({ message: "That student is not an officer" });
    }
    const targetId = req.params.userId;

    if (roleOf(org, targetId) !== "officer") {
      return res
        .status(404)
        .json({ message: "That student is not an officer" });
    }

    await Organization.updateOne(
      { _id: org._id },
      { $pull: { officers: { user: targetId } } },
    );

    await notify(targetId, {
      type: "officer_role_changed",
      message: `Your officer role in ${org.name} was removed. You remain a member.`,
      ref: orgRef(org),
    });

    res.json({ message: "Officer role removed. They remain a member." });
  } catch (err) {
    next(err);
  }
};

// POST /api/organizations/:id/transfer-presidency  body: { "userId": "..." }
exports.transferPresidency = async (req, res, next) => {
  try {
    const org = await loadOrg(req, res);
    if (!org) return;

    if (roleOf(org, req.user._id) !== "president") {
      return res
        .status(403)
        .json({ message: "Only the president can transfer the presidency" });
    }

    const targetId = String(req.body.userId || "");
    if (!validId(targetId)) {
      return res.status(404).json({ message: "That student is not a member" });
    }
    if (targetId === String(req.user._id)) {
      return res
        .status(400)
        .json({ message: "Choose a different member to be the new president" });
    }
    if (!roleOf(org, targetId)) {
      return res
        .status(404)
        .json({ message: "That student must be a member first" });
    }

    const oldPresident = org.officers.find(
      (o) => o.user && idOf(o.user) === String(req.user._id),
    );
    oldPresident.title = "Officer";

    const target = org.officers.find(
      (o) => o.user && idOf(o.user) === targetId,
    );
    if (target) {
      target.title = "President";
    } else {
      org.officers.push({ user: targetId, title: "President" });
    }
    await org.save();

    await notify(targetId, {
      type: "presidency_transferred",
      message: `You are now the president of ${org.name}.`,
      ref: orgRef(org),
    });

    res.json({
      message: "Presidency transferred. You are now an officer.",
      president: targetId,
    });
  } catch (err) {
    next(err);
  }
};
