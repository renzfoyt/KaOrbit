const { RUN, api, check, section, makeUser, run } = require("./helpers");
const Event = require("../src/models/Event");

const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
const minutes = (m) => new Date(Date.now() + m * 60 * 1000);
const q = (v) => encodeURIComponent(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

run("Reports", async () => {
  const admin = await makeUser("admin", { admin: true });
  const overview = (qs = "") =>
    api("GET", `/api/admin/reports/overview${qs}`, admin.token);
  const before = (await overview()).data;

  const president = await makeUser("president");
  const officer = await makeUser("officer");
  const m1 = await makeUser("m1");
  const m2 = await makeUser("m2");
  const outsider = await makeUser("outsider");
  const pending1 = await makeUser("pending1");

  const createOrg = async (actor, name) =>
    (
      await api("POST", "/api/organizations", actor.token, {
        name,
        description: "Reports test",
        category: "Academics",
      })
    ).data.organization?.id;
  const approveOrg = (id) =>
    api("PATCH", `/api/admin/organizations/${id}/approve`, admin.token);

  // Organization with 4 members (2 officers), plus one rejected and one pending join request
  const orgName = `Smoke Report Club ${RUN}`;
  const orgId = await createOrg(president, orgName);
  await approveOrg(orgId);
  const base = `/api/organizations/${orgId}`;
  for (const s of [officer, m1, m2]) {
    const sent = await api("POST", `${base}/join-requests`, s.token, {});
    await api(
      "PATCH",
      `${base}/join-requests/${sent.data.request?.id}/approve`,
      president.token,
    );
  }
  await api("PUT", `${base}/officers/${officer.id}`, president.token, {
    title: "Secretary",
  });
  const rejected = await api(
    "POST",
    `${base}/join-requests`,
    outsider.token,
    {},
  );
  await api(
    "PATCH",
    `${base}/join-requests/${rejected.data.request?.id}/reject`,
    president.token,
    { reason: "Full" },
  );
  await api("POST", `${base}/join-requests`, pending1.token, {});

  // Other organizations and circles for the overview
  const quietName = `Smoke Quiet Club ${RUN}`;
  const quietId = await createOrg(outsider, quietName);
  await approveOrg(quietId);
  await createOrg(pending1, `Smoke Waiting Org ${RUN}`);
  const rejOrgId = await createOrg(pending1, `Smoke Rejected Org ${RUN}`);
  await api(
    "PATCH",
    `/api/admin/organizations/${rejOrgId}/reject`,
    admin.token,
    { reason: "Not suitable" },
  );
  await api("POST", "/api/circles", president.token, {
    name: `Smoke Pending Circle ${RUN}`,
  });
  const circ = await api("POST", "/api/circles", m1.token, {
    name: `Smoke Approved Circle ${RUN}`,
  });
  await api(
    "PATCH",
    `/api/admin/circles/${circ.data.circle?.id}/approve`,
    admin.token,
  );

  // Announcements
  await api("POST", `${base}/announcements`, officer.token, {
    title: "One",
    body: "First",
  });
  await api("POST", `${base}/announcements`, officer.token, {
    title: "Two",
    body: "Second",
  });

  // Events. They must start in the future when created, so we move them in the database.
  const makeEvent = async (title) =>
    (
      await api("POST", `${base}/events`, president.token, {
        title,
        location: "Room 1",
        startsAt: hours(1),
        endsAt: hours(2),
      })
    ).data.event?.id;
  const rsvp = (actor, id) =>
    api("POST", `${base}/events/${id}/rsvp`, actor.token, {});
  const manual = (id, userId) =>
    api("POST", `${base}/events/${id}/attendance`, officer.token, { userId });
  const openNow = (id) =>
    Event.updateOne(
      { _id: id },
      { startsAt: minutes(-5), endsAt: minutes(60) },
    );
  const endNow = (id) =>
    Event.updateOne(
      { _id: id },
      { startsAt: minutes(-120), endsAt: minutes(-60) },
    );

  // E1: held, 2 RSVPs (m1, m2), 2 check-ins (m1 with RSVP, outsider as walk-in), so 1 no-show
  const E1 = await makeEvent("Report E1");
  await rsvp(m1, E1);
  await rsvp(m2, E1);
  await openNow(E1);
  await manual(E1, m1.id);
  await manual(E1, outsider.id);
  await endNow(E1);
  // E2: held, 1 RSVP (m1), nobody came
  const E2 = await makeEvent("Report E2");
  await rsvp(m1, E2);
  await endNow(E2);
  // E3: upcoming, 1 RSVP (m2)
  const E3 = await makeEvent("Report Upcoming");
  await rsvp(m2, E3);
  check("setup: three events created", !!E1 && !!E2 && !!E3);

  const report = (actor, qs = "") =>
    api("GET", `${base}/report${qs}`, actor.token);

  section("Organization report: access");
  check(
    "regular member cannot view the report (403)",
    (await report(m1)).status === 403,
  );
  check(
    "outsider cannot view the report (403)",
    (await report(pending1)).status === 403,
  );
  check(
    "Student Affairs uses the overview instead (403 here)",
    (await report(admin)).status === 403,
  );
  check(
    "no token returns 401",
    (await api("GET", `${base}/report`, null)).status === 401,
  );
  check(
    "unknown organization returns 404",
    (
      await api(
        "GET",
        "/api/organizations/000000000000000000000000/report",
        officer.token,
      )
    ).status === 404,
  );
  check(
    "invalid organization id returns 404",
    (await api("GET", "/api/organizations/123/report", officer.token))
      .status === 404,
  );
  const waitingId = (
    await api("GET", "/api/organizations/mine", pending1.token)
  ).data.organizations?.find((o) => o.status === "pending")?.id;
  check(
    "an unapproved organization has no report (404)",
    (await api("GET", `/api/organizations/${waitingId}/report`, pending1.token))
      .status === 404,
  );

  section("Organization report: numbers");
  const asPres = await report(president);
  const asOfficer = await report(officer);
  const r = asPres.data;
  check("president can view it (200)", asPres.status === 200, asPres.data);
  check("officer can view it too (200)", asOfficer.status === 200);
  check(
    "members 4, officers 2",
    r.summary?.members === 4 && r.summary?.officers === 2,
    r.summary,
  );
  check(
    "events: 3 scheduled, 2 held, 1 upcoming",
    r.summary?.eventsScheduled === 3 &&
      r.summary?.eventsHeld === 2 &&
      r.summary?.eventsUpcoming === 1,
    r.summary,
  );
  check(
    "held events: 3 RSVPs, 2 attended, 1 RSVPed attendee, 1 walk-in, 2 no-shows",
    r.summary?.rsvps === 3 &&
      r.summary?.attended === 2 &&
      r.summary?.rsvpedAttended === 1 &&
      r.summary?.walkIns === 1 &&
      r.summary?.noShows === 2,
    r.summary,
  );
  check(
    "show rate is 33.3% and average attendance is 1",
    r.summary?.rsvpShowRate === 33.3 && r.summary?.avgAttendance === 1,
    r.summary,
  );
  check(
    "2 announcements posted",
    r.summary?.announcementsPosted === 2,
    r.summary,
  );
  check(
    "join requests: 3 approved, 1 rejected, 1 pending now",
    same(r.joinRequests, { pendingNow: 1, approved: 3, rejected: 1 }),
    r.joinRequests,
  );
  check(
    "per-event rows are newest first (upcoming event on top)",
    r.events?.length === 3 && r.events?.[0]?.title === "Report Upcoming",
    r.events?.map((e) => e.title),
  );
  const e1 = r.events?.find((e) => e.title === "Report E1");
  check(
    "E1 row: held, 2 RSVPs, 2 attended, 1 walk-in, 1 no-show",
    e1?.status === "held" &&
      e1?.rsvps === 2 &&
      e1?.attended === 2 &&
      e1?.rsvpedAttended === 1 &&
      e1?.walkIns === 1 &&
      e1?.noShows === 1,
    e1,
  );
  const e2 = r.events?.find((e) => e.title === "Report E2");
  check(
    "E2 row: held, 1 RSVP, nobody came, 1 no-show",
    e2?.status === "held" &&
      e2?.rsvps === 1 &&
      e2?.attended === 0 &&
      e2?.noShows === 1,
    e2,
  );
  const e3 = r.events?.find((e) => e.title === "Report Upcoming");
  check(
    "upcoming row: no no-show count yet",
    e3?.status === "upcoming" &&
      e3?.held === false &&
      e3?.noShows === null &&
      e3?.rsvps === 1,
    e3,
  );
  const json = JSON.stringify(asPres.data);
  check(
    "the report contains no emails",
    !/@/.test(json) && !/email/i.test(json),
  );

  section("Organization report: date ranges");
  let rr = await report(president, `?from=${q(minutes(-30).toISOString())}`);
  check(
    "from 30 minutes ago: only the upcoming event",
    rr.status === 200 &&
      rr.data.summary?.eventsScheduled === 1 &&
      rr.data.summary?.eventsHeld === 0 &&
      rr.data.summary?.rsvpShowRate === null &&
      rr.data.summary?.avgAttendance === null,
    rr.data.summary,
  );
  check(
    "the range also filters announcements (2 posted just now)",
    rr.data.summary?.announcementsPosted === 2,
    rr.data.summary,
  );
  rr = await report(president, `?to=${q(minutes(-90).toISOString())}`);
  check(
    "to 90 minutes ago: the two held events",
    rr.data.summary?.eventsScheduled === 2 && rr.data.summary?.eventsHeld === 2,
    rr.data.summary,
  );
  check(
    "no announcements existed back then",
    rr.data.summary?.announcementsPosted === 0,
    rr.data.summary,
  );
  const day = hours(1).slice(0, 10);
  rr = await report(president, `?from=${day}&to=${day}`);
  check(
    "a date-only 'to' includes the whole day",
    rr.status === 200 &&
      rr.data.events?.some((e) => e.title === "Report Upcoming"),
    rr.data.events,
  );
  rr = await report(president, "?from=2000-01-01&to=2000-01-02");
  check(
    "a range with no events returns zeros (200)",
    rr.status === 200 &&
      rr.data.summary?.eventsScheduled === 0 &&
      rr.data.summary?.members === 4,
    rr.data.summary,
  );
  check(
    "an invalid date is refused (400)",
    (await report(president, "?from=banana")).status === 400,
  );
  check(
    "to before from is refused (400)",
    (await report(president, "?from=2026-12-01&to=2026-11-01")).status === 400,
  );

  section("Student Affairs overview: access");
  check(
    "a student cannot view it (403)",
    (await api("GET", "/api/admin/reports/overview", president.token))
      .status === 403,
  );
  check(
    "no token returns 401",
    (await api("GET", "/api/admin/reports/overview", null)).status === 401,
  );
  check(
    "an invalid date is refused (400)",
    (await overview("?to=banana")).status === 400,
  );

  section("Student Affairs overview: numbers (change from the starting point)");
  const ovRes = await overview("?limit=100");
  const a = ovRes.data;
  const d = (x, y) => x - y;
  check("overview loads (200)", ovRes.status === 200, ovRes.data);
  check("+6 students", d(a.students, before.students) === 6, [
    a.students,
    before.students,
  ]);
  check(
    "organizations: +2 approved, +1 pending, +1 rejected",
    d(a.organizations?.approved, before.organizations?.approved) === 2 &&
      d(a.organizations?.pending, before.organizations?.pending) === 1 &&
      d(a.organizations?.rejected, before.organizations?.rejected) === 1,
    a.organizations,
  );
  check(
    "memberships +5 and students in organizations +5",
    d(a.organizations?.memberships, before.organizations?.memberships) === 5 &&
      d(
        a.organizations?.studentsInOrganizations,
        before.organizations?.studentsInOrganizations,
      ) === 5,
    a.organizations,
  );
  check(
    "one more organization with no events held",
    d(a.organizations?.noEventsHeld, before.organizations?.noEventsHeld) === 1,
    a.organizations,
  );
  check(
    "circles: +1 approved, +1 pending, +1 student in circles",
    d(a.circles?.approved, before.circles?.approved) === 1 &&
      d(a.circles?.pending, before.circles?.pending) === 1 &&
      d(a.circles?.studentsInCircles, before.circles?.studentsInCircles) === 1,
    a.circles,
  );
  check(
    "events: +3 scheduled, +2 held, +3 RSVPs, +2 check-ins",
    d(a.events?.scheduled, before.events?.scheduled) === 3 &&
      d(a.events?.held, before.events?.held) === 2 &&
      d(a.events?.rsvps, before.events?.rsvps) === 3 &&
      d(a.events?.checkIns, before.events?.checkIns) === 2,
    a.events,
  );
  check(
    "+2 announcements",
    d(a.announcementsPosted, before.announcementsPosted) === 2,
    [a.announcementsPosted, before.announcementsPosted],
  );
  check(
    "approval queues grew by one each",
    d(a.queues?.organizationsPending, before.queues?.organizationsPending) ===
      1 && d(a.queues?.circlesPending, before.queues?.circlesPending) === 1,
    a.queues,
  );

  section("Student Affairs overview: ranking");
  const rank = a.organizationsRanking || [];
  const row = rank.find((o) => o.name === orgName);
  const quiet = rank.find((o) => o.name === quietName);
  check(
    "report club row: 4 members, 3 events (2 held), 3 RSVPs, 2 check-ins, 2 announcements",
    row?.members === 4 &&
      row?.eventsScheduled === 3 &&
      row?.eventsHeld === 2 &&
      row?.rsvps === 3 &&
      row?.checkIns === 2 &&
      row?.announcements === 2 &&
      row?.noEventsHeld === false,
    row,
  );
  check(
    "quiet club row is flagged as having held no events",
    quiet?.eventsHeld === 0 &&
      quiet?.noEventsHeld === true &&
      quiet?.members === 1,
    quiet,
  );
  check(
    "the active club ranks above the quiet one",
    rank.indexOf(row) !== -1 && rank.indexOf(row) < rank.indexOf(quiet),
    [rank.indexOf(row), rank.indexOf(quiet)],
  );
  check(
    "unapproved organizations are not ranked",
    !rank.some((o) => /Waiting Org|Rejected Org/.test(o.name)),
  );
  check("the ranking contains no emails", !/@/.test(JSON.stringify(rank)));
  const limited = await overview("?limit=1");
  check(
    "limit=1 returns one row",
    limited.data.organizationsRanking?.length === 1,
    limited.data.organizationsRanking,
  );
  const old = await overview("?from=2000-01-01&to=2000-01-02");
  check(
    "a range with no events zeroes the activity numbers",
    old.data.events?.scheduled === 0 && old.data.announcementsPosted === 0,
    old.data.events,
  );
  check(
    "status counts ignore the range",
    old.data.organizations?.approved === a.organizations?.approved,
    old.data.organizations,
  );
});
