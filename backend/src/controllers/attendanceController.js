const Event = require("../models/Event");
const Organization = require("../models/Organization");
const Attendance = require("../models/Attendance");
const User = require("../models/User");
const {
  validId,
  idOf,
  roleOf,
  loadApprovedOrg,
} = require("../utils/orgAccess");
const { issueToken, verifyToken } = require("../utils/checkinToken");

const OPENS_BEFORE_MS = 15 * 60 * 1000;
const INVALID_CODE =
  "This check-in code is invalid or has expired. Ask an officer to show the current code.";

const isOfficerRole = (role) => role === "president" || role === "officer";

const windowState = (event, now = Date.now()) => {
  if (now < event.startsAt.getTime() - OPENS_BEFORE_MS) return "not_open";
  if (now >= event.endsAt.getTime()) return "ended";
  return "open";
};

const windowMessage = (state) =>
  state === "not_open"
    ? "Check-in opens 15 minutes before the event starts"
    : "This event has ended";

const wasRsvped = (event, userId) =>
  event.going.some((g) => idOf(g) === String(userId));

// Loads the organization and event for an officer-only route, or sends the error
const loadOfficerEvent = async (req, res) => {
  const org = await loadApprovedOrg(req, res);
  if (!org) return null;

  if (!isOfficerRole(roleOf(org, req.user._id))) {
    res
      .status(403)
      .json({ message: "Only officers of this organization can do this" });
    return null;
  }

  if (!validId(req.params.eventId)) {
    res.status(404).json({ message: "Event not found" });
    return null;
  }
  const event = await Event.findOne({
    _id: req.params.eventId,
    organization: org._id,
  });
  if (!event) {
    res.status(404).json({ message: "Event not found" });
    return null;
  }

  return { org, event };
};

// GET /api/organizations/:id/events/:eventId/check-in-code  (officers; poll every 30s)
exports.getCheckInCode = async (req, res, next) => {
  try {
    const loaded = await loadOfficerEvent(req, res);
    if (!loaded) return;
    const { event } = loaded;

    const state = windowState(event);
    if (state !== "open") {
      return res.status(400).json({ message: windowMessage(state) });
    }

    const { token, refreshInSeconds } = issueToken(event._id);
    res.json({
      token,
      refreshInSeconds,
      allowWalkIns: event.allowWalkIns === true,
      event: { id: event._id, title: event.title },
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/organizations/events/check-in  body: { "token": "..." }
exports.checkIn = async (req, res, next) => {
  try {
    const verified = verifyToken(req.body.token);
    if (!verified.ok) {
      return res.status(400).json({ message: INVALID_CODE });
    }

    const event = await Event.findById(verified.eventId);
    if (!event) return res.status(400).json({ message: INVALID_CODE });

    const org = await Organization.findById(event.organization).select(
      "name status members officers",
    );
    if (!org || org.status !== "approved") {
      return res.status(400).json({ message: INVALID_CODE });
    }

    const state = windowState(event);
    if (state !== "open") {
      return res.status(400).json({ message: windowMessage(state) });
    }

    if (event.membersOnly && !roleOf(org, req.user._id)) {
      return res
        .status(403)
        .json({ message: "Only members can check in to this event" });
    }

    const rsvped = wasRsvped(event, req.user._id);
    if (!rsvped && !event.allowWalkIns) {
      return res.status(403).json({
        message:
          "This event needs an RSVP. Ask an officer to check you in or allow walk-ins.",
      });
    }

    let record;
    try {
      record = await Attendance.create({
        event: event._id,
        organization: org._id,
        user: req.user._id,
        method: "qr",
        rsvped,
      });
    } catch (err) {
      if (err.code === 11000) {
        return res.status(409).json({ message: "You are already checked in" });
      }
      throw err;
    }

    res.status(201).json({
      message: "Checked in. Enjoy the event!",
      checkIn: {
        event: { id: event._id, title: event.title },
        organization: { id: org._id, name: org.name },
        checkedInAt: record.checkedInAt,
        rsvped,
      },
    });
  } catch (err) {
    next(err);
  }
};

// PUT /api/organizations/:id/events/:eventId/attendance-settings  body: { "allowWalkIns": true }
exports.setAttendanceSettings = async (req, res, next) => {
  try {
    const loaded = await loadOfficerEvent(req, res);
    if (!loaded) return;
    const { event } = loaded;

    const { allowWalkIns } = req.body;
    if (typeof allowWalkIns !== "boolean") {
      return res
        .status(400)
        .json({ message: "allowWalkIns must be true or false" });
    }
    if (windowState(event) === "ended") {
      return res.status(400).json({ message: windowMessage("ended") });
    }

    event.allowWalkIns = allowWalkIns;
    await event.save();

    res.json({
      message: allowWalkIns
        ? "Walk-ins are now allowed"
        : "Check-in now requires an RSVP",
      allowWalkIns,
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/organizations/:id/events/:eventId/attendance  (officers)
exports.listAttendance = async (req, res, next) => {
  try {
    const loaded = await loadOfficerEvent(req, res);
    if (!loaded) return;
    const { event } = loaded;

    const records = await Attendance.find({ event: event._id })
      .sort({ checkedInAt: 1 })
      .populate("user", "name program yearLevel")
      .lean();
    const present = records.filter((r) => r.user);

    const attendedIds = new Set(present.map((r) => idOf(r.user)));
    const noShows = event.going.filter((g) => !attendedIds.has(idOf(g))).length;

    res.json({
      allowWalkIns: event.allowWalkIns === true,
      summary: {
        rsvps: event.going.length,
        attended: present.length,
        rsvpedAttended: present.filter((r) => r.rsvped).length,
        walkIns: present.filter((r) => !r.rsvped).length,
        noShows,
      },
      attendance: present.map((r) => ({
        user: {
          id: r.user._id,
          name: r.user.name,
          program: r.user.program,
          yearLevel: r.user.yearLevel,
        },
        checkedInAt: r.checkedInAt,
        method: r.method,
        rsvped: r.rsvped,
      })),
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/organizations/:id/events/:eventId/attendance  body: { "userId": "..." }
exports.manualCheckIn = async (req, res, next) => {
  try {
    const loaded = await loadOfficerEvent(req, res);
    if (!loaded) return;
    const { org, event } = loaded;

    const userId = String(req.body.userId || "");
    if (!validId(userId) || !(await User.exists({ _id: userId }))) {
      return res.status(404).json({ message: "Student not found" });
    }
    if (windowState(event) === "not_open") {
      return res.status(400).json({ message: windowMessage("not_open") });
    }

    try {
      await Attendance.create({
        event: event._id,
        organization: org._id,
        user: userId,
        method: "manual",
        rsvped: wasRsvped(event, userId),
        checkedInBy: req.user._id,
      });
    } catch (err) {
      if (err.code === 11000) {
        return res
          .status(409)
          .json({ message: "That student is already checked in" });
      }
      throw err;
    }

    res.status(201).json({ message: "Student checked in manually" });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/organizations/:id/events/:eventId/attendance/:userId  (officers)
exports.removeAttendance = async (req, res, next) => {
  try {
    const loaded = await loadOfficerEvent(req, res);
    if (!loaded) return;

    if (!validId(req.params.userId)) {
      return res
        .status(404)
        .json({ message: "No check-in found for that student" });
    }

    const removed = await Attendance.findOneAndDelete({
      event: loaded.event._id,
      user: req.params.userId,
    });
    if (!removed) {
      return res
        .status(404)
        .json({ message: "No check-in found for that student" });
    }

    res.json({ message: "Check-in removed" });
  } catch (err) {
    next(err);
  }
};
