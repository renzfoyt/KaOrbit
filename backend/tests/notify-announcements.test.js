const { RUN, api, check, section, makeUser, run } = require("./helpers");

run("Notifications: announcements", async () => {
  const admin = await makeUser("admin", { admin: true });
  const president = await makeUser("president");
  const officer = await makeUser("officer");
  const m1 = await makeUser("member1");
  const m2 = await makeUser("member2");
  const outsider = await makeUser("outsider");

  const inbox = async (u) =>
    (await api("GET", "/api/notifications", u.token)).data.notifications;
  const posts = async (u) =>
    (await inbox(u)).filter((n) => n.type === "announcement_posted");
  const count = async (u) => (await posts(u)).length;

  const orgName = `Smoke Announce Notif Club ${RUN}`;
  const orgId = (
    await api("POST", "/api/organizations", president.token, {
      name: orgName,
      description: "Announcement notification test",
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

  const post = (actor, payload) =>
    api("POST", `${base}/announcements`, actor.token, payload);

  section("An officer posts");
  const a1 = await post(officer, {
    title: "Meeting on Friday",
    body: "Bring your ID",
  });
  const id1 = a1.data.announcement?.id;
  check(
    "setup: the announcement is posted (201)",
    a1.status === 201 && !!id1,
    a1.data,
  );
  check(
    "the president and both members are notified once each",
    (await count(president)) === 1 &&
      (await count(m1)) === 1 &&
      (await count(m2)) === 1,
  );
  const n = (await posts(m1))[0];
  check(
    "the notification names the organization and the title",
    n?.message.includes(orgName) && n?.message.includes("Meeting on Friday"),
    n?.message,
  );
  check(
    "it points at the announcement and the organization",
    n?.ref?.kind === "announcement" &&
      n?.ref?.id === id1 &&
      n?.ref?.organization === orgId,
    n?.ref,
  );
  check("it starts unread", n?.read === false);
  check(
    "the author is not notified about their own post",
    (await count(officer)) === 0,
  );
  check(
    "people outside the organization are not notified",
    (await count(outsider)) === 0,
  );

  section("The president posts");
  const a2 = await post(president, {
    title: "Elections next week",
    body: "Details soon",
    pinned: true,
  });
  const id2 = a2.data.announcement?.id;
  check(
    "a pinned announcement is posted (201)",
    a2.status === 201 && a2.data.announcement?.pinned === true,
    a2.data,
  );
  check(
    "the officer and members are notified, the president is not",
    (await count(officer)) === 1 &&
      (await count(m1)) === 2 &&
      (await count(m2)) === 2 &&
      (await count(president)) === 1,
  );

  section("Refused posts and quiet changes send nothing");
  const noTitle = await post(officer, { body: "No title" });
  check("a missing title is refused (400)", noTitle.status === 400);
  const regular = await post(m1, {
    title: "Hello",
    body: "I am not an officer",
  });
  check("a regular member cannot post (403)", regular.status === 403);
  const outsiderTry = await post(outsider, {
    title: "Hello",
    body: "I am not in this club",
  });
  check("an outsider cannot post (403)", outsiderTry.status === 403);
  const edit = await api(
    "PUT",
    `${base}/announcements/${id2}`,
    president.token,
    { title: "Elections moved", pinned: false },
  );
  check("editing and unpinning works (200)", edit.status === 200, edit.data);
  const del = await api(
    "DELETE",
    `${base}/announcements/${id1}`,
    officer.token,
  );
  check("deleting works (200)", del.status === 200, del.data);
  check(
    "none of that sent any notifications",
    (await count(president)) === 1 &&
      (await count(officer)) === 1 &&
      (await count(m1)) === 2 &&
      (await count(m2)) === 2,
  );

  section("Leaving stops the notifications");
  const left = await api("POST", `${base}/leave`, m2.token, {});
  check("a member leaves (200)", left.status === 200, left.data);
  await post(officer, { title: "After the election", body: "Congratulations" });
  check(
    "the remaining members are notified",
    (await count(president)) === 2 && (await count(m1)) === 3,
  );
  check("the one who left is not", (await count(m2)) === 2);
  check(
    "the author still gets nothing for their own posts",
    (await count(officer)) === 1,
  );
});
