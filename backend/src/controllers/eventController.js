const Event = require("../models/Event");
const Attendance = require("../models/Attendance");
const {
  validId,
  idOf,
  roleOf,
  loadApprovedOrg,
} = require("../utils/orgAccess");
const { notifyMembers } = require("../utils/notify");

const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

const isOfficerRole = (role) => role === "president" || role === "officer";

const parseDate = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

// undefined/null = unlimited, otherwise a whole number from 1 to 1000
const parseCapacity = (value) => {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (!Number.isInteger(value) || value < 1 || value > 1000) {
    return { ok: false };
  }
  return { ok: true, value };
};

const eventStatus = (e, now = new Date()) =>
  e.endsAt <= now ? "ended" : e.startsAt <= now ? "ongoing" : "upcoming";

const formatEvent = (e, userId) => ({
  id: e._id,
  organization:
    e.organization && e.organization.name
      ? { id: e.organization._id, name: e.organization.name }
      : e.organization,
  title: e.title,
  description: e.description,
  location: e.location,
  startsAt: e.startsAt,
  endsAt: e.endsAt,
  status: eventStatus(e),
  capacity: e.capacity,
  spotsLeft:
    e.capacity === null || e.capacity === undefined
      ? null
      : Math.max(0, e.capacity - e.going.length),
  membersOnly: e.membersOnly,
  goingCount: e.going.length,
  isGoing: e.going.some((g) => idOf(g) === String(userId)),
  createdBy: e.createdBy,
});

const handleError = (err, res, next) => {
  if (err.name === "ValidationError") {
    const message = Object.values(err.errors)
      .map((e) => e.message)
      .join(", ");
    return res.status(400).json({ message });
  }
  next(err);
};

// Loads an event of the organization in the URL, or sends the error
const loadEvent = async (req, res, org) => {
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
  return event;
};

// Officers who may change this event (author or president), or sends the error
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

  const event = await loadEvent(req, res, org);
  if (!event) return null;

  if (idOf(event.createdBy) !== String(req.user._id) && role !== "president") {
    res.status(403).json({
      message: "Only the organizer or the president can change this event",
    });
    return null;
  }

  return { org, event };
};

// POST /api/organizations/:id/events
exports.createEvent = async (req, res, next) => {
  try {
    const org = await loadApprovedOrg(req, res);
    if (!org) return;

    if (!isOfficerRole(roleOf(org, req.user._id))) {
      return res.status(403).json({
        message: "Only officers of this organization can post events",
      });
    }

    const {
      title,
      description,
      location,
      startsAt,
      endsAt,
      capacity,
      membersOnly,
    } = req.body;

    if (
      !title ||
      !String(title).trim() ||
      !location ||
      !String(location).trim()
    ) {
      return res
        .status(400)
        .json({ message: "Title and location are required" });
    }

    const start = parseDate(startsAt);
    const end = parseDate(endsAt);
    if (!start || !end) {
      return res
        .status(400)
        .json({ message: "Valid start and end times are required" });
    }
    if (start <= new Date()) {
      return res
        .status(400)
        .json({ message: "The start time must be in the future" });
    }
    if (end <= start) {
      return res
        .status(400)
        .json({ message: "The end time must be after the start time" });
    }
    if (end - start > MAX_DURATION_MS) {
      return res
        .status(400)
        .json({ message: "An event can last at most 24 hours" });
    }

    const cap = parseCapacity(capacity);
    if (!cap.ok) {
      return res
        .status(400)
        .json({ message: "Capacity must be a whole number from 1 to 1000" });
    }
    if (membersOnly !== undefined && typeof membersOnly !== "boolean") {
      return res
        .status(400)
        .json({ message: "membersOnly must be true or false" });
    }

    const event = await Event.create({
      organization: org._id,
      createdBy: req.user._id,
      title,
      description,
      location,
      startsAt: start,
      endsAt: end,
      capacity: cap.value,
      membersOnly: membersOnly === true,
    });

    // Everyone in the organization except the officer who posted it
    await notifyMembers(
      org,
      {
        type: "event_posted",
        message: `New event in ${org.name}: ${event.title}`,
        ref: { kind: "event", id: event._id, organization: org._id },
      },
      req.user._id,
    );

    res.status(201).json({
      message: "Event created",
      event: formatEvent(event, req.user._id),
    });
  } catch (err) {
    handleError(err, res, next);
  }
};

