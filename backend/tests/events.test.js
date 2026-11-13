const { RUN, api, check, section, makeUser, run } = require("./helpers");
const Event = require("../src/models/Event");

const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();

run("Organizations: events and RSVP", async () => {
  const president = await makeUser("president");
  const officer = await makeUser("officer");
  const member = await makeUser("member");
  const outsider = await makeUser("outsider");
  const admin = await makeUser("admin", { admin: true });

  const orgName = `Smoke Events Club ${RUN}`;
  const created = await api("POST", "/api/organizations", president.token, {
    name: orgName,
    description: "Events test",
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

  const valid = (extra = {}) => ({
    title: "Smoke Event",
    location: "Room 101",
    startsAt: hours(1),
    endsAt: hours(2),
    ...extra,
  });
  const evt = (id) => `${base}/events/${id}`;
  const create = (actor, payload) =>
    api("POST", `${base}/events`, actor.token, payload);
  const get = (actor, id) => api("GET", evt(id), actor.token);
  const list = (actor, q = "") => api("GET", `${base}/events${q}`, actor.token);
  const edit = (actor, id, payload) =>
    api("PUT", evt(id), actor.token, payload);
  const del = (actor, id) => api("DELETE", evt(id), actor.token);
  const rsvp = (actor, id) => api("POST", `${evt(id)}/rsvp`, actor.token, {});
  const unrsvp = (actor, id) => api("DELETE", `${evt(id)}/rsvp`, actor.token);

  section("Creating: permissions and validation");
  check(
    "regular member cannot create (403)",
    (await create(member, valid())).status === 403,
  );
  check(
    "outsider cannot create (403)",
    (await create(outsider, valid())).status === 403,
  );
  check(
    "no token returns 401",
    (await api("POST", `${base}/events`, null, valid())).status === 401,
  );
  check(
    "missing title is refused (400)",
    (await create(president, valid({ title: "" }))).status === 400,
  );
  check(
    "missing location is refused (400)",
    (await create(president, valid({ location: "" }))).status === 400,
  );
  check(
    "invalid start date is refused (400)",
    (await create(president, valid({ startsAt: "not a date" }))).status === 400,
  );
  check(
    "start time in the past is refused (400)",
    (await create(president, valid({ startsAt: hours(-1), endsAt: hours(1) })))
      .status === 400,
  );
  check(
    "end before start is refused (400)",
    (await create(president, valid({ startsAt: hours(2), endsAt: hours(1) })))
      .status === 400,
  );
  check(
    "event longer than 24 hours is refused (400)",
    (await create(president, valid({ startsAt: hours(1), endsAt: hours(26) })))
      .status === 400,
  );
  check(
    "capacity 0 is refused (400)",
    (await create(president, valid({ capacity: 0 }))).status === 400,
  );
  check(
    "capacity 1.5 is refused (400)",
    (await create(president, valid({ capacity: 1.5 }))).status === 400,
  );
  check(
    'capacity "5" (text) is refused (400)',
    (await create(president, valid({ capacity: "5" }))).status === 400,
  );
  check(
    "membersOnly must be true or false (400)",
    (await create(president, valid({ membersOnly: "yes" }))).status === 400,
  );

  section("Creating events");
  const evA = await create(
    president,
    valid({ title: "Open Meetup", startsAt: hours(1), endsAt: hours(2) }),
  );
  const A = evA.data.event;
  check(
    "president creates an open event (201)",
    evA.status === 201 &&
      A?.status === "upcoming" &&
      A?.capacity === null &&
      A?.spotsLeft === null &&
      A?.goingCount === 0,
    evA.data,
  );
  const evB = await create(
    officer,
    valid({
      title: "Workshop",
      startsAt: hours(2),
      endsAt: hours(3),
      capacity: 2,
    }),
  );
  const B = evB.data.event;
  check(
    "officer creates an event with capacity 2 (201)",
    evB.status === 201 && B?.capacity === 2 && B?.spotsLeft === 2,
    evB.data,
  );
  const evC = await create(
    president,
    valid({
      title: "Members Night",
      startsAt: hours(3),
      endsAt: hours(4),
      membersOnly: true,
    }),
  );
  const C = evC.data.event;
  check(
    "president creates a members-only event (201)",
    evC.status === 201 && C?.membersOnly === true,
    evC.data,
  );

  section("Listing and detail");
  let r = await list(outsider);
  check(
    "anyone can list upcoming events (3, oldest start first)",
    r.status === 200 &&
      r.data.total === 3 &&
      r.data.events?.[0]?.id === A?.id &&
      r.data.events?.[2]?.id === C?.id,
    r.data,
  );
  r = await list(outsider, "?when=past");
  check("past list is empty", r.status === 200 && r.data.total === 0, r.data);
  r = await list(outsider, "?when=all");
  check("all list shows 3", r.data.total === 3, r.data);
  check(
    "anyone can open an event (200)",
    (await get(outsider, A?.id)).status === 200,
  );
  check(
    "unknown event id returns 404",
    (await get(outsider, "000000000000000000000000")).status === 404,
  );
  check(
    "invalid event id returns 404",
    (await get(outsider, "123")).status === 404,
  );

  section("RSVP");
  const out1 = await rsvp(outsider, A?.id);
  check(
    "outsider RSVPs to an open event (200)",
    out1.status === 200 &&
      out1.data.event?.goingCount === 1 &&
      out1.data.event?.isGoing === true,
    out1.data,
  );
  check(
    "RSVPing twice is refused (400)",
    (await rsvp(outsider, A?.id)).status === 400,
  );
  check(
    "outsider cannot RSVP to a members-only event (403)",
    (await rsvp(outsider, C?.id)).status === 403,
  );
  check(
    "member RSVPs to a members-only event (200)",
    (await rsvp(member, C?.id)).status === 200,
  );
  check(
    "RSVP needs login (401)",
    (await api("POST", `${evt(A?.id)}/rsvp`, null, {})).status === 401,
  );

  section("Capacity");
  const b1 = await rsvp(member, B?.id);
  check(
    "first spot taken (spotsLeft 1)",
    b1.status === 200 && b1.data.event?.spotsLeft === 1,
    b1.data,
  );
  const b2 = await rsvp(officer, B?.id);
  check(
    "second spot taken (spotsLeft 0)",
    b2.status === 200 && b2.data.event?.spotsLeft === 0,
    b2.data,
  );
  const b3 = await rsvp(president, B?.id);
  check(
    "a full event refuses RSVP (400)",
    b3.status === 400 && /full/i.test(b3.data.message || ""),
    b3.data,
  );

  const evD = await create(
    president,
    valid({
      title: "One Seat",
      startsAt: hours(4),
      endsAt: hours(5),
      capacity: 1,
    }),
  );
  const D = evD.data.event;
  const race = await Promise.all([
    rsvp(member, D?.id),
    rsvp(outsider, D?.id),
    rsvp(president, D?.id),
  ]);
  const wins = race.filter((x) => x.status === 200).length;
  const losses = race.filter((x) => x.status === 400).length;
  check(
    "three simultaneous RSVPs for one seat: exactly one wins",
    wins === 1 && losses === 2,
    race.map((x) => x.status),
  );
  const afterRace = await get(president, D?.id);
  check(
    "the event ends with exactly 1 going",
    afterRace.data.event?.goingCount === 1,
    afterRace.data.event,
  );
  await Promise.all([
    unrsvp(member, D?.id),
    unrsvp(outsider, D?.id),
    unrsvp(president, D?.id),
  ]);

  section("Cancelling an RSVP");
  const c1 = await unrsvp(outsider, A?.id);
  check(
    "outsider cancels (goingCount 0)",
    c1.status === 200 &&
      c1.data.event?.goingCount === 0 &&
      c1.data.event?.isGoing === false,
    c1.data,
  );
  check(
    "cancelling again is refused (400)",
    (await unrsvp(outsider, A?.id)).status === 400,
  );
  const c2 = await unrsvp(officer, B?.id);
  check(
    "a spot opens up after a cancel (spotsLeft 1)",
    c2.status === 200 && c2.data.event?.spotsLeft === 1,
    c2.data,
  );
  check(
    "someone else can now take it (200)",
    (await rsvp(president, B?.id)).status === 200,
  );

  section("Editing");
  check(
    "officer cannot edit the president's event (403)",
    (await edit(officer, A?.id, { title: "Hijacked" })).status === 403,
  );
  check(
    "regular member cannot edit (403)",
    (await edit(member, B?.id, { title: "Hijacked" })).status === 403,
  );
  const byPres = await edit(president, B?.id, { title: "Workshop (renamed)" });
  check(
    "president can edit an officer's event",
    byPres.status === 200 && byPres.data.event?.title === "Workshop (renamed)",
    byPres.data,
  );
  const byAuthor = await edit(officer, B?.id, { location: "Room 202" });
  check(
    "organizer can edit their own event",
    byAuthor.status === 200 && byAuthor.data.event?.location === "Room 202",
    byAuthor.data,
  );
  check(
    "capacity below the number going is refused (400)",
    (await edit(officer, B?.id, { capacity: 1 })).status === 400,
  );
  check(
    "capacity equal to the number going is allowed (200)",
    (await edit(officer, B?.id, { capacity: 2 })).status === 200,
  );
  check(
    "empty title is refused (400)",
    (await edit(president, A?.id, { title: "" })).status === 400,
  );
  check(
    "start time in the past is refused (400)",
    (await edit(president, A?.id, { startsAt: hours(-1) })).status === 400,
  );
  check(
    "end before start is refused (400)",
    (await edit(president, A?.id, { endsAt: hours(0.5) })).status === 400,
  );
  check(
    "membersOnly must be true or false (400)",
    (await edit(president, A?.id, { membersOnly: "yes" })).status === 400,
  );
  check(
    "unknown event id returns 404",
    (await edit(president, "000000000000000000000000", { title: "x" }))
      .status === 404,
  );

  section("Attendee list");
  check(
    "regular member cannot see attendees (403)",
    (await api("GET", `${evt(B?.id)}/attendees`, member.token)).status === 403,
  );
  const att = await api("GET", `${evt(B?.id)}/attendees`, officer.token);
  const names = att.data.attendees?.map((a) => a.name) || [];
  check(
    "officer sees who is going",
    att.status === 200 &&
      att.data.total === 2 &&
      names.includes("Smoke member") &&
      names.includes("Smoke president"),
    att.data,
  );

  section("Started and ended events");
  const evE = await create(
    president,
    valid({ title: "Past Event", startsAt: hours(5), endsAt: hours(6) }),
  );
  const evF = await create(
    president,
    valid({ title: "Live Event", startsAt: hours(1), endsAt: hours(3) }),
  );
  const E = evE.data.event;
  const F = evF.data.event;
  await Event.updateOne(
    { _id: E?.id },
    {
      startsAt: new Date(Date.now() - 2 * 3600 * 1000),
      endsAt: new Date(Date.now() - 3600 * 1000),
    },
  );
  await Event.updateOne(
    { _id: F?.id },
    { startsAt: new Date(Date.now() - 10 * 60 * 1000) },
  );
  check(
    "ended event shows status ended",
    (await get(member, E?.id)).data.event?.status === "ended",
  );
  check(
    "running event shows status ongoing",
    (await get(member, F?.id)).data.event?.status === "ongoing",
  );
  check(
    "RSVP is closed for an ended event (400)",
    (await rsvp(member, E?.id)).status === 400,
  );
  check(
    "RSVP is closed once an event has started (400)",
    (await rsvp(member, F?.id)).status === 400,
  );
  check(
    "cancelling is closed once an event has started (400)",
    (await unrsvp(member, F?.id)).status === 400,
  );
  check(
    "past events cannot be edited (400)",
    (await edit(president, E?.id, { title: "Too late" })).status === 400,
  );
  r = await list(member, "?when=past");
  check(
    "past list shows only the ended event",
    r.data.total === 1 && r.data.events?.[0]?.id === E?.id,
    r.data,
  );
  r = await list(member, "?when=upcoming");
  check(
    "upcoming list still includes the running event (5 total)",
    r.data.total === 5 && r.data.events?.some((e) => e.id === F?.id),
    r.data,
  );

  section("Upcoming feed across organizations");
  let feed = await api(
    "GET",
    "/api/organizations/events/upcoming?scope=going",
    member.token,
  );
  check(
    "scope=going shows only events the member is going to (workshop and members night)",
    feed.status === 200 &&
      feed.data.events?.length === 2 &&
      feed.data.events?.[0]?.id === B?.id &&
      feed.data.events?.[1]?.id === C?.id,
    feed.data,
  );
  check(
    "feed items include the organization name",
    feed.data.events?.[0]?.organization?.name === orgName,
    feed.data.events?.[0],
  );
  feed = await api(
    "GET",
    "/api/organizations/events/upcoming?scope=going",
    outsider.token,
  );
  check(
    "outsider is going to nothing",
    feed.status === 200 && feed.data.events?.length === 0,
    feed.data,
  );
  feed = await api("GET", "/api/organizations/events/upcoming", outsider.token);
  check(
    "the all-events feed includes the open meetup",
    feed.status === 200 && feed.data.events?.some((e) => e.id === A?.id),
    feed.data,
  );
  check(
    "feed needs login (401)",
    (await api("GET", "/api/organizations/events/upcoming", null)).status ===
      401,
  );

  section("Deleting");
  check(
    "officer cannot delete the president's event (403)",
    (await del(officer, A?.id)).status === 403,
  );
  check(
    "regular member cannot delete (403)",
    (await del(member, B?.id)).status === 403,
  );
  check(
    "organizer deletes their own event (200)",
    (await del(officer, B?.id)).status === 200,
  );
  check(
    "deleting it again returns 404",
    (await del(officer, B?.id)).status === 404,
  );
  check(
    "president deletes any event (200)",
    (await del(president, C?.id)).status === 200,
  );
  feed = await api(
    "GET",
    "/api/organizations/events/upcoming?scope=going",
    member.token,
  );
  check(
    "deleted events disappear from the feed",
    feed.data.events?.length === 0,
    feed.data,
  );
  r = await list(president, "?when=all");
  check("four events remain (A, D, E, F)", r.data.total === 4, r.data);
});
