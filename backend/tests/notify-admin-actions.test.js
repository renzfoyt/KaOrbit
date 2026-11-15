const { RUN, api, check, section, makeUser, run } = require("./helpers");

run("Notifications: approvals and rejections", async () => {
  const admin = await makeUser("admin", { admin: true });
  const creator = await makeUser("creator");
  const bystander = await makeUser("bystander");

  const mine = async (u) =>
    (await api("GET", "/api/notifications", u.token)).data;
  const orgName = `Smoke Notif Org ${RUN}`;
  const circleName = `Smoke Notif Circle ${RUN}`;

  section("Organizations");
  const created = await api("POST", "/api/organizations", creator.token, {
    name: orgName,
    description: "Notification test",
    category: "Academics",
  });
  const orgId = created.data.organization?.id;
  check("setup: organization submitted", !!orgId);
  check(
    "nothing is sent to the creator while it is only pending",
    (await mine(creator)).total === 0,
  );

  const noReason = await api(
    "PATCH",
    `/api/admin/organizations/${orgId}/reject`,
    admin.token,
    {},
  );
  check(
    "a rejection without a reason (400) sends nothing",
    noReason.status === 400 && (await mine(creator)).total === 0,
    noReason.data,
  );

  const reason = "Please add an adviser";
  const rejected = await api(
    "PATCH",
    `/api/admin/organizations/${orgId}/reject`,
    admin.token,
    { reason },
  );
  let n = (await mine(creator)).notifications;
  check(
    "rejecting notifies the creator",
    rejected.status === 200 &&
      n.length === 1 &&
      n[0].type === "organization_rejected",
    n,
  );
  check(
    "the message includes the name and the reason",
    n[0]?.message.includes(orgName) && n[0]?.message.includes(reason),
    n[0]?.message,
  );
  check(
    "it points at the organization",
    n[0]?.ref?.kind === "organization" &&
      n[0]?.ref?.id === orgId &&
      n[0]?.ref?.organization === orgId,
    n[0]?.ref,
  );
  check("it starts unread", n[0]?.read === false);

  await api("PUT", `/api/organizations/${orgId}`, creator.token, {
    description: "Now with an adviser",
  });
  const approved = await api(
    "PATCH",
    `/api/admin/organizations/${orgId}/approve`,
    admin.token,
  );
  const after = await mine(creator);
  check(
    "approving after a resubmission notifies again",
    approved.status === 200 &&
      after.total === 2 &&
      after.notifications[0].type === "organization_approved",
    after.notifications,
  );
  check(
    "the approval message names the organization and the role",
    after.notifications[0]?.message.includes(orgName) &&
      /president/i.test(after.notifications[0]?.message),
    after.notifications[0]?.message,
  );
  const twice = await api(
    "PATCH",
    `/api/admin/organizations/${orgId}/approve`,
    admin.token,
  );
  check(
    "approving it again is refused and sends nothing",
    [400, 409].includes(twice.status) && (await mine(creator)).total === 2,
    twice.data,
  );
  check("other students get nothing", (await mine(bystander)).total === 0);

  section("Circles");
  const circ = await api("POST", "/api/circles", creator.token, {
    name: circleName,
    description: "x",
  });
  const circleId = circ.data.circle?.id;
  check("setup: circle submitted", !!circleId);
  const cReject = await api(
    "PATCH",
    `/api/admin/circles/${circleId}/reject`,
    admin.token,
    { reason: "Name is too vague" },
  );
  let c = (await mine(creator)).notifications;
  check(
    "rejecting a circle notifies the owner",
    cReject.status === 200 &&
      c.length === 3 &&
      c[0].type === "circle_rejected" &&
      c[0].message.includes(circleName) &&
      c[0].message.includes("Name is too vague"),
    c[0],
  );
  check(
    "it points at the circle",
    c[0]?.ref?.kind === "circle" && c[0]?.ref?.id === circleId,
    c[0]?.ref,
  );

  await api("PUT", `/api/circles/${circleId}`, creator.token, {
    description: "A clearer description",
  });
  const cApprove = await api(
    "PATCH",
    `/api/admin/circles/${circleId}/approve`,
    admin.token,
  );
  c = (await mine(creator)).notifications;
  check(
    "approving a circle notifies the owner",
    cApprove.status === 200 &&
      c.length === 4 &&
      c[0].type === "circle_approved" &&
      c[0].message.includes(circleName),
    c[0],
  );
  const cTwice = await api(
    "PATCH",
    `/api/admin/circles/${circleId}/approve`,
    admin.token,
  );
  check(
    "approving it again is refused and sends nothing",
    [400, 409].includes(cTwice.status) && (await mine(creator)).total === 4,
    cTwice.data,
  );
  check(
    "other students still get nothing",
    (await mine(bystander)).total === 0,
  );
  check(
    "the newest notification is listed first",
    c[0].type === "circle_approved" && c[3].type === "organization_rejected",
    c.map((x) => x.type),
  );
});
