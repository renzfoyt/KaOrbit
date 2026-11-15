const User = require("../models/User");
const Circle = require("../models/Circle");
const Organization = require("../models/Organization");
const MembershipRequest = require("../models/MembershipRequest");
const Announcement = require("../models/Announcement");
const Event = require("../models/Event");
const Attendance = require("../models/Attendance");
const Notification = require("../models/Notification");
const { roleOf, idOf } = require("../utils/orgAccess");
const { currentVersion, noticeUrl } = require("../utils/privacyNotice");

const EXPORT_LIMIT = 1000;

// GET /api/auth/privacy-notice  (public)
exports.privacyNotice = (req, res) => {
  res.json({ version: currentVersion(), url: noticeUrl() });
};

// POST /api/auth/consent  body: { "privacyNoticeVersion": "..." }
exports.acceptConsent = async (req, res, next) => {
  try {
    const version = (req.body || {}).privacyNoticeVersion;
    if (version !== currentVersion()) {
      return res
        .status(400)
        .json({ message: "That is not the current privacy notice version" });
    }

    req.user.consent = { version, acceptedAt: new Date() };
    await req.user.save();

    res.json({
      message: "Thank you. Your consent was recorded.",
      consent: {
        version: req.user.consent.version,
        acceptedAt: req.user.consent.acceptedAt,
      },
      consentCurrent: true,
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/auth/me/export  (everything KaOrbit holds about you, as a JSON download)
exports.exportMyData = async (req, res, next) => {
  try {
    const uid = req.user._id;
    const u = req.user;

    const [circles, orgs, requests, rsvps, attendance, announcements, events] =
      await Promise.all([
        Circle.find({ $or: [{ owner: uid }, { members: uid }] })
          .select("name description interests status owner createdAt")
          .limit(EXPORT_LIMIT)
          .lean(),
        Organization.find({ $or: [{ creator: uid }, { members: uid }] })
          .select("name status creator officers members createdAt")
          .limit(EXPORT_LIMIT)
          .lean(),
        MembershipRequest.find({ user: uid })
          .populate("organization", "name")
          .limit(EXPORT_LIMIT)
          .lean(),
        Event.find({ going: uid })
          .populate("organization", "name")
          .select("title startsAt endsAt organization")
          .limit(EXPORT_LIMIT)
          .lean(),
        Attendance.find({ user: uid })
          .populate("event", "title startsAt")
          .limit(EXPORT_LIMIT)
          .lean(),
        Announcement.find({ author: uid })
          .populate("organization", "name")
          .limit(EXPORT_LIMIT)
          .lean(),
        Event.find({ createdBy: uid })
          .populate("organization", "name")
          .select("title startsAt endsAt organization")
          .limit(EXPORT_LIMIT)
          .lean(),
      ]);

    res.setHeader(
      "Content-Disposition",
      'attachment; filename="kaorbit-my-data.json"',
    );
    res.json({
      exportedAt: new Date(),
      profile: {
        name: u.name,
        email: u.email,
        program: u.program,
        yearLevel: u.yearLevel,
        interests: u.interests,
        bio: u.bio,
        role: u.role,
        emailVerified: u.emailVerified === true,
        createdAt: u.createdAt,
        consent:
          u.consent && u.consent.version
            ? { version: u.consent.version, acceptedAt: u.consent.acceptedAt }
            : null,
      },
      circles: circles.map((c) => ({
        name: c.name,
        description: c.description,
        interests: c.interests,
        status: c.status,
        role: idOf(c.owner) === String(uid) ? "owner" : "member",
        createdAt: c.createdAt,
      })),
      organizations: orgs.map((o) => ({
        name: o.name,
        status: o.status,
        role: roleOf(o, uid),
        createdByYou: idOf(o.creator) === String(uid),
        createdAt: o.createdAt,
      })),
      membershipRequests: requests.map((r) => ({
        organization: r.organization ? r.organization.name : null,
        status: r.status,
        message: r.message,
        decisionReason: r.decisionReason,
        requestedAt: r.createdAt,
        decidedAt: r.decidedAt,
      })),
      rsvps: rsvps.map((e) => ({
        event: e.title,
        organization: e.organization ? e.organization.name : null,
        startsAt: e.startsAt,
      })),
      attendance: attendance.map((a) => ({
        event: a.event ? a.event.title : null,
        checkedInAt: a.checkedInAt,
        method: a.method,
      })),
      announcementsPosted: announcements.map((a) => ({
        organization: a.organization ? a.organization.name : null,
        title: a.title,
        body: a.body,
        postedAt: a.createdAt,
      })),
      eventsCreated: events.map((e) => ({
        title: e.title,
        organization: e.organization ? e.organization.name : null,
        startsAt: e.startsAt,
        endsAt: e.endsAt,
      })),
    });
  } catch (err) {
    next(err);
  }
};

// Deletes organizations together with everything that belongs to them
const deleteOrganizations = async (orgIds) => {
  if (!orgIds.length) return;
  const events = await Event.find({ organization: { $in: orgIds } })
    .select("_id")
    .lean();
  await Attendance.deleteMany({
    $or: [
      { organization: { $in: orgIds } },
      { event: { $in: events.map((e) => e._id) } },
    ],
  });
  await Announcement.deleteMany({ organization: { $in: orgIds } });
  await MembershipRequest.deleteMany({ organization: { $in: orgIds } });
  await Event.deleteMany({ organization: { $in: orgIds } });
  await Organization.deleteMany({ _id: { $in: orgIds } });
};

// DELETE /api/auth/me  body: { "password": "..." }   (permanent)
exports.deleteMyAccount = async (req, res, next) => {
  try {
    const password = (req.body || {}).password;
    if (typeof password !== "string" || !password) {
      return res
        .status(400)
        .json({ message: "Your password is required to delete your account" });
    }

    const user = await User.findById(req.user._id).select("+password");
    if (!(await user.matchPassword(password))) {
      return res.status(400).json({ message: "Password is incorrect" });
    }

    if (user.role === "admin") {
      return res.status(409).json({
        message:
          "Administrator accounts cannot be deleted here. Ask another administrator.",
      });
    }

    const uid = user._id;

    // A president of an organization that still has other members must hand over first
    const memberOrgs = await Organization.find({
      members: uid,
      status: "approved",
    });
    const presidentOf = memberOrgs.filter(
      (o) => roleOf(o, uid) === "president",
    );
    const blocking = presidentOf.filter((o) => o.members.length > 1);
    if (blocking.length) {
      return res.status(409).json({
        message:
          "Transfer the presidency of your organization before deleting your account",
        organizations: blocking.map((o) => ({ id: o._id, name: o.name })),
      });
    }

    // Organizations that die with you: ones where you are the only member,
    // plus anything you created that was never approved
    const unapproved = await Organization.find({
      creator: uid,
      status: { $ne: "approved" },
    })
      .select("_id")
      .lean();
    const orgIdsToDelete = [
      ...presidentOf.map((o) => o._id),
      ...unapproved.map((o) => o._id),
    ];
    await deleteOrganizations(orgIdsToDelete);

    // Your place in every other organization, and your activity
    await Organization.updateMany(
      { $or: [{ members: uid }, { "officers.user": uid }] },
      { $pull: { members: uid, officers: { user: uid } } },
    );
    await Event.updateMany({ going: uid }, { $pull: { going: uid } });
    await Attendance.deleteMany({ user: uid });
    await MembershipRequest.deleteMany({ user: uid });
    await Notification.deleteMany({ user: uid });

    // Circles you own pass to the next member, or are deleted if you are alone
    let circlesDeleted = 0;
    let circlesHandedOver = 0;
    const owned = await Circle.find({ owner: uid });
    for (const circle of owned) {
      const rest = circle.members.filter((m) => idOf(m) !== String(uid));
      if (!rest.length) {
        await circle.deleteOne();
        circlesDeleted++;
      } else {
        circle.owner = rest[0];
        circle.members = rest;
        await circle.save();
        circlesHandedOver++;
      }
    }
    await Circle.updateMany({ members: uid }, { $pull: { members: uid } });

    // Last, so a failure above can simply be retried
    await User.deleteOne({ _id: uid });

    res.json({
      message: "Your account and personal data were deleted.",
      summary: {
        organizationsDeleted: orgIdsToDelete.length,
        circlesDeleted,
        circlesHandedOver,
      },
    });
  } catch (err) {
    next(err);
  }
};
