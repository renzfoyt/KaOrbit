const { RUN, api, check, section, makeUser, run } = require("./helpers");

run("Organizations: roster and officer roles", async () => {
  const president = await makeUser("president");
  const m1 = await makeUser("m1");
  const m2 = await makeUser("m2");
  const m3 = await makeUser("m3");
  const outsider = await makeUser("outsider");
  const admin = await makeUser("admin", { admin: true });

  const created = await api("POST", "/api/organizations", president.token, {
    name: `Smoke Debate Club ${RUN}`,
    description: "Debates",
    category: "Academics",
  });
  const orgId = created.data.organization?.id;
  await api("PATCH", `/api/admin/organizations/${orgId}/approve`, admin.token);
  const base = `/api/organizations/${orgId}`;

  // A student requests to join and the president approves
  const join = async (student) => {
    const sent = await api("POST", `${base}/join-requests`, student.token, {});
    const id = sent.data.request?.id;
    const res = await api(
      "PATCH",
      `${base}/join-requests/${id}/approve`,
      president.token,
    );
    return res.status === 200;
  };
  const roster = (token) => api("GET", `${base}/members`, token);
  const find = (r, user) => r.data.members?.find((m) => m.id === user.id);
  const removeMember = (actor, target) =>
    api("DELETE", `${base}/members/${target.id}`, actor.token);
  const setOfficer = (actor, target, title) =>
    api("PUT", `${base}/officers/${target.id}`, actor.token, { title });

  const joined = (await join(m1)) && (await join(m2)) && (await join(m3));
  check("setup: three students joined", joined);

  section("Roster");
  const r0 = await roster(president.token);
  check(
    "members can see the roster (4 people)",
    r0.status === 200 && r0.data.total === 4,
    r0.data,
  );
  const first = r0.data.members?.[0];
  check(
    "president is listed first with title President",
    first?.id === president.id &&
      first?.role === "president" &&
      first?.title === "President",
    first,
  );
  check(
    "emails are not exposed",
    r0.data.members?.every((m) => m.email === undefined),
    first,
  );
  check(
    "a regular member can see the roster",
    (await roster(m1.token)).status === 200,
  );
  check("admin can see the roster", (await roster(admin.token)).status === 200);
  check(
    "outsider cannot see the roster (403)",
    (await roster(outsider.token)).status === 403,
  );
  check(
    "no token returns 401",
    (await api("GET", `${base}/members`, null)).status === 401,
  );

  section("Naming officers");
  const noPower = await setOfficer(m1, m2, "Treasurer");
  check(
    "regular member cannot name officers (403)",
    noPower.status === 403,
    noPower.data,
  );
  const add = await setOfficer(president, m1, "Treasurer");
  check(
    "president makes m1 an officer",
    add.status === 200 && add.data.message === "Officer added",
    add.data,
  );
  let r = await roster(president.token);
  check(
    "roster shows m1 as officer Treasurer",
    find(r, m1)?.role === "officer" && find(r, m1)?.title === "Treasurer",
    find(r, m1),
  );
  const retitle = await setOfficer(president, m1, "Secretary");
  check(
    "president changes the title",
    retitle.status === 200 && retitle.data.message === "Title updated",
    retitle.data,
  );
  check(
    'title "President" is refused (400)',
    (await setOfficer(president, m2, "President")).status === 400,
  );
  check(
    'title " president " with spaces is refused (400)',
    (await setOfficer(president, m2, " president ")).status === 400,
  );
  check(
    "empty title is refused (400)",
    (await setOfficer(president, m2, "")).status === 400,
  );
  check(
    "title over 40 characters is refused (400)",
    (await setOfficer(president, m2, "x".repeat(41))).status === 400,
  );
  check(
    "non-member cannot be made officer (404)",
    (await setOfficer(president, outsider, "Auditor")).status === 404,
  );
  check(
    "president's own title cannot be changed here (400)",
    (await setOfficer(president, president, "Treasurer")).status === 400,
  );
  const badId = await api("PUT", `${base}/officers/123`, president.token, {
    title: "Auditor",
  });
  check("invalid user id returns 404", badId.status === 404, badId.data);

  section("Removing members");
  check(
    "regular member cannot remove anyone (403)",
    (await removeMember(m2, m3)).status === 403,
  );
  const removed = await removeMember(m1, m3);
  r = await roster(president.token);
  check(
    "officer removes a regular member",
    removed.status === 200 && r.data.total === 3,
    removed.data,
  );
  check(
    "officer cannot remove the president (403)",
    (await removeMember(m1, president)).status === 403,
  );
  check(
    "cannot remove yourself (400)",
    (await removeMember(m1, m1)).status === 400,
  );
  check(
    "removing a non-member returns 404",
    (await removeMember(m1, outsider)).status === 404,
  );
  check(
    "president makes m2 an officer",
    (await setOfficer(president, m2, "Auditor")).status === 200,
  );
  check(
    "officer cannot remove another officer (403)",
    (await removeMember(m1, m2)).status === 403,
  );
  const removedOfficer = await removeMember(president, m2);
  r = await roster(president.token);
  check(
    "president removes an officer",
    removedOfficer.status === 200 && r.data.total === 2,
    removedOfficer.data,
  );
  const rejoined = await join(m2);
  r = await roster(president.token);
  check(
    "removed student can request and rejoin",
    rejoined && r.data.total === 3,
    r.data,
  );

  section("Demoting officers");
  const notPresident = await api(
    "DELETE",
    `${base}/officers/${m1.id}`,
    m1.token,
  );
  check(
    "only the president can demote (403)",
    notPresident.status === 403,
    notPresident.data,
  );
  const notOfficer = await api(
    "DELETE",
    `${base}/officers/${m2.id}`,
    president.token,
  );
  check(
    "demoting a non-officer returns 404",
    notOfficer.status === 404,
    notOfficer.data,
  );
  const demote = await api(
    "DELETE",
    `${base}/officers/${m1.id}`,
    president.token,
  );
  r = await roster(president.token);
  check(
    "president demotes m1; m1 stays a member",
    demote.status === 200 &&
      find(r, m1)?.role === "member" &&
      find(r, m1)?.title === "Member",
    find(r, m1),
  );
  check(
    "demoted m1 can no longer remove members (403)",
    (await removeMember(m1, m2)).status === 403,
  );

  section("Leaving");
  const outsiderLeave = await api("POST", `${base}/leave`, outsider.token, {});
  check(
    "non-member leaving returns 400",
    outsiderLeave.status === 400,
    outsiderLeave.data,
  );
  const leave = await api("POST", `${base}/leave`, m2.token, {});
  r = await roster(president.token);
  check(
    "member leaves and disappears from the roster",
    leave.status === 200 && r.data.total === 2,
    leave.data,
  );
  const presLeave = await api("POST", `${base}/leave`, president.token, {});
  check(
    "president cannot leave (400)",
    presLeave.status === 400,
    presLeave.data,
  );

  section("Transferring the presidency");
  const transfer = (actor, userId) =>
    api("POST", `${base}/transfer-presidency`, actor.token, { userId });
  check(
    "regular member cannot transfer (403)",
    (await transfer(m1, m1.id)).status === 403,
  );
  check(
    "cannot transfer to yourself (400)",
    (await transfer(president, president.id)).status === 400,
  );
  check(
    "cannot transfer to a non-member (404)",
    (await transfer(president, outsider.id)).status === 404,
  );
  check(
    "invalid user id returns 404",
    (await transfer(president, "123")).status === 404,
  );
  const done = await transfer(president, m1.id);
  check("president transfers to m1 (200)", done.status === 200, done.data);
  r = await roster(m1.token);
  check(
    "m1 is now president; old president is an officer",
    find(r, m1)?.role === "president" &&
      find(r, president)?.role === "officer" &&
      find(r, president)?.title === "Officer",
    r.data.members,
  );
  check(
    "old president lost the power to name officers (403)",
    (await setOfficer(president, m1, "Adviser")).status === 403,
  );
  const adviser = await setOfficer(m1, president, "Adviser");
  r = await roster(m1.token);
  check(
    "new president can set titles",
    adviser.status === 200 && find(r, president)?.title === "Adviser",
    adviser.data,
  );
  const newPresLeave = await api("POST", `${base}/leave`, m1.token, {});
  check(
    "new president cannot leave either (400)",
    newPresLeave.status === 400,
    newPresLeave.data,
  );
});
