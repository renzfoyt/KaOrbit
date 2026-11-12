const { RUN, api, check, section, makeUser, run } = require("./helpers");

run("Organizations: announcements", async () => {
  const president = await makeUser("president");
  const officer = await makeUser("officer");
  const member = await makeUser("member");
  const outsider = await makeUser("outsider");
  const admin = await makeUser("admin", { admin: true });

  const orgName = `Smoke Announce Club ${RUN}`;
  const created = await api("POST", "/api/organizations", president.token, {
    name: orgName,
    description: "Announcements test",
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

  const post = (actor, payload) =>
    api("POST", `${base}/announcements`, actor.token, payload);
  const list = (actor) => api("GET", `${base}/announcements`, actor.token);
  const edit = (actor, id, payload) =>
    api("PUT", `${base}/announcements/${id}`, actor.token, payload);
  const del = (actor, id) =>
    api("DELETE", `${base}/announcements/${id}`, actor.token);

  section("Posting");
  check(
    "regular member cannot post (403)",
    (await post(member, { title: "Hi", body: "Hello" })).status === 403,
  );
  check(
    "outsider cannot post (403)",
    (await post(outsider, { title: "Hi", body: "Hello" })).status === 403,
  );
  check(
    "no token returns 401",
    (
      await api("POST", `${base}/announcements`, null, {
        title: "Hi",
        body: "Hello",
      })
    ).status === 401,
  );
  check(
    "missing title is refused (400)",
    (await post(president, { body: "No title" })).status === 400,
  );
  check(
    "missing text is refused (400)",
    (await post(president, { title: "No text" })).status === 400,
  );
  check(
    "pinned must be true or false (400)",
    (await post(president, { title: "Pin", body: "Text", pinned: "yes" }))
      .status === 400,
  );
  const a1 = await post(president, {
    title: "Welcome",
    body: "Welcome to the club",
  });
  check(
    "president posts (201)",
    a1.status === 201 && a1.data.announcement?.pinned === false,
    a1.data,
  );
  const a2 = await post(officer, { title: "Meeting", body: "Friday 3pm" });
  check("officer posts (201)", a2.status === 201, a2.data);
  const id1 = a1.data.announcement?.id;
  const id2 = a2.data.announcement?.id;

  section("Reading");
  let r = await list(member);
  check(
    "member reads announcements (200, 2 items)",
    r.status === 200 && r.data.total === 2,
    r.data,
  );
  check(
    "newest first",
    r.data.announcements?.[0]?.id === id2,
    r.data.announcements,
  );
  check(
    "author name is included",
    r.data.announcements?.[0]?.author?.name === "Smoke officer",
    r.data.announcements?.[0],
  );
  check("outsider cannot read (403)", (await list(outsider)).status === 403);
  check("admin can read (200)", (await list(admin)).status === 200);

  section("Pinning");
  const a3 = await post(president, {
    title: "Pinned 1",
    body: "Important",
    pinned: true,
  });
  check(
    "president posts a pinned announcement",
    a3.status === 201 && a3.data.announcement?.pinned === true,
    a3.data,
  );
  const id3 = a3.data.announcement?.id;
  r = await list(member);
  check(
    "pinned announcement comes first",
    r.data.announcements?.[0]?.id === id3,
    r.data.announcements,
  );
  const a4 = await post(president, {
    title: "Pinned 2",
    body: "Important",
    pinned: true,
  });
  const a5 = await post(president, {
    title: "Pinned 3",
    body: "Important",
    pinned: true,
  });
  const id4 = a4.data.announcement?.id;
  const id5 = a5.data.announcement?.id;
  check(
    "three pinned announcements are allowed",
    a4.status === 201 && a5.status === 201,
  );
  check(
    "a fourth pinned announcement is refused (400)",
    (
      await post(president, {
        title: "Pinned 4",
        body: "Too many",
        pinned: true,
      })
    ).status === 400,
  );
  check(
    "pinning an existing one is refused at the limit (400)",
    (await edit(president, id1, { pinned: true })).status === 400,
  );
  check(
    "unpinning works (200)",
    (await edit(president, id3, { pinned: false })).status === 200,
  );
  check(
    "pinning works again after unpinning (200)",
    (await edit(president, id1, { pinned: true })).status === 200,
  );

  section("Editing");
  check(
    "officer cannot edit the president's post (403)",
    (await edit(officer, id1, { title: "Hijacked" })).status === 403,
  );
  check(
    "regular member cannot edit (403)",
    (await edit(member, id2, { title: "Hijacked" })).status === 403,
  );
  const byPresident = await edit(president, id2, {
    title: "Edited by president",
  });
  check(
    "president can edit an officer's post",
    byPresident.status === 200 &&
      byPresident.data.announcement?.title === "Edited by president",
    byPresident.data,
  );
  const byAuthor = await edit(officer, id2, { body: "Friday 4pm" });
  check(
    "author can edit their own post",
    byAuthor.status === 200 &&
      byAuthor.data.announcement?.body === "Friday 4pm",
    byAuthor.data,
  );
  check(
    "empty title is refused (400)",
    (await edit(officer, id2, { title: "" })).status === 400,
  );
  check(
    "pinned must be true or false (400)",
    (await edit(officer, id2, { pinned: "yes" })).status === 400,
  );
  check(
    "unknown announcement id returns 404",
    (await edit(president, "000000000000000000000000", { title: "x" }))
      .status === 404,
  );
  check(
    "invalid announcement id returns 404",
    (await edit(president, "123", { title: "x" })).status === 404,
  );

  section("Deleting");
  check(
    "officer cannot delete the president's post (403)",
    (await del(officer, id1)).status === 403,
  );
  check(
    "regular member cannot delete (403)",
    (await del(member, id2)).status === 403,
  );
  check(
    "author deletes their own post (200)",
    (await del(officer, id2)).status === 200,
  );
  check(
    "deleting it again returns 404",
    (await del(officer, id2)).status === 404,
  );
  check(
    "president deletes any post (200)",
    (await del(president, id3)).status === 200,
  );
  r = await list(president);
  check("three announcements remain", r.data.total === 3, r.data);

  section("Feed");
  let feed = await api(
    "GET",
    "/api/organizations/announcements/feed",
    member.token,
  );
  check(
    "member's feed shows the organization's announcements",
    feed.status === 200 && feed.data.announcements?.length === 3,
    feed.data,
  );
  check(
    "feed items include the organization name",
    feed.data.announcements?.every((a) => a.organization?.name === orgName),
    feed.data.announcements?.[0],
  );
  feed = await api(
    "GET",
    "/api/organizations/announcements/feed",
    outsider.token,
  );
  check(
    "outsider's feed is empty",
    feed.status === 200 && feed.data.announcements?.length === 0,
    feed.data,
  );
  await api("POST", `${base}/leave`, member.token, {});
  feed = await api(
    "GET",
    "/api/organizations/announcements/feed",
    member.token,
  );
  check(
    "feed is empty after leaving the organization",
    feed.data.announcements?.length === 0,
    feed.data,
  );
  check(
    "feed needs login (401)",
    (await api("GET", "/api/organizations/announcements/feed", null)).status ===
      401,
  );
});
