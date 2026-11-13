const { RUN, api, check, section, makeUser, run } = require("./helpers");
const Event = require("../src/models/Event");
const Attendance = require("../src/models/Attendance");
const { issueToken, verifyToken } = require("../src/utils/checkinToken");

const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
const minutes = (m) => new Date(Date.now() + m * 60 * 1000);

run("Organizations: QR attendance", async () => {
  section("Token helper (no server needed)");
  const base0 = 1700000010000; // exactly on a 30-second boundary
  const fakeId = "a".repeat(24);
  const { token: t0, refreshInSeconds } = issueToken(fakeId, base0 + 10000);
  const [, win, sig] = t0.split(".");
  check("a fresh token verifies", verifyToken(t0, base0 + 10000).ok === true);
  check(
    "the token carries its event id",
    verifyToken(t0, base0 + 10000).eventId === fakeId,
  );
  check(
    "refreshInSeconds counts down to the next window (20)",
    refreshInSeconds === 20,
    refreshInSeconds,
  );
  check(
    "still valid at the end of its own window",
    verifyToken(t0, base0 + 29999).ok === true,
  );
  check(
    "still valid in the next window",
    verifyToken(t0, base0 + 30000 + 5000).ok === true,
  );
  check(
    "expired two windows later",
    verifyToken(t0, base0 + 60000).ok === false,
  );
  check(
    "a token from the future is refused",
    verifyToken(issueToken(fakeId, base0 + 60000).token, base0).ok === false,
  );
  const flipped = sig.slice(0, -1) + (sig.endsWith("0") ? "1" : "0");
  check(
    "a tampered signature is refused",
    verifyToken(`${fakeId}.${win}.${flipped}`, base0 + 10000).ok === false,
  );
  check(
    "a swapped event id is refused",
    verifyToken(`${"b".repeat(24)}.${win}.${sig}`, base0 + 10000).ok === false,
  );
  check(
    "garbage is refused",
    verifyToken("garbage").ok === false &&
      verifyToken(undefined).ok === false &&
      verifyToken(`${fakeId}.abc.${sig}`).ok === false,
  );

  const president = await makeUser("president");
  const officer = await makeUser("officer");
  const member = await makeUser("member");
  const rsvper = await makeUser("rsvper");
  const walkin = await makeUser("walkin");
  const outsider = await makeUser("outsider");
  const admin = await makeUser("admin", { admin: true });

  const created = await api("POST", "/api/organizations", president.token, {
    name: `Smoke Attendance Club ${RUN}`,
    description: "Attendance test",
    category: "Academics",
  });
  const orgId = created.data.organization?.id;
  await api("PATCH", `/api/admin/organizations/${orgId}/approve`, admin.token);
  const base = `/api/organizations/${orgId}`;

  for (const student of [officer, member]) {
    const sent = await api("POST", `${base}/join-requests`, student.token, {});
    await api(
      "PATCH",
      `${base}/join-requests/${sent.data.request?.id}/approve`,
      president.token,
    );
  }
  const promoted = await api(
    "PUT",
    `${base}/officers/${officer.id}`,
    president.token,
    { title: "Secretary" },
  );
  check(
    "setup: officer and member are in the organization",
    promoted.status === 200,
  );

  const makeEvent = async (extra = {}) => {
    const r = await api("POST", `${base}/events`, officer.token, {
      title: "Smoke Event",
      location: "Room 101",
      startsAt: hours(1),
      endsAt: hours(2),
      ...extra,
    });
    return r.data.event?.id;
  };
  // Events must start in the future when created, so move them in the database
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

  const evt = (id) => `${base}/events/${id}`;
  const getCode = (actor, id) =>
    api("GET", `${evt(id)}/check-in-code`, actor.token);
  const checkIn = (actor, token) =>
    api("POST", "/api/organizations/events/check-in", actor.token, { token });
  const settings = (actor, id, payload) =>
    api("PUT", `${evt(id)}/attendance-settings`, actor.token, payload);
  const attendance = (actor, id) =>
    api("GET", `${evt(id)}/attendance`, actor.token);
  const manual = (actor, id, userId) =>
    api("POST", `${evt(id)}/attendance`, actor.token, { userId });
  const rsvp = (actor, id) => api("POST", `${evt(id)}/rsvp`, actor.token, {});
  const codeFor = async (id) => (await getCode(officer, id)).data.token;

  section("Before check-in opens");
  const E1 = await makeEvent({ title: "Main Event" });
  check("setup: event created", !!E1);
  const early = await getCode(officer, E1);
  check(
    "officer cannot get a code before the window opens (400)",
    early.status === 400 && /15 minutes/.test(early.data.message || ""),
    early.data,
  );
  const earlyScan = await checkIn(rsvper, issueToken(E1).token);
  check(
    "a scan before the window opens is refused (400)",
    earlyScan.status === 400,
    earlyScan.data,
  );
  check(
    "manual check-in before the window opens is refused (400)",
    (await manual(officer, E1, rsvper.id)).status === 400,
  );
  check(
    "RSVPs are taken while the event is in the future",
    (await rsvp(rsvper, E1)).status === 200 &&
      (await rsvp(member, E1)).status === 200,
  );

  await openNow(E1);

  section("Getting the code");
  check(
    "regular member cannot get the code (403)",
    (await getCode(member, E1)).status === 403,
  );
  check(
    "outsider cannot get the code (403)",
    (await getCode(outsider, E1)).status === 403,
  );
  check(
    "no token returns 401",
    (await api("GET", `${evt(E1)}/check-in-code`, null)).status === 401,
  );
  const codeRes = await getCode(officer, E1);
  check(
    "officer gets a code with a refresh time",
    codeRes.status === 200 &&
      !!codeRes.data.token &&
      codeRes.data.refreshInSeconds >= 1 &&
      codeRes.data.refreshInSeconds <= 30 &&
      codeRes.data.allowWalkIns === false,
    codeRes.data,
  );
  check(
    "unknown event returns 404",
    (await getCode(officer, "000000000000000000000000")).status === 404,
  );
  check(
    "invalid event id returns 404",
    (await getCode(officer, "123")).status === 404,
  );

  section("Scanning");
  check(
    "scan needs login (401)",
    (
      await api("POST", "/api/organizations/events/check-in", null, {
        token: codeRes.data.token,
      })
    ).status === 401,
  );
  check(
    "missing token is refused (400)",
    (await checkIn(rsvper, undefined)).status === 400,
  );
  check(
    "garbage token is refused (400)",
    (await checkIn(rsvper, "garbage")).status === 400,
  );
  const scan = await checkIn(rsvper, codeRes.data.token);
  check(
    "student with an RSVP checks in (201)",
    scan.status === 201 &&
      scan.data.checkIn?.rsvped === true &&
      scan.data.checkIn?.event?.title === "Main Event",
    scan.data,
  );
  check(
    "scanning again is refused (409)",
    (await checkIn(rsvper, codeRes.data.token)).status === 409,
  );
  const noRsvp = await checkIn(walkin, codeRes.data.token);
  check(
    "student without an RSVP is refused (403)",
    noRsvp.status === 403 && /RSVP/.test(noRsvp.data.message || ""),
    noRsvp.data,
  );

  section("Walk-ins");
  check(
    "regular member cannot change settings (403)",
    (await settings(member, E1, { allowWalkIns: true })).status === 403,
  );
  check(
    "allowWalkIns must be true or false (400)",
    (await settings(officer, E1, { allowWalkIns: "yes" })).status === 400,
  );
  const allow = await settings(officer, E1, { allowWalkIns: true });
  check(
    "officer allows walk-ins (200)",
    allow.status === 200 && allow.data.allowWalkIns === true,
    allow.data,
  );
  check(
    "the code response now reports walk-ins on",
    (await getCode(officer, E1)).data.allowWalkIns === true,
  );
  const walkScan = await checkIn(walkin, await codeFor(E1));
  check(
    "walk-in checks in (201, rsvped false)",
    walkScan.status === 201 && walkScan.data.checkIn?.rsvped === false,
    walkScan.data,
  );

  section("Attendance list and summary");
  check(
    "regular member cannot see attendance (403)",
    (await attendance(member, E1)).status === 403,
  );
  let list = await attendance(officer, E1);
  check(
    "summary: 2 RSVPs, 2 attended, 1 RSVPed attendee, 1 walk-in, 1 no-show",
    list.status === 200 &&
      JSON.stringify(list.data.summary) ===
        JSON.stringify({
          rsvps: 2,
          attended: 2,
          rsvpedAttended: 1,
          walkIns: 1,
          noShows: 1,
        }),
    list.data.summary,
  );
  check(
    "list shows names in check-in order",
    list.data.attendance?.[0]?.user?.name === "Smoke rsvper" &&
      list.data.attendance?.[1]?.user?.name === "Smoke walkin",
    list.data.attendance,
  );

  section("Manual check-in and removal");
  check(
    "regular member cannot check others in (403)",
    (await manual(member, E1, member.id)).status === 403,
  );
  check(
    "unknown student returns 404",
    (await manual(officer, E1, "000000000000000000000000")).status === 404,
  );
  check(
    "invalid student id returns 404",
    (await manual(officer, E1, "123")).status === 404,
  );
  check(
    "officer checks in the no-show manually (201)",
    (await manual(officer, E1, member.id)).status === 201,
  );
  check(
    "manual check-in twice is refused (409)",
    (await manual(officer, E1, member.id)).status === 409,
  );
  list = await attendance(officer, E1);
  check(
    "summary updates: 3 attended, 2 RSVPed attendees, 0 no-shows",
    JSON.stringify(list.data.summary) ===
      JSON.stringify({
        rsvps: 2,
        attended: 3,
        rsvpedAttended: 2,
        walkIns: 1,
        noShows: 0,
      }),
    list.data.summary,
  );
  check(
    "the manual record is marked manual",
    list.data.attendance?.find((a) => a.user.id === member.id)?.method ===
      "manual",
    list.data.attendance,
  );
  check(
    "regular member cannot remove a check-in (403)",
    (await api("DELETE", `${evt(E1)}/attendance/${member.id}`, member.token))
      .status === 403,
  );
  check(
    "officer removes a check-in (200)",
    (await api("DELETE", `${evt(E1)}/attendance/${member.id}`, officer.token))
      .status === 200,
  );
  check(
    "removing it again returns 404",
    (await api("DELETE", `${evt(E1)}/attendance/${member.id}`, officer.token))
      .status === 404,
  );
  list = await attendance(officer, E1);
  check(
    "the no-show count goes back to 1",
    list.data.summary?.noShows === 1 && list.data.summary?.attended === 2,
    list.data.summary,
  );

  section("Members-only events");
  const EM = await makeEvent({ title: "Members Night", membersOnly: true });
  await openNow(EM);
  await settings(officer, EM, { allowWalkIns: true });
  check(
    "outsider is refused at a members-only event (403)",
    (await checkIn(outsider, await codeFor(EM))).status === 403,
  );
  check(
    "member checks in (201)",
    (await checkIn(member, await codeFor(EM))).status === 201,
  );

  section("Simultaneous scans");
  const ER = await makeEvent({ title: "Race Event" });
  await openNow(ER);
  await settings(officer, ER, { allowWalkIns: true });
  const raceToken = await codeFor(ER);
  const race = await Promise.all([
    checkIn(outsider, raceToken),
    checkIn(outsider, raceToken),
    checkIn(outsider, raceToken),
  ]);
  const statuses = race.map((x) => x.status).sort();
  check(
    "three simultaneous scans by one student: one 201, two 409",
    JSON.stringify(statuses) === JSON.stringify([201, 409, 409]),
    statuses,
  );
  check(
    "only one record exists",
    (await Attendance.countDocuments({ event: ER, user: outsider.id })) === 1,
  );

  section("Ended events");
  const EE = await makeEvent({ title: "Old Event" });
  await endNow(EE);
  const ended = await getCode(officer, EE);
  check(
    "no code for an ended event (400)",
    ended.status === 400 && /ended/.test(ended.data.message || ""),
    ended.data,
  );
  check(
    "a scan for an ended event is refused (400)",
    (await checkIn(rsvper, issueToken(EE).token)).status === 400,
  );
  check(
    "settings are locked after the event (400)",
    (await settings(officer, EE, { allowWalkIns: true })).status === 400,
  );
  check(
    "attendance can still be viewed afterwards (200)",
    (await attendance(officer, EE)).status === 200,
  );

  section("Deleting an event");
  const oldToken = await codeFor(E1);
  check(
    "president deletes the event (200)",
    (await api("DELETE", evt(E1), president.token)).status === 200,
  );
  check(
    "its check-in records are deleted too",
    (await Attendance.countDocuments({ event: E1 })) === 0,
  );
  check(
    "a code for a deleted event is refused (400)",
    (await checkIn(member, oldToken)).status === 400,
  );
});
