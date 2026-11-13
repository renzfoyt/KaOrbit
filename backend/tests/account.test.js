const {
  RUN,
  api,
  check,
  section,
  makeUser,
  consentFields,
  run,
} = require("./helpers");
const User = require("../src/models/User");
const Circle = require("../src/models/Circle");
const Organization = require("../src/models/Organization");
const Event = require("../src/models/Event");
const Attendance = require("../src/models/Attendance");
const MembershipRequest = require("../src/models/MembershipRequest");
const { currentVersion } = require("../src/utils/privacyNotice");

const DOMAIN = process.env.ALLOWED_EMAIL_DOMAIN;
const PASSWORD = "Smoke12345";
const minutes = (m) => new Date(Date.now() + m * 60 * 1000);
const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();

run("Accounts: consent, data export, and account deletion", async () => {
  section("Consent at registration");
  const regBody = (n, extra = {}) => ({
    name: "Smoke Consent",
    email: `smoke.${RUN}.consent${n}@${DOMAIN}`,
    password: PASSWORD,
    ...extra,
  });
  const register = (body) => api("POST", "/api/auth/register", null, body);

  const none = await register(regBody(1));
  check(
    "no consent is refused (400)",
    none.status === 400 && /privacy notice/i.test(none.data.message || ""),
    none.data,
  );
  check(
    "declining is refused (400)",
    (
      await register(
        regBody(1, {
          acceptPrivacyNotice: false,
          privacyNoticeVersion: currentVersion(),
        }),
      )
    ).status === 400,
  );
  check(
    '"yes" instead of true is refused (400)',
    (
      await register(
        regBody(1, {
          acceptPrivacyNotice: "yes",
          privacyNoticeVersion: currentVersion(),
        }),
      )
    ).status === 400,
  );
  const noVersion = await register(regBody(1, { acceptPrivacyNotice: true }));
  check(
    "a missing version is refused (400)",
    noVersion.status === 400,
    noVersion.data,
  );
  const oldVersion = await register(
    regBody(1, { acceptPrivacyNotice: true, privacyNoticeVersion: "v0-old" }),
  );
  check(
    "an outdated version is refused with a clear message (400)",
    oldVersion.status === 400 && /changed/i.test(oldVersion.data.message || ""),
    oldVersion.data,
  );
  check(
    "no account was created by the refused attempts",
    (await User.findOne({ email: `smoke.${RUN}.consent1@${DOMAIN}` })) === null,
  );

  const good = await register(regBody(2, consentFields()));
  check(
    "accepting the current notice registers the account (201)",
    good.status === 201,
    good.data,
  );
  check(
    "the response shows the accepted version and consentCurrent true",
    good.data.user?.consent?.version === currentVersion() &&
      !!good.data.user?.consent?.acceptedAt &&
      good.data.user?.consentCurrent === true,
    good.data.user,
  );
  const stored = await User.findOne({
    email: `smoke.${RUN}.consent2@${DOMAIN}`,
  });
  check(
    "the version and time are stored",
    stored?.consent?.version === currentVersion() &&
      stored?.consent?.acceptedAt instanceof Date,
    stored?.consent,
  );

  const notice = await api("GET", "/api/auth/privacy-notice", null);
  check(
    "the current notice version is public (200)",
    notice.status === 200 &&
      notice.data.version === currentVersion() &&
      "url" in notice.data,
    notice.data,
  );

  section("Re-accepting after a notice change");
  const legacy = await makeUser("legacy");
  const me = (u) => api("GET", "/api/auth/me", u.token);
  const accept = (u, version) =>
    api("POST", "/api/auth/consent", u.token, {
      privacyNoticeVersion: version,
    });

  await User.updateOne({ _id: legacy.id }, { $unset: { consent: 1 } });
  let m = (await me(legacy)).data.user;
  check(
    "an account with no consent shows consent null and consentCurrent false",
    m?.consent === null && m?.consentCurrent === false,
    m,
  );
  check(
    "accepting needs login (401)",
    (
      await api("POST", "/api/auth/consent", null, {
        privacyNoticeVersion: currentVersion(),
      })
    ).status === 401,
  );
  check(
    "a wrong version is refused (400)",
    (await accept(legacy, "v0-old")).status === 400,
  );
  check(
    "a missing version is refused (400)",
    (await api("POST", "/api/auth/consent", legacy.token, {})).status === 400,
  );
  const accepted = await accept(legacy, currentVersion());
  check(
    "accepting the current version works (200)",
    accepted.status === 200 && accepted.data.consentCurrent === true,
    accepted.data,
  );
  m = (await me(legacy)).data.user;
  check(
    "the account now shows consentCurrent true",
    m?.consentCurrent === true && m?.consent?.version === currentVersion(),
    m,
  );

  await User.updateOne(
    { _id: legacy.id },
    { $set: { "consent.version": "v0-old" } },
  );
  check(
    "an older accepted version counts as not current",
    (await me(legacy)).data.user?.consentCurrent === false,
  );
  check(
    "re-accepting brings it up to date",
    (await accept(legacy, currentVersion())).status === 200 &&
      (await me(legacy)).data.user?.consentCurrent === true,
  );
  const noVerify = await makeUser("noverify", { verified: false });
  check(
    "an unverified account can also record consent (200)",
    (await accept(noVerify, currentVersion())).status === 200,
  );

  section("Setting up a busy account for export and deletion");
  const admin = await makeUser("admin", { admin: true });
  const P = await makeUser("pres");
  const M = await makeUser("mem");
  const L = await makeUser("leaver");
  const S = await makeUser("solo");
  const U = await makeUser("unver", { verified: false });

  const orgName = (s) => `Smoke ${s} ${RUN}`;
  const createOrg = async (actor, name) =>
    (
      await api("POST", "/api/organizations", actor.token, {
        name,
        description: "Account test",
        category: "Academics",
      })
    ).data.organization?.id;
  const approveOrg = (id) =>
    api("PATCH", `/api/admin/organizations/${id}/approve`, admin.token);
  const mkCircle = async (actor, name) =>
    (await api("POST", "/api/circles", actor.token, { name, description: "x" }))
      .data.circle?.id;
  const approveCircle = (id) =>
    api("PATCH", `/api/admin/circles/${id}/approve`, admin.token);

  const org1 = await createOrg(P, orgName("Alpha Club"));
  await approveOrg(org1);
  const b1 = `/api/organizations/${org1}`;
  for (const s of [M, L]) {
    const sent = await api("POST", `${b1}/join-requests`, s.token, {});
    await api(
      "PATCH",
      `${b1}/join-requests/${sent.data.request?.id}/approve`,
      P.token,
    );
  }
  await api("PUT", `${b1}/officers/${L.id}`, P.token, { title: "Auditor" });

  const org2 = await createOrg(S, orgName("Solo Club"));
  await approveOrg(org2);
  await api("POST", `/api/organizations/${org2}/join-requests`, L.token, {
    message: "hi",
  });
  const orgPending = await createOrg(L, orgName("Pending Club"));

  const ev = await api("POST", `${b1}/events`, P.token, {
    title: "Smoke Account Event",
    location: "Room 1",
    startsAt: hours(1),
    endsAt: hours(2),
  });
  const evId = ev.data.event?.id;
  await api("POST", `${b1}/events/${evId}/rsvp`, L.token, {});
  await api("POST", `${b1}/events/${evId}/rsvp`, M.token, {});
  await Event.updateOne(
    { _id: evId },
    { startsAt: minutes(-5), endsAt: minutes(60) },
  );
  await api("POST", `${b1}/events/${evId}/attendance`, P.token, {
    userId: L.id,
  });
  await api("POST", `${b1}/events/${evId}/attendance`, P.token, {
    userId: M.id,
  });
  const evL = await api("POST", `${b1}/events`, L.token, {
    title: "Smoke Leaver Event",
    location: "Room 2",
    startsAt: hours(3),
    endsAt: hours(4),
  });
  const evLId = evL.data.event?.id;
  await api("POST", `${b1}/announcements`, L.token, {
    title: "From the leaver",
    body: "Hello everyone",
  });

  const c1 = await mkCircle(L, `Smoke Circle One ${RUN}`);
  await approveCircle(c1);
  await api("POST", `/api/circles/${c1}/join`, M.token, {});
  const c2 = await mkCircle(L, `Smoke Circle Two ${RUN}`);
  await approveCircle(c2);
  const c3 = await mkCircle(L, `Smoke Circle Three ${RUN}`);
  const c4 = await mkCircle(M, `Smoke Circle Four ${RUN}`);
  await approveCircle(c4);
  await api("POST", `/api/circles/${c4}/join`, L.token, {});
  check(
    "setup: organizations, events, and circles exist",
    !!org1 &&
      !!org2 &&
      !!orgPending &&
      !!evId &&
      !!evLId &&
      !!c1 &&
      !!c2 &&
      !!c3 &&
      !!c4,
  );

  section("Exporting your data");
  const exp = await api("GET", "/api/auth/me/export", L.token);
  const d = exp.data;
  const json = JSON.stringify(d);
  check("export works (200)", exp.status === 200 && !!d.exportedAt, exp.data);
  check(
    "export needs login (401)",
    (await api("GET", "/api/auth/me/export", null)).status === 401,
  );
  check(
    "profile is included with the consent record",
    d.profile?.email === L.email &&
      d.profile?.consent?.version === currentVersion(),
    d.profile,
  );
  check(
    "no passwords, hashes, or codes are exposed",
    !/password|hash|emailCode|resetCode|"_id"/i.test(json),
  );
  check(
    "nobody else's email appears",
    !json.includes(M.email) &&
      !json.includes(P.email) &&
      !json.includes(S.email),
  );
  const circleNames = d.circles?.map((c) => `${c.role}:${c.name}`).sort();
  check(
    "four circles: three owned, one joined",
    JSON.stringify(circleNames) ===
      JSON.stringify([
        `member:Smoke Circle Four ${RUN}`,
        `owner:Smoke Circle One ${RUN}`,
        `owner:Smoke Circle Three ${RUN}`,
        `owner:Smoke Circle Two ${RUN}`,
      ]),
    circleNames,
  );
  const alpha = d.organizations?.find((o) => o.name === orgName("Alpha Club"));
  const pendingOrg = d.organizations?.find(
    (o) => o.name === orgName("Pending Club"),
  );
  check(
    "two organizations: officer in one, creator of an unapproved one",
    d.organizations?.length === 2 &&
      alpha?.role === "officer" &&
      pendingOrg?.createdByYou === true &&
      pendingOrg?.role === null,
    d.organizations,
  );
  const soloReq = d.membershipRequests?.find(
    (r) => r.organization === orgName("Solo Club"),
  );
  const alphaReq = d.membershipRequests?.find(
    (r) => r.organization === orgName("Alpha Club"),
  );
  check(
    "both join requests are included: one pending, one approved",
    d.membershipRequests?.length === 2 &&
      soloReq?.status === "pending" &&
      soloReq?.message === "hi" &&
      alphaReq?.status === "approved",
    d.membershipRequests,
  );
  check(
    "the RSVP and check-in are included",
    d.rsvps?.length === 1 &&
      d.rsvps?.[0]?.event === "Smoke Account Event" &&
      d.attendance?.length === 1 &&
      d.attendance?.[0]?.event === "Smoke Account Event",
    [d.rsvps, d.attendance],
  );
  check(
    "authored announcement and event are included",
    d.announcementsPosted?.length === 1 &&
      d.announcementsPosted?.[0]?.title === "From the leaver" &&
      d.eventsCreated?.length === 1 &&
      d.eventsCreated?.[0]?.title === "Smoke Leaver Event",
    [d.announcementsPosted, d.eventsCreated],
  );
  check(
    "an unverified account can export too (200)",
    (await api("GET", "/api/auth/me/export", U.token)).status === 200,
  );

  section("Deleting: refusals");
  const del = (actor, password) =>
    api(
      "DELETE",
      "/api/auth/me",
      actor.token,
      password === undefined ? {} : { password },
    );
  check(
    "deleting needs login (401)",
    (await api("DELETE", "/api/auth/me", null, { password: PASSWORD }))
      .status === 401,
  );
  check("a missing password is refused (400)", (await del(L)).status === 400);
  check(
    "a password that is not text is refused (400)",
    (await api("DELETE", "/api/auth/me", L.token, { password: { $gt: "" } }))
      .status === 400,
  );
  check(
    "a wrong password is refused (400)",
    (await del(L, "WrongPass999")).status === 400,
  );
  check(
    "the account still exists after refusals",
    (await me(L)).status === 200,
  );
  const adminTry = await del(admin, PASSWORD);
  check(
    "an admin cannot delete themselves here (409)",
    adminTry.status === 409 && (await me(admin)).status === 200,
    adminTry.data,
  );
  const presTry = await del(P, PASSWORD);
  check(
    "a president of an organization with members must hand over first (409)",
    presTry.status === 409 &&
      presTry.data.organizations?.some((o) => o.name === orgName("Alpha Club")),
    presTry.data,
  );
  check(
    "the president's account and organization are untouched",
    (await me(P)).status === 200 &&
      (await Organization.findById(org1)) !== null,
  );

  section("Deleting a busy account");
  const delL = await del(L, PASSWORD);
  check("deletion succeeds (200)", delL.status === 200, delL.data);
  check(
    "summary: 1 organization and 2 circles deleted, 1 circle handed over",
    JSON.stringify(delL.data.summary) ===
      JSON.stringify({
        organizationsDeleted: 1,
        circlesDeleted: 2,
        circlesHandedOver: 1,
      }),
    delL.data.summary,
  );
  check("the user record is gone", (await User.findById(L.id)) === null);
  check(
    "the old login token stops working (401)",
    (await me(L)).status === 401,
  );
  check(
    "logging in with the old credentials fails (401)",
    (
      await api("POST", "/api/auth/login", null, {
        email: L.email,
        password: PASSWORD,
      })
    ).status === 401,
  );

  const circle1 = await Circle.findById(c1).lean();
  check(
    "a circle with other members passes to the next member",
    String(circle1?.owner) === M.id &&
      circle1.members.map(String).includes(M.id) &&
      !circle1.members.map(String).includes(L.id),
    circle1,
  );
  check(
    "circles where the user was alone are deleted",
    (await Circle.findById(c2)) === null &&
      (await Circle.findById(c3)) === null,
  );
  const circle4 = await Circle.findById(c4).lean();
  check(
    "the user is removed from circles they had only joined",
    !circle4.members.map(String).includes(L.id) &&
      circle4.members.map(String).includes(M.id),
    circle4,
  );
  check(
    "an unapproved organization they created is deleted",
    (await Organization.findById(orgPending)) === null,
  );
  const roster = await api("GET", `${b1}/members`, P.token);
  check(
    "they are gone from the roster (2 members left)",
    roster.status === 200 &&
      roster.data.total === 2 &&
      !roster.data.members.some((x) => x.id === L.id),
    roster.data,
  );
  check(
    "their pending join request is deleted",
    (await MembershipRequest.countDocuments({ organization: org2 })) === 0,
  );
  const event1 = await Event.findById(evId).lean();
  check(
    "their RSVP is removed but others' stay",
    !event1.going.map(String).includes(L.id) &&
      event1.going.map(String).includes(M.id),
    event1.going,
  );
  check(
    "their check-in is deleted but others' stay",
    (await Attendance.countDocuments({ event: evId, user: L.id })) === 0 &&
      (await Attendance.countDocuments({ event: evId, user: M.id })) === 1,
  );
  const anns = await api("GET", `${b1}/announcements`, P.token);
  check(
    "their announcement stays for the organization, with no author",
    anns.data.total === 1 && anns.data.announcements?.[0]?.author === null,
    anns.data,
  );
  const evAfter = await api("GET", `${b1}/events/${evLId}`, P.token);
  check(
    "their event stays for the organization (200)",
    evAfter.status === 200 &&
      evAfter.data.event?.title === "Smoke Leaver Event",
    evAfter.data,
  );
  check(
    "the organization they belonged to is untouched",
    (await Organization.findById(org1)).status === "approved",
  );

  const again = await register({
    name: "Smoke Leaver Again",
    email: L.email,
    password: PASSWORD,
    ...consentFields(),
  });
  check(
    "the same email can register again (201)",
    again.status === 201,
    again.data,
  );
  const fresh = await api("GET", "/api/auth/me/export", again.data.token);
  check(
    "the new account starts with no old data",
    fresh.status === 200 &&
      fresh.data.circles?.length === 0 &&
      fresh.data.organizations?.length === 0 &&
      fresh.data.membershipRequests?.length === 0 &&
      fresh.data.attendance?.length === 0,
    fresh.data,
  );

  section("Handing over the presidency, then deleting");
  const transfer = await api("POST", `${b1}/transfer-presidency`, P.token, {
    userId: M.id,
  });
  check(
    "the president hands over to a member (200)",
    transfer.status === 200,
    transfer.data,
  );
  const delP = await del(P, PASSWORD);
  check(
    "the former president can now delete (200, no organizations deleted)",
    delP.status === 200 && delP.data.summary?.organizationsDeleted === 0,
    delP.data,
  );
  const roster2 = await api("GET", `${b1}/members`, M.token);
  check(
    "the organization lives on with the new president",
    roster2.status === 200 &&
      roster2.data.total === 1 &&
      roster2.data.members?.[0]?.role === "president",
    roster2.data,
  );

  section("A sole president");
  const delS = await del(S, PASSWORD);
  check(
    "a sole president deletes the account (200, organization deleted)",
    delS.status === 200 && delS.data.summary?.organizationsDeleted === 1,
    delS.data,
  );
  check(
    "their organization is gone",
    (await api("GET", `/api/organizations/${org2}`, M.token)).status === 404 &&
      (await Organization.findById(org2)) === null,
  );

  section("An unverified account");
  const delU = await del(U, PASSWORD);
  check(
    "an unverified account can delete itself (200)",
    delU.status === 200 && (await User.findById(U.id)) === null,
    delU.data,
  );
});
