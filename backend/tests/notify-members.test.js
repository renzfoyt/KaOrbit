const { RUN, api, check, section, makeUser, run } = require("./helpers");

run("Notifications: roles, removals, and the presidency", async () => {
  const admin = await makeUser("admin", { admin: true });
  const pres = await makeUser("pres");
  const officer = await makeUser("officer");
  const m1 = await makeUser("member1");
  const m2 = await makeUser("member2");
  const outsider = await makeUser("outsider");

  const inbox = async (u) =>
    (await api("GET", "/api/notifications", u.token)).data.notifications;
  const ofType = async (u, type) =>
    (await inbox(u)).filter((n) => n.type === type);
  const count = async (u, type) => (await ofType(u, type)).length;

  const orgName = `Smoke Member Notif Club ${RUN}`;
  const orgId = (
    await api("POST", "/api/organizations", pres.token, {
      name: orgName,
      description: "Member notification test",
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
      pres.token,
    );
  }

  const setOfficer = (actor, target, title) =>
    api("PUT", `${base}/officers/${target.id}`, actor.token, { title });
  const roleCount = (u) => count(u, "officer_role_changed");

  section("Officer titles");
  check(
    "the president makes a member an officer (200)",
    (await setOfficer(pres, officer, "Secretary")).status === 200,
  );
  let n = (await ofType(officer, "officer_role_changed"))[0];
  check(
    "the new officer is told, with the title and the organization",
    n?.message.includes("Secretary") && n?.message.includes(orgName),
    n?.message,
  );
  check(
    "it points at the organization",
    n?.ref?.kind === "organization" &&
      n?.ref?.id === orgId &&
      n?.ref?.organization === orgId,
    n?.ref,
  );
  check("it starts unread", n?.read === false);
  check(
    "a title change notifies again",
    (await setOfficer(pres, officer, "Treasurer")).status === 200 &&
      (await roleCount(officer)) === 2,
  );
  n = (await ofType(officer, "officer_role_changed"))[0];
  check(
    "the message says the title was changed",
    /changed to Treasurer/.test(n?.message || ""),
    n?.message,
  );

  section("Refused role changes send nothing");
  check(
    "a regular member cannot name officers (403)",
    (await setOfficer(m1, m2, "Auditor")).status === 403,
  );
  check(
    'the title "President" is refused (400)',
    (await setOfficer(pres, m1, "President")).status === 400,
  );
  check(
    "a non-member cannot be made an officer (404)",
    (await setOfficer(pres, outsider, "Auditor")).status === 404,
  );
  check(
    "an empty title is refused (400)",
    (await setOfficer(pres, m1, "")).status === 400,
  );
  check(
    "nobody was notified by those refusals",
    (await roleCount(officer)) === 2 &&
      (await roleCount(m1)) === 0 &&
      (await roleCount(m2)) === 0 &&
      (await roleCount(outsider)) === 0,
  );

  section("Taking the officer role away");
  check(
    "a regular member cannot demote (403)",
    (await api("DELETE", `${base}/officers/${officer.id}`, m1.token)).status ===
      403,
  );
  check(
    "demoting a non-officer is refused (404)",
    (await api("DELETE", `${base}/officers/${m1.id}`, pres.token)).status ===
      404,
  );
  check(
    "nothing was sent for those",
    (await roleCount(officer)) === 2 && (await roleCount(m1)) === 0,
  );
  check(
    "the president demotes the officer (200)",
    (await api("DELETE", `${base}/officers/${officer.id}`, pres.token))
      .status === 200,
  );
  n = (await ofType(officer, "officer_role_changed"))[0];
  check(
    "the officer is told they remain a member",
    (await roleCount(officer)) === 3 &&
      /remain a member/.test(n?.message || "") &&
      n?.message.includes(orgName),
    n?.message,
  );
  check(
    "they can be made an officer again",
    (await setOfficer(pres, officer, "Secretary")).status === 200 &&
      (await roleCount(officer)) === 4,
  );

  section("Handing over the presidency");
  const transfer = (actor, userId) =>
    api("POST", `${base}/transfer-presidency`, actor.token, { userId });
  check(
    "a regular member cannot transfer (403)",
    (await transfer(m2, m2.id)).status === 403,
  );
  check(
    "an officer cannot transfer (403)",
    (await transfer(officer, officer.id)).status === 403,
  );
  check(
    "transferring to yourself is refused (400)",
    (await transfer(pres, pres.id)).status === 400,
  );
  check(
    "transferring to a non-member is refused (404)",
    (await transfer(pres, outsider.id)).status === 404,
  );
  check(
    "an invalid user id is refused (404)",
    (await transfer(pres, "123")).status === 404,
  );
  check(
    "nobody was notified by those refusals",
    (await count(m1, "presidency_transferred")) === 0 &&
      (await count(outsider, "presidency_transferred")) === 0,
  );
  check(
    "the president hands over to a member (200)",
    (await transfer(pres, m1.id)).status === 200,
  );
  n = (await ofType(m1, "presidency_transferred"))[0];
  check(
    "the new president is told",
    n?.message.includes("president") &&
      n?.message.includes(orgName) &&
      n?.ref?.kind === "organization" &&
      n?.ref?.id === orgId,
    n,
  );
  check(
    "the old president is not notified about their own action",
    (await count(pres, "presidency_transferred")) === 0,
  );

  section("Removing members");
  const remove = (actor, target) =>
    api("DELETE", `${base}/members/${target.id}`, actor.token);
  const removed = (u) => count(u, "removed_from_organization");
  check(
    "a regular member cannot remove anyone (403)",
    (await remove(m2, officer)).status === 403,
  );
  check(
    "an officer cannot remove the president (403)",
    (await remove(officer, m1)).status === 403,
  );
  check(
    "an officer cannot remove another officer (403)",
    (await remove(officer, pres)).status === 403,
  );
  check(
    "removing yourself is refused (400)",
    (await remove(m1, m1)).status === 400,
  );
  check(
    "removing a non-member is refused (404)",
    (await remove(m1, outsider)).status === 404,
  );
  check(
    "nobody was told they were removed after those refusals",
    (await removed(m2)) === 0 &&
      (await removed(officer)) === 0 &&
      (await removed(pres)) === 0 &&
      (await removed(m1)) === 0 &&
      (await removed(outsider)) === 0,
  );

  check(
    "the president removes a regular member (200)",
    (await remove(m1, m2)).status === 200,
  );
  n = (await ofType(m2, "removed_from_organization"))[0];
  check(
    "the member is told, naming the organization",
    (await removed(m2)) === 1 &&
      n?.message.includes(orgName) &&
      n?.ref?.kind === "organization" &&
      n?.ref?.id === orgId,
    n,
  );
  check(
    "the president removes the former president, now an officer (200)",
    (await remove(m1, pres)).status === 200,
  );
  check("the former president is told", (await removed(pres)) === 1);
  check(
    "the new president is not told about their own actions",
    (await removed(m1)) === 0,
  );

  section("Leaving by choice sends nothing");
  check(
    "an officer leaves on their own (200)",
    (await api("POST", `${base}/leave`, officer.token, {})).status === 200,
  );
  check("they get no removal notice", (await removed(officer)) === 0);
  check(
    "their role notices are still the four from earlier",
    (await roleCount(officer)) === 4,
  );
  check(
    "the outsider never received anything of this kind",
    (await count(outsider, "removed_from_organization")) === 0 &&
      (await roleCount(outsider)) === 0 &&
      (await count(outsider, "presidency_transferred")) === 0,
  );
});
