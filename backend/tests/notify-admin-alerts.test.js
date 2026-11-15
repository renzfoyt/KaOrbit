const { RUN, api, check, section, makeUser, run } = require("./helpers");

run("Notifications: admin alerts for new submissions", async () => {
  const admin = await makeUser("admin", { admin: true });
  const admin2 = await makeUser("admin2", { admin: true });
  const creator = await makeUser("creator");
  const student = await makeUser("student");

  const inbox = async (u) =>
    (await api("GET", "/api/notifications", u.token)).data;
  const alerts = async (u) =>
    (await inbox(u)).notifications.filter(
      (n) => n.type === "admin_review_needed",
    );
  const orgName = `Smoke Alert Org ${RUN}`;
  const circleName = `Smoke Alert Circle ${RUN}`;

  section("A new organization");
  const created = await api("POST", "/api/organizations", creator.token, {
    name: orgName,
    description: "Alert test",
    category: "Academics",
  });
  const orgId = created.data.organization?.id;
  check(
    "setup: organization submitted (201)",
    created.status === 201 && !!orgId,
    created.data,
  );
  let a1 = await alerts(admin);
  let a2 = await alerts(admin2);
  check("every admin gets an alert", a1.length === 1 && a2.length === 1, [
    a1.length,
    a2.length,
  ]);
  check(
    "the alert names the organization",
    a1[0]?.message.includes(orgName) &&
      /waiting for review/i.test(a1[0]?.message),
    a1[0]?.message,
  );
  check(
    "it points at the organization",
    a1[0]?.ref?.kind === "organization" && a1[0]?.ref?.id === orgId,
    a1[0]?.ref,
  );
  check(
    "the creator is not alerted about their own submission",
    (await inbox(creator)).total === 0,
  );
  check("other students are not alerted", (await inbox(student)).total === 0);

  section("Refused submissions send nothing");
  const noDesc = await api("POST", "/api/organizations", creator.token, {
    name: `Smoke Alert Bad ${RUN}`,
  });
  check("a missing description is refused (400)", noDesc.status === 400);
  const dupe = await api("POST", "/api/organizations", student.token, {
    name: orgName,
    description: "Same name",
  });
  check("a duplicate name is refused (409)", dupe.status === 409);
  check("no extra alerts were sent", (await alerts(admin)).length === 1);

  section("A new circle");
  const circ = await api("POST", "/api/circles", creator.token, {
    name: circleName,
    description: "x",
  });
  const circleId = circ.data.circle?.id;
  check(
    "setup: circle submitted (201)",
    circ.status === 201 && !!circleId,
    circ.data,
  );
  a1 = await alerts(admin);
  a2 = await alerts(admin2);
  check("every admin gets a second alert", a1.length === 2 && a2.length === 2, [
    a1.length,
    a2.length,
  ]);
  check(
    "the alert names the circle and points at it",
    a1[0]?.message.includes(circleName) &&
      a1[0]?.ref?.kind === "circle" &&
      a1[0]?.ref?.id === circleId,
    a1[0],
  );
  const noName = await api("POST", "/api/circles", creator.token, {
    name: "   ",
  });
  check(
    "a circle with no name is refused (400) and sends nothing",
    noName.status === 400 && (await alerts(admin)).length === 2,
  );

  section("Editing while pending does not alert");
  await api("PUT", `/api/organizations/${orgId}`, creator.token, {
    description: "Edited while pending",
  });
  await api("PUT", `/api/circles/${circleId}`, creator.token, {
    description: "Edited while pending",
  });
  check(
    "no new alerts for edits to pending items",
    (await alerts(admin)).length === 2,
  );

  section("Reviewing does not alert the reviewer");
  await api("PATCH", `/api/admin/organizations/${orgId}/reject`, admin.token, {
    reason: "Needs more detail",
  });
  await api("PATCH", `/api/admin/circles/${circleId}/reject`, admin.token, {
    reason: "Needs more detail",
  });
  check(
    "rejecting sends no admin alerts",
    (await alerts(admin)).length === 2 && (await alerts(admin2)).length === 2,
  );

  section("Resubmitting after a rejection");
  const reOrg = await api("PUT", `/api/organizations/${orgId}`, creator.token, {
    description: "Now much more detailed",
  });
  check(
    "the organization is resubmitted (200)",
    reOrg.status === 200 && reOrg.data.organization?.status === "pending",
    reOrg.data,
  );
  a1 = await alerts(admin);
  check(
    "admins get an alert saying it was resubmitted",
    a1.length === 3 &&
      a1[0].message.includes(orgName) &&
      /resubmitted/i.test(a1[0].message) &&
      a1[0].ref?.kind === "organization",
    a1[0],
  );
  const reCircle = await api("PUT", `/api/circles/${circleId}`, creator.token, {
    description: "Now much more detailed",
  });
  check(
    "the circle is resubmitted (200)",
    reCircle.status === 200 && reCircle.data.circle?.status === "pending",
    reCircle.data,
  );
  a1 = await alerts(admin);
  a2 = await alerts(admin2);
  check(
    "both admins get the circle alert",
    a1.length === 4 &&
      a2.length === 4 &&
      a1[0].message.includes(circleName) &&
      /resubmitted/i.test(a1[0].message) &&
      a1[0].ref?.kind === "circle",
    a1[0],
  );
  check(
    "the creator received only their two rejection notices",
    (await inbox(creator)).total === 2,
  );
});
