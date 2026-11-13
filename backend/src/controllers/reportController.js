const Event = require("../models/Event");
const Attendance = require("../models/Attendance");
const Announcement = require("../models/Announcement");
const MembershipRequest = require("../models/MembershipRequest");
const Organization = require("../models/Organization");
const Circle = require("../models/Circle");
const User = require("../models/User");
const { roleOf, loadApprovedOrg } = require("../utils/orgAccess");

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

// Reads ?from= and ?to=. A date-only "to" includes that whole day.
const parseRange = (query) => {
  const range = {};
  if (query.from !== undefined) {
    const d = new Date(query.from);
    if (Number.isNaN(d.getTime()))
      return { error: "from must be a valid date" };
    range.from = d;
  }
  if (query.to !== undefined) {
    const d = new Date(query.to);
    if (Number.isNaN(d.getTime())) return { error: "to must be a valid date" };
    range.to = DATE_ONLY.test(String(query.to))
      ? new Date(d.getTime() + DAY_MS - 1)
      : d;
  }
  if (range.from && range.to && range.to < range.from) {
    return { error: "to must not be before from" };
  }
  return { range };
};

// A Mongo date condition for the range, or null when no range was given
const between = (range) => {
  const f = {};
  if (range.from) f.$gte = range.from;
  if (range.to) f.$lte = range.to;
  return Object.keys(f).length ? f : null;
};

const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const sum = (arr, key) => arr.reduce((s, r) => s + r[key], 0);

const statusCounts = (rows) => {
  const out = { approved: 0, pending: 0, rejected: 0 };
  for (const r of rows) if (r._id in out) out[r._id] = r.n;
  return out;
};

