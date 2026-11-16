const { RUN, api, check, section, makeUser, run } = require("./helpers");

const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();

run("Notifications: new events", async () => {
  const admin = await makeUser("admin", { admin: true });
  const president = await makeUser("president");
  const officer = await makeUser("officer");
  const m1 = await makeUser("member1");
  const m2 = await makeUser("member2");
  const outsider = await makeUser("outsider");

  const inbox = async (u) =>
    (await api("GET", "/api/notifications", u.token)).data.notifications;
  const posts = async (u) =>
    (await inbox(u)).filter((n) => n.type === "event_posted");
  const count = async (u) => (await posts(u)).length;

  const orgName = `Smoke Event Notif Club ${RUN}`;
  const orgId = (
    await api("POST", "/api/organizations", president.token, {
      name: orgName,
      description: "Event notification test",
      category: "Academics",
    })
  ).data.organization?.id;
  await api("PATCH", `/api/admin/organizations/${orgId}/approve`, admin.token);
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

  const make = (actor, extra = {}) =>
    api("POST", `${base}/events`, actor.token, {
      title: "Smoke Workshop",
      location: "Room 101",
      startsAt: hours(1),
      endsAt: hours(2),
      ...extra,
    });

  section("An officer posts an event");
  const e1 = await make(officer, { title: "Debate Night" });
  const id1 = e1.data.event?.id;
  check(
    "setup: the event is created (201)",
    e1.status === 201 && !!id1,
    e1.data,
  );
  check(
    "the president and both members are notified once each",
    (await count(president)) === 1 &&
      (await count(m1)) === 1 &&
      (await count(m2)) === 1,
  );
  const n = (await posts(m1))[0];
  check(
    "the notification names the organization and the event",
    n?.message.includes(orgName) && n?.message.includes("Debate Night"),
    n?.message,
  );
  check(
    "it points at the event and the organization",
    n?.ref?.kind === "event" &&
      n?.ref?.id === id1 &&
      n?.ref?.organization === orgId,
    n?.ref,
  );
  check("it starts unread", n?.read === false);
  check(
    "the officer who posted it is not notified",
    (await count(officer)) === 0,
  );
  check(
    "people outside the organization are not notified",
    (await count(outsider)) === 0,
  );

  section("The president posts a members-only event");
  const e2 = await make(president, {
    title: "Members Night",
    membersOnly: true,
  });
  const id2 = e2.data.event?.id;
  check(
    "the event is created (201)",
    e2.status === 201 && e2.data.event?.membersOnly === true,
    e2.data,
  );
  check(
    "the officer and members are notified, the president is not",
    (await count(officer)) === 1 &&
      (await count(m1)) === 2 &&
      (await count(m2)) === 2 &&
      (await count(president)) === 1,
  );
  check("the outsider still gets nothing", (await count(outsider)) === 0);

  section("Refused events and quiet changes send nothing");
  check(
    "a missing title is refused (400)",
    (await make(officer, { title: "" })).status === 400,
  );
  check(
    "a start time in the past is refused (400)",
    (await make(officer, { startsAt: hours(-1), endsAt: hours(1) })).status ===
      400,
  );
  check(
    "an end before the start is refused (400)",
    (await make(officer, { startsAt: hours(3), endsAt: hours(2) })).status ===
      400,
  );
  check(
    "a regular member cannot post events (403)",
    (await make(m1)).status === 403,
  );
  check(
    "an outsider cannot post events (403)",
    (await make(outsider)).status === 403,
  );
  const rsvp = await api(
    "POST",
    `${base}/events/${id1}/rsvp`,
    outsider.token,
    {},
  );
  check("an RSVP works (200)", rsvp.status === 200, rsvp.data);
  const cancel = await api(
    "DELETE",
    `${base}/events/${id1}/rsvp`,
    outsider.token,
  );
  check("cancelling the RSVP works (200)", cancel.status === 200, cancel.data);
  const edit = await api("PUT", `${base}/events/${id1}`, officer.token, {
    title: "Debate Night (renamed)",
    location: "Room 202",
  });
  check("editing works (200)", edit.status === 200, edit.data);
  const del = await api("DELETE", `${base}/events/${id2}`, president.token);
  check("deleting works (200)", del.status === 200, del.data);
  check(
    "none of that sent any notifications",
    (await count(president)) === 1 &&
      (await count(officer)) === 1 &&
      (await count(m1)) === 2 &&
      (await count(m2)) === 2 &&
      (await count(outsider)) === 0,
  );

  section("Leaving stops the notifications");
  const left = await api("POST", `${base}/leave`, m2.token, {});
  check("a member leaves (200)", left.status === 200, left.data);
  await make(officer, { title: "After Leaving" });
  check(
    "the remaining members are notified",
    (await count(president)) === 2 && (await count(m1)) === 3,
  );
  check("the one who left is not", (await count(m2)) === 2);
  check(
    "the organizer still gets nothing for their own events",
    (await count(officer)) === 1,
  );
});
