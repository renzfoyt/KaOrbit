const mongoose = require("mongoose");
const { RUN, api, check, section, makeUser, run } = require("./helpers");
const Notification = require("../src/models/Notification");
const {
  notify,
  notifyAdmins,
  notifyOfficers,
  notifyMembers,
} = require("../src/utils/notify");

const sleep = (ms) =>
  new Date(Date.now() + ms) && new Promise((r) => setTimeout(r, ms));
// Every message contains the run id, so cleanup removes it even for real admin accounts
const tag = `Smoke note ${RUN}`;
const count = (user, extra = {}) =>
  Notification.countDocuments({ user, ...extra });

run("Notifications", async () => {
  const A = await makeUser("a");
  const B = await makeUser("b");
  const C = await makeUser("c");
  const admin = await makeUser("admin", { admin: true });
  const unver = await makeUser("unver", { verified: false });

  section("Creating notifications (helper)");
  const one = await notify(A.id, {
    type: "announcement_posted",
    message: `${tag} one`,
  });
  check(
    "one recipient creates one notification",
    one === 1 && (await count(A.id)) === 1,
    one,
  );
  const several = await notify([B.id, B.id, C.id, null, undefined, ""], {
    type: "event_posted",
    message: `${tag} several`,
  });
  check(
    "duplicates and blanks are ignored (2 created)",
    several === 2 && (await count(B.id)) === 1 && (await count(C.id)) === 1,
    several,
  );
  check(
    "an empty recipient list creates nothing",
    (await notify([], { type: "event_posted", message: tag })) === 0,
  );
  const bad = await notify(A.id, { type: "nonsense", message: `${tag} bad` });
  check(
    "an unknown type is refused without crashing",
    bad === 0 && (await count(A.id, { message: `${tag} bad` })) === 0,
    bad,
  );
  const noType = await notify(A.id, { message: `${tag} no type` });
  check("a missing type is refused without crashing", noType === 0);
  await notify(A.id, {
    type: "event_posted",
    message: `${tag} ${"x".repeat(400)}`,
  });
  const long = await Notification.findOne({
    user: A.id,
    message: new RegExp("x{20}"),
  }).lean();
  check(
    "long messages are cut to 300 characters",
    long?.message?.length === 300,
    long?.message?.length,
  );
  await Notification.deleteMany({ user: A.id });
  check(
    "new notifications start unread",
    (await notify(A.id, { type: "event_posted", message: `${tag} fresh` })) ===
      1 && (await count(A.id, { read: false })) === 1,
  );
  await Notification.deleteMany({ user: { $in: [A.id, B.id, C.id] } });

  section("Helpers for groups");
  const adminCount = await notifyAdmins({
    type: "admin_review_needed",
    message: `${tag} admin alert`,
  });
  check(
    "administrators are notified",
    adminCount >= 1 &&
      (await count(admin.id, { message: `${tag} admin alert` })) === 1,
    adminCount,
  );
  check("regular students are not", (await count(A.id)) === 0);
  const org = {
    officers: [
      { user: A.id, title: "President" },
      { user: B.id, title: "Officer" },
      { title: "Broken" },
    ],
    members: [A.id, B.id, C.id],
  };
  const officers = await notifyOfficers(
    org,
    { type: "join_request_received", message: `${tag} officers` },
    A.id,
  );
  check(
    "officers are notified except the person who caused it",
    officers === 1 && (await count(B.id)) === 1 && (await count(A.id)) === 0,
    officers,
  );
  const members = await notifyMembers(
    org,
    { type: "announcement_posted", message: `${tag} members` },
    A.id,
  );
  check(
    "members are notified except the sender",
    members === 2 &&
      (await count(C.id)) === 1 &&
      (await count(B.id)) === 2 &&
      (await count(A.id)) === 0,
    members,
  );
  check(
    "notifications expire after 90 days",
    Notification.schema
      .indexes()
      .some(
        ([fields, opts]) =>
          fields.createdAt === 1 &&
          opts.expireAfterSeconds === 90 * 24 * 60 * 60,
      ),
  );

  section("Reading your notifications");
  const R = await makeUser("reader");
  const orgId = new mongoose.Types.ObjectId();
  const circleId = new mongoose.Types.ObjectId();
  for (let i = 1; i <= 5; i++) {
    await notify(R.id, {
      type: i === 1 ? "organization_approved" : "event_posted",
      message: `${tag} n${i}`,
      ref:
        i === 1
          ? { kind: "organization", id: orgId, organization: orgId }
          : i === 2
            ? { kind: "circle", id: circleId }
            : undefined,
    });
    await sleep(5);
  }
  const list = (u, qs = "") => api("GET", `/api/notifications${qs}`, u.token);
  const l1 = await list(R);
  const msgs = l1.data.notifications?.map((n) =>
    n.message.replace(`${tag} `, ""),
  );
  check(
    "lists everything with the unread count (200)",
    l1.status === 200 && l1.data.total === 5 && l1.data.unreadCount === 5,
    l1.data,
  );
  check(
    "newest first",
    JSON.stringify(msgs) === JSON.stringify(["n5", "n4", "n3", "n2", "n1"]),
    msgs,
  );
  const first = l1.data.notifications?.[4];
  check(
    "the reference says what it is about",
    first?.type === "organization_approved" &&
      first?.ref?.kind === "organization" &&
      first?.ref?.id === String(orgId) &&
      first?.ref?.organization === String(orgId),
    first,
  );
  check(
    "one without a reference shows null",
    l1.data.notifications?.[0]?.ref === null,
    l1.data.notifications?.[0],
  );
  const p2 = await list(R, "?limit=2&page=2");
  check(
    "paging works (page 2 of size 2 is n3 and n2)",
    JSON.stringify(
      p2.data.notifications?.map((n) => n.message.replace(`${tag} `, "")),
    ) === JSON.stringify(["n3", "n2"]) && p2.data.total === 5,
    p2.data,
  );
  check(
    "an oversized limit is capped, not an error",
    (await list(R, "?limit=500")).status === 200,
  );
  check(
    "someone else sees none of these",
    (await list(B)).data.notifications?.every(
      (n) => !n.message.endsWith(" n1"),
    ),
    (await list(B)).data,
  );
  const unreadBefore = await api(
    "GET",
    "/api/notifications/unread-count",
    R.token,
  );
  check(
    "unread count endpoint (5)",
    unreadBefore.status === 200 && unreadBefore.data.unreadCount === 5,
    unreadBefore.data,
  );

  section("Marking as read");
  const target = l1.data.notifications?.[0];
  const read = await api(
    "PATCH",
    `/api/notifications/${target?.id}/read`,
    R.token,
  );
  check(
    "marks one as read (200)",
    read.status === 200 && read.data.notification?.read === true,
    read.data,
  );
  check(
    "the unread count drops to 4",
    (await api("GET", "/api/notifications/unread-count", R.token)).data
      .unreadCount === 4,
  );
  const onlyUnread = await list(R, "?unread=true");
  check(
    "unread=true hides it",
    onlyUnread.data.total === 4 &&
      !onlyUnread.data.notifications.some((n) => n.id === target?.id),
    onlyUnread.data,
  );
  check(
    "marking it again is fine (200)",
    (await api("PATCH", `/api/notifications/${target?.id}/read`, R.token))
      .status === 200,
  );
  check(
    "someone else cannot mark yours (404)",
    (await api("PATCH", `/api/notifications/${target?.id}/read`, B.token))
      .status === 404,
  );
  check(
    "an invalid id returns 404",
    (await api("PATCH", "/api/notifications/123/read", R.token)).status === 404,
  );
  check(
    "an unknown id returns 404",
    (
      await api(
        "PATCH",
        `/api/notifications/${new mongoose.Types.ObjectId()}/read`,
        R.token,
      )
    ).status === 404,
  );
  const all = await api("PATCH", "/api/notifications/read-all", R.token);
  check(
    "mark all as read updates the remaining 4",
    all.status === 200 && all.data.updated === 4,
    all.data,
  );
  check(
    "the unread count is 0",
    (await api("GET", "/api/notifications/unread-count", R.token)).data
      .unreadCount === 0,
  );
  check(
    "marking all again updates 0",
    (await api("PATCH", "/api/notifications/read-all", R.token)).data
      .updated === 0,
  );
  check(
    "the notifications are kept, only marked read",
    (await list(R)).data.total === 5,
  );

  section("Deleting");
  const victim = l1.data.notifications?.[1];
  check(
    "someone else cannot delete yours (404)",
    (await api("DELETE", `/api/notifications/${victim?.id}`, B.token))
      .status === 404,
  );
  check(
    "you can delete your own (200)",
    (await api("DELETE", `/api/notifications/${victim?.id}`, R.token))
      .status === 200,
  );
  check("it is gone", (await list(R)).data.total === 4);
  check(
    "deleting it again returns 404",
    (await api("DELETE", `/api/notifications/${victim?.id}`, R.token))
      .status === 404,
  );
  check(
    "an invalid id returns 404",
    (await api("DELETE", "/api/notifications/123", R.token)).status === 404,
  );

  section("Login rules");
  check(
    "listing needs login (401)",
    (await api("GET", "/api/notifications", null)).status === 401,
  );
  check(
    "unread count needs login (401)",
    (await api("GET", "/api/notifications/unread-count", null)).status === 401,
  );
  check(
    "mark all needs login (401)",
    (await api("PATCH", "/api/notifications/read-all", null)).status === 401,
  );
  const blocked = await api("GET", "/api/notifications", unver.token);
  check(
    "unverified accounts are blocked (403)",
    blocked.status === 403 && blocked.data.code === "EMAIL_NOT_VERIFIED",
    blocked.data,
  );
  check(
    "an admin has their own notifications (200)",
    (await list(admin)).status === 200,
  );
});