// GET /api/organizations/:id/report?from=2026-11-01&to=2026-11-30  (officers only)
exports.organizationReport = async (req, res, next) => {
  try {
    const org = await loadApprovedOrg(req, res);
    if (!org) return;

    const role = roleOf(org, req.user._id);
    if (role !== "president" && role !== "officer") {
      return res.status(403).json({
        message: "Only officers of this organization can view reports",
      });
    }

    const { range, error } = parseRange(req.query);
    if (error) return res.status(400).json({ message: error });

    const now = new Date();
    const rangeFilter = between(range);

    const eventFilter = { organization: org._id };
    if (rangeFilter) eventFilter.startsAt = rangeFilter;
    const events = await Event.find(eventFilter)
      .sort({ startsAt: -1 })
      .select("title startsAt endsAt going")
      .lean();

    const att = await Attendance.aggregate([
      { $match: { event: { $in: events.map((e) => e._id) } } },
      {
        $group: {
          _id: "$event",
          attended: { $sum: 1 },
          rsvpedAttended: { $sum: { $cond: ["$rsvped", 1, 0] } },
        },
      },
    ]);
    const attById = new Map(att.map((a) => [String(a._id), a]));

    const announcementFilter = { organization: org._id };
    const requestFilter = { organization: org._id };
    if (rangeFilter) {
      announcementFilter.createdAt = rangeFilter;
      requestFilter.createdAt = rangeFilter;
    }

    const [announcements, requestCounts, pendingNow] = await Promise.all([
      Announcement.countDocuments(announcementFilter),
      MembershipRequest.aggregate([
        { $match: requestFilter },
        { $group: { _id: "$status", n: { $sum: 1 } } },
      ]),
      MembershipRequest.countDocuments({
        organization: org._id,
        status: "pending",
      }),
    ]);
    const requests = statusCounts(requestCounts);

    const rows = events.map((e) => {
      const held = e.endsAt <= now;
      const a = attById.get(String(e._id)) || {
        attended: 0,
        rsvpedAttended: 0,
      };
      const rsvps = e.going.length;
      return {
        id: e._id,
        title: e.title,
        startsAt: e.startsAt,
        status: held ? "held" : e.startsAt <= now ? "ongoing" : "upcoming",
        held,
        rsvps,
        attended: a.attended,
        rsvpedAttended: a.rsvpedAttended,
        walkIns: a.attended - a.rsvpedAttended,
        noShows: held ? Math.max(0, rsvps - a.rsvpedAttended) : null,
      };
    });

    const held = rows.filter((r) => r.held);
    const rsvps = sum(held, "rsvps");
    const rsvpedAttended = sum(held, "rsvpedAttended");
    const attended = sum(held, "attended");

    res.json({
      range: { from: range.from || null, to: range.to || null },
      generatedAt: now,
      summary: {
        members: org.members.length,
        officers: org.officers.length,
        eventsScheduled: rows.length,
        eventsHeld: held.length,
        eventsUpcoming: rows.length - held.length, // includes events happening now
        rsvps,
        attended,
        rsvpedAttended,
        walkIns: attended - rsvpedAttended,
        noShows: sum(held, "noShows"),
        rsvpShowRate: pct(rsvpedAttended, rsvps),
        avgAttendance: held.length
          ? Math.round((attended / held.length) * 10) / 10
          : null,
        announcementsPosted: announcements,
      },
      joinRequests: {
        pendingNow,
        approved: requests.approved,
        rejected: requests.rejected,
      },
      events: rows.slice(0, 100),
      eventsTruncated: rows.length > 100,
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/admin/reports/overview?from=...&to=...&limit=20  (Student Affairs)
exports.adminOverview = async (req, res, next) => {
  try {
    const { range, error } = parseRange(req.query);
    if (error) return res.status(400).json({ message: error });

    const now = new Date();
    const rangeFilter = between(range);
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);

    const eventFilter = {};
    if (rangeFilter) eventFilter.startsAt = rangeFilter;
    const announcementFilter = {};
    if (rangeFilter) announcementFilter.createdAt = rangeFilter;

    const distinctMembers = (Model) =>
      Model.aggregate([
        { $match: { status: "approved" } },
        { $unwind: "$members" },
        { $group: { _id: "$members" } },
        { $count: "n" },
      ]);

    const [
      orgStatus,
      circleStatus,
      students,
      membershipTotal,
      orgMembers,
      circleMembers,
      eventStats,
      heldIds,
      announcementStats,
      orgs,
    ] = await Promise.all([
      Organization.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
      Circle.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
      User.countDocuments({ role: { $ne: "admin" } }),
      Organization.aggregate([
        { $match: { status: "approved" } },
        { $group: { _id: null, n: { $sum: { $size: "$members" } } } },
      ]),
      distinctMembers(Organization),
      distinctMembers(Circle),
      Event.aggregate([
        { $match: eventFilter },
        {
          $group: {
            _id: "$organization",
            scheduled: { $sum: 1 },
            held: { $sum: { $cond: [{ $lte: ["$endsAt", now] }, 1, 0] } },
            rsvps: {
              $sum: {
                $cond: [{ $lte: ["$endsAt", now] }, { $size: "$going" }, 0],
              },
            },
          },
        },
      ]),
      Event.distinct("_id", { ...eventFilter, endsAt: { $lte: now } }),
      Announcement.aggregate([
        { $match: announcementFilter },
        { $group: { _id: "$organization", n: { $sum: 1 } } },
      ]),
      Organization.find({ status: "approved" })
        .select("name category members")
        .lean(),
    ]);

    const checkIns = await Attendance.aggregate([
      { $match: { event: { $in: heldIds } } },
      { $group: { _id: "$organization", n: { $sum: 1 } } },
    ]);

    const eventsByOrg = new Map(eventStats.map((e) => [String(e._id), e]));
    const checkInsByOrg = new Map(checkIns.map((c) => [String(c._id), c.n]));
    const announcementsByOrg = new Map(
      announcementStats.map((a) => [String(a._id), a.n]),
    );

    const rows = orgs
      .map((o) => {
        const e = eventsByOrg.get(String(o._id)) || {
          scheduled: 0,
          held: 0,
          rsvps: 0,
        };
        return {
          id: o._id,
          name: o.name,
          category: o.category,
          members: o.members.length,
          eventsScheduled: e.scheduled,
          eventsHeld: e.held,
          rsvps: e.rsvps,
          checkIns: checkInsByOrg.get(String(o._id)) || 0,
          announcements: announcementsByOrg.get(String(o._id)) || 0,
          noEventsHeld: e.held === 0,
        };
      })
      .sort(
        (a, b) =>
          b.eventsHeld - a.eventsHeld ||
          b.checkIns - a.checkIns ||
          String(a.name).localeCompare(b.name),
      );

    const orgCounts = statusCounts(orgStatus);
    const circleCounts = statusCounts(circleStatus);

    res.json({
      range: { from: range.from || null, to: range.to || null },
      generatedAt: now,
      students,
      organizations: {
        ...orgCounts,
        memberships: membershipTotal[0]?.n || 0,
        studentsInOrganizations: orgMembers[0]?.n || 0,
        noEventsHeld: rows.filter((r) => r.noEventsHeld).length,
      },
      circles: {
        ...circleCounts,
        studentsInCircles: circleMembers[0]?.n || 0,
      },
      events: {
        scheduled: sum(eventStats, "scheduled"),
        held: sum(eventStats, "held"),
        rsvps: sum(eventStats, "rsvps"),
        checkIns: checkIns.reduce((s, c) => s + c.n, 0),
      },
      announcementsPosted: announcementStats.reduce((s, a) => s + a.n, 0),
      queues: {
        organizationsPending: orgCounts.pending,
        circlesPending: circleCounts.pending,
      },
      organizationsRanking: rows.slice(0, limit),
    });
  } catch (err) {
    next(err);
  }
};