// GET /api/organizations/:id/events?when=upcoming|past|all&page=1
exports.listEvents = async (req, res, next) => {
  try {
    const org = await loadApprovedOrg(req, res);
    if (!org) return;

    const when = ["upcoming", "past", "all"].includes(req.query.when)
      ? req.query.when
      : "upcoming";
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);

    const now = new Date();
    const filter = { organization: org._id };
    let sort = { startsAt: -1 };
    if (when === "upcoming") {
      filter.endsAt = { $gt: now }; // includes events happening right now
      sort = { startsAt: 1 };
    } else if (when === "past") {
      filter.endsAt = { $lte: now };
    }

    const [events, total] = await Promise.all([
      Event.find(filter)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Event.countDocuments(filter),
    ]);

    res.json({
      when,
      page,
      total,
      events: events.map((e) => formatEvent(e, req.user._id)),
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/organizations/:id/events/:eventId
exports.getEvent = async (req, res, next) => {
  try {
    const org = await loadApprovedOrg(req, res);
    if (!org) return;
    const event = await loadEvent(req, res, org);
    if (!event) return;

    res.json({ event: formatEvent(event, req.user._id) });
  } catch (err) {
    next(err);
  }
};

// PUT /api/organizations/:id/events/:eventId
exports.updateEvent = async (req, res, next) => {
  try {
    const loaded = await loadModifiable(req, res);
    if (!loaded) return;
    const { event } = loaded;

    if (event.endsAt <= new Date()) {
      return res
        .status(400)
        .json({ message: "Past events can no longer be edited" });
    }

    const {
      title,
      description,
      location,
      startsAt,
      endsAt,
      capacity,
      membersOnly,
    } = req.body;

    if (title !== undefined) {
      if (!String(title).trim()) {
        return res.status(400).json({ message: "Title cannot be empty" });
      }
      event.title = title;
    }
    if (location !== undefined) {
      if (!String(location).trim()) {
        return res.status(400).json({ message: "Location cannot be empty" });
      }
      event.location = location;
    }
    if (description !== undefined) event.description = description;

    if (startsAt !== undefined || endsAt !== undefined) {
      const start =
        startsAt !== undefined ? parseDate(startsAt) : event.startsAt;
      const end = endsAt !== undefined ? parseDate(endsAt) : event.endsAt;
      if (!start || !end) {
        return res.status(400).json({ message: "Invalid start or end time" });
      }
      if (startsAt !== undefined && start <= new Date()) {
        return res
          .status(400)
          .json({ message: "The start time must be in the future" });
      }
      if (end <= start) {
        return res
          .status(400)
          .json({ message: "The end time must be after the start time" });
      }
      if (end - start > MAX_DURATION_MS) {
        return res
          .status(400)
          .json({ message: "An event can last at most 24 hours" });
      }
      event.startsAt = start;
      event.endsAt = end;
    }

    if (capacity !== undefined) {
      const cap = parseCapacity(capacity);
      if (!cap.ok) {
        return res
          .status(400)
          .json({ message: "Capacity must be a whole number from 1 to 1000" });
      }
      if (cap.value !== null && cap.value < event.going.length) {
        return res.status(400).json({
          message: `Capacity cannot be lower than the ${event.going.length} students already going`,
        });
      }
      event.capacity = cap.value;
    }

    if (membersOnly !== undefined) {
      if (typeof membersOnly !== "boolean") {
        return res
          .status(400)
          .json({ message: "membersOnly must be true or false" });
      }
      event.membersOnly = membersOnly;
    }

    await event.save();
    res.json({
      message: "Event updated",
      event: formatEvent(event, req.user._id),
    });
  } catch (err) {
    handleError(err, res, next);
  }
};

// DELETE /api/organizations/:id/events/:eventId
exports.deleteEvent = async (req, res, next) => {
  try {
    const loaded = await loadModifiable(req, res);
    if (!loaded) return;

    await Attendance.deleteMany({ event: loaded.event._id });
    await loaded.event.deleteOne();
    res.json({ message: "Event deleted" });
  } catch (err) {
    next(err);
  }
};

// POST /api/organizations/:id/events/:eventId/rsvp
exports.rsvp = async (req, res, next) => {
  try {
    const org = await loadApprovedOrg(req, res);
    if (!org) return;
    const event = await loadEvent(req, res, org);
    if (!event) return;

    if (event.startsAt <= new Date()) {
      return res
        .status(400)
        .json({ message: "RSVP is closed because this event has started" });
    }
    if (event.membersOnly && !roleOf(org, req.user._id)) {
      return res
        .status(403)
        .json({ message: "Only members can RSVP to this event" });
    }

    // Atomic: only adds you if you are not already going and a spot is free
    const updated = await Event.findOneAndUpdate(
      {
        _id: event._id,
        going: { $ne: req.user._id },
        $or: [
          { capacity: null },
          { $expr: { $lt: [{ $size: "$going" }, "$capacity"] } },
        ],
      },
      { $addToSet: { going: req.user._id } },
      { returnDocument: "after" },
    );

    if (updated) {
      return res.json({
        message: "You are going",
        event: formatEvent(updated, req.user._id),
      });
    }

    // It failed, so work out why
    const fresh = await Event.findById(event._id);
    if (fresh && fresh.going.some((g) => idOf(g) === String(req.user._id))) {
      return res.status(400).json({ message: "You already RSVPed" });
    }
    res.status(400).json({ message: "This event is full" });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/organizations/:id/events/:eventId/rsvp
exports.cancelRsvp = async (req, res, next) => {
  try {
    const org = await loadApprovedOrg(req, res);
    if (!org) return;
    const event = await loadEvent(req, res, org);
    if (!event) return;

    if (event.startsAt <= new Date()) {
      return res.status(400).json({
        message: "You can no longer cancel because the event has started",
      });
    }

    const updated = await Event.findOneAndUpdate(
      { _id: event._id, going: req.user._id },
      { $pull: { going: req.user._id } },
      { returnDocument: "after" },
    );
    if (!updated) {
      return res.status(400).json({ message: "You have not RSVPed" });
    }

    res.json({
      message: "RSVP cancelled",
      event: formatEvent(updated, req.user._id),
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/organizations/:id/events/:eventId/attendees  (officers only)
exports.listAttendees = async (req, res, next) => {
  try {
    const org = await loadApprovedOrg(req, res);
    if (!org) return;

    if (!isOfficerRole(roleOf(org, req.user._id))) {
      return res
        .status(403)
        .json({ message: "Only officers of this organization can do this" });
    }

    const event = await loadEvent(req, res, org);
    if (!event) return;

    await event.populate("going", "name program yearLevel");

    res.json({
      total: event.going.length,
      attendees: event.going.map((u) => ({
        id: u._id,
        name: u.name,
        program: u.program,
        yearLevel: u.yearLevel,
      })),
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/organizations/events/upcoming?scope=all|going&limit=30
exports.upcomingEvents = async (req, res, next) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 30, 50);
    const filter = { endsAt: { $gt: new Date() } };
    if (req.query.scope === "going") filter.going = req.user._id;

    const events = await Event.find(filter)
      .sort({ startsAt: 1 })
      .limit(limit)
      .populate("organization", "name")
      .lean();

    res.json({ events: events.map((e) => formatEvent(e, req.user._id)) });
  } catch (err) {
    next(err);
  }
};
