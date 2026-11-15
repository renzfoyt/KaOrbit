const mongoose = require("mongoose");
const Organization = require("../models/Organization");
const MembershipRequest = require("../models/MembershipRequest");
const { notify, notifyOfficers } = require("../utils/notify");

const MAX_PENDING_REQUESTS = 10;
const STATUSES = ["pending", "approved", "rejected"];
const USER_FIELDS = "name email program yearLevel";

const validId = (id) => mongoose.isValidObjectId(id);
const idOf = (v) => String(v && v._id ? v._id : v);

const requestMessage = (r) => {
  if (r.status === "pending") {
    return "Waiting for an officer to review your request.";
  }
  if (r.status === "approved") return "Approved. You are now a member.";
  const why = r.decisionReason ? `: ${r.decisionReason}` : "";
  return `Declined by the officers${why}.`;
};

// What the student sees
const formatRequest = (r) => ({
  id: r._id,
  organization:
    r.organization && r.organization.name
      ? { id: r.organization._id, name: r.organization.name }
      : r.organization,
  status: r.status,
  statusMessage: requestMessage(r),
  message: r.message,
  decisionReason: r.status === "rejected" ? r.decisionReason : "",
  createdAt: r.createdAt,
  decidedAt: r.decidedAt,
});

// What the officers see
const formatForOfficer = (r) => ({
  id: r._id,
  status: r.status,
  message: r.message,
  decisionReason: r.decisionReason,
  user: r.user
    ? {
        id: r.user._id,
        name: r.user.name,
        email: r.user.email,
        program: r.user.program,
        yearLevel: r.user.yearLevel,
      }
    : null,
  createdAt: r.createdAt,
  decidedAt: r.decidedAt,
});

// Loads an approved organization the current user is an officer of, or sends the error
const loadManagedOrg = async (req, res) => {
  if (!validId(req.params.id)) {
    res.status(404).json({ message: "Organization not found" });
    return null;
  }

  const org = await Organization.findById(req.params.id).select(
    "name status officers members",
  );
  if (!org || org.status !== "approved") {
    res.status(404).json({ message: "Organization not found" });
    return null;
  }

  const isOfficer = org.officers.some(
    (o) => o.user && idOf(o.user) === String(req.user._id),
  );
  if (!isOfficer) {
    res
      .status(403)
      .json({ message: "Only officers of this organization can do this" });
    return null;
  }

  return org;
};

// POST /api/organizations/:id/join-requests  body: { "message": "optional" }
exports.requestToJoin = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) {
      return res.status(404).json({ message: "Organization not found" });
    }

    const org = await Organization.findById(req.params.id).select(
      "name status members officers",
    );
    if (!org || org.status !== "approved") {
      return res.status(404).json({ message: "Organization not found" });
    }

    if (org.members.some((m) => idOf(m) === String(req.user._id))) {
      return res
        .status(400)
        .json({ message: "You are already a member of this organization" });
    }

    const pending = await MembershipRequest.countDocuments({
      user: req.user._id,
      status: "pending",
    });
    if (pending >= MAX_PENDING_REQUESTS) {
      return res.status(400).json({
        message: `You can have at most ${MAX_PENDING_REQUESTS} pending requests at a time`,
      });
    }

    const message = String(req.body.message || "").trim();
    if (message.length > 300) {
      return res
        .status(400)
        .json({ message: "Message must be 300 characters or fewer" });
    }

    const request = await MembershipRequest.create({
      organization: org._id,
      user: req.user._id,
      message,
    });

    await notifyOfficers(
      org,
      {
        type: "join_request_received",
        message: `${req.user.name} asked to join ${org.name}`,
        ref: { kind: "join_request", id: request._id, organization: org._id },
      },
      req.user._id,
    );

    res.status(201).json({
      message: "Request sent. An officer will review it.",
      request: formatRequest(request),
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({
        message: "You already have a pending request for this organization",
      });
    }
    next(err);
  }
};

// DELETE /api/organizations/:id/join-requests/mine  (cancel your own pending request)
exports.cancelMyRequest = async (req, res, next) => {
  try {
    if (!validId(req.params.id)) {
      return res.status(404).json({ message: "Request not found" });
    }

    const removed = await MembershipRequest.findOneAndDelete({
      organization: req.params.id,
      user: req.user._id,
      status: "pending",
    });
    if (!removed) {
      return res.status(404).json({ message: "No pending request found" });
    }

    res.json({ message: "Request cancelled" });
  } catch (err) {
    next(err);
  }
};

// GET /api/organizations/requests/mine  (all your requests, newest first)
exports.myRequests = async (req, res, next) => {
  try {
    const requests = await MembershipRequest.find({ user: req.user._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate("organization", "name")
      .lean();

    res.json({ requests: requests.map(formatRequest) });
  } catch (err) {
    next(err);
  }
};

// GET /api/organizations/:id/join-requests?status=pending&page=1  (officers only)
exports.listJoinRequests = async (req, res, next) => {
  try {
    const org = await loadManagedOrg(req, res);
    if (!org) return;

    const status = STATUSES.includes(req.query.status)
      ? req.query.status
      : "pending";
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);

    const filter = { organization: org._id, status };
    const [requests, total] = await Promise.all([
      MembershipRequest.find(filter)
        .sort({ createdAt: status === "pending" ? 1 : -1 }) // oldest first in the queue
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("user", USER_FIELDS)
        .lean(),
      MembershipRequest.countDocuments(filter),
    ]);

    res.json({ status, page, total, requests: requests.map(formatForOfficer) });
  } catch (err) {
    next(err);
  }
};

// Shared by approve and reject (officers only)
const decide = (newStatus) => async (req, res, next) => {
  try {
    const org = await loadManagedOrg(req, res);
    if (!org) return;

    if (!validId(req.params.requestId)) {
      return res.status(404).json({ message: "Request not found" });
    }

    let reason = "";
    if (newStatus === "rejected") {
      reason = String(req.body.reason || "").trim();
      if (reason.length > 300) {
        return res
          .status(400)
          .json({ message: "Reason must be 300 characters or fewer" });
      }
    }

    // The status filter makes this safe if two officers click at the same time
    const updated = await MembershipRequest.findOneAndUpdate(
      {
        _id: req.params.requestId,
        organization: org._id,
        status: "pending",
      },
      {
        $set: {
          status: newStatus,
          decisionReason: reason,
          decidedBy: req.user._id,
          decidedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    ).populate("user", USER_FIELDS);

    if (!updated) {
      const existing = await MembershipRequest.findOne({
        _id: req.params.requestId,
        organization: org._id,
      }).lean();
      if (!existing) {
        return res.status(404).json({ message: "Request not found" });
      }
      return res
        .status(409)
        .json({ message: `This request was already ${existing.status}` });
    }

    if (newStatus === "approved" && updated.user) {
      await Organization.updateOne(
        { _id: org._id },
        { $addToSet: { members: updated.user._id } },
      );
    }

    await notify(updated.user && updated.user._id, {
      type:
        newStatus === "approved"
          ? "join_request_approved"
          : "join_request_declined",
      message:
        newStatus === "approved"
          ? `You were accepted into ${org.name}. Welcome!`
          : `Your request to join ${org.name} was declined${reason ? `: ${reason}` : ""}.`,
      ref: { kind: "organization", id: org._id, organization: org._id },
    });

    res.json({
      message:
        newStatus === "approved"
          ? "Request approved. They are now a member."
          : "Request declined.",
      request: formatForOfficer(updated),
    });
  } catch (err) {
    next(err);
  }
};

exports.approveRequest = decide("approved");
exports.rejectRequest = decide("rejected");
