const { RUN, api, check, section, makeUser, run } = require("./helpers");

run("Notifications: join requests", async () => {
  const admin = await makeUser("admin", { admin: true });
  const president = await makeUser("president");
  const officer = await makeUser("officer");
  const member = await makeUser("member");
  const s1 = await makeUser("student1");
  const s2 = await makeUser("student2");

  const inbox = async (u) =>
    (await api("GET", "/api/notifications", u.token)).data.notifications;
  const ofType = async (u, type) =>
    (await inbox(u)).filter((n) => n.type === type);
  const count = async (u, type) => (await ofType(u, type)).length;

  const orgName = `Smoke Join Notif Club ${RUN}`;
  const orgId = (
    await api("POST", "/api/organizations", president.token, {
      name: orgName,
      description: "Join notification test",
      category: "Academics",
    })
  ).data.organization?.id;
  await api("PATCH", `/api/admin/organizations/${orgId}/approve`, admin.token);
  const base = `/api/organizations/${orgId}/join-requests`;

  const joinAs = async (student) => {
    const sent = await api("POST", base, student.token, {});
    await api(
      "PATCH",
      `${base}/${sent.data.request?.id}/approve`,
      president.token,
    );
  };
  await joinAs(officer);
  await joinAs(member);
  await api(
    "PUT",
    `/api/organizations/${orgId}/officers/${officer.id}`,
    president.token,
    { title: "Secretary" },
  );

  // Setup itself sends notifications, so everything below compares against these
  const start = {
    pres: await count(president, "join_request_received"),
    off: await count(officer, "join_request_received"),
  };
  const received = async () => ({
    pres: (await count(president, "join_request_received")) - start.pres,
    off: (await count(officer, "join_request_received")) - start.off,
  });

  section("Asking to join alerts the officers");
  const sent1 = await api("POST", base, s1.token, {
    message: "Please let me in",
  });
  const r1 = sent1.data.request?.id;
  check(
    "setup: the request is sent (201)",
    sent1.status === 201 && !!r1,
    sent1.data,
  );
  let got = await received();
  check(
    "the president and the officer are both alerted",
    got.pres === 1 && got.off === 1,
    got,
  );
  const alert = (await ofType(president, "join_request_received"))[0];
  check(
    "the alert names the student and the organization",
    alert?.message.includes("Smoke student1") &&
      alert?.message.includes(orgName),
    alert?.message,
  );
  check(
    "it points at the request and the organization",
    alert?.ref?.kind === "join_request" &&
      alert?.ref?.id === r1 &&
      alert?.ref?.organization === orgId,
    alert?.ref,
  );
  check(
    "the student is not alerted about their own request",
    (await count(s1, "join_request_received")) === 0,
  );
  check(
    "a regular member is not alerted",
    (await count(member, "join_request_received")) === 0,
  );

  section("Refused requests send nothing");
  const dupe = await api("POST", base, s1.token, {});
  check("a duplicate request is refused (409)", dupe.status === 409, dupe.data);
  const alreadyIn = await api("POST", base, officer.token, {});
  check(
    "a request from an existing member is refused (400)",
    alreadyIn.status === 400,
    alreadyIn.data,
  );
  got = await received();
  check("no extra alerts were sent", got.pres === 1 && got.off === 1, got);

  section("Declining");
  const reason = "We are full this term";
  const declined = await api("PATCH", `${base}/${r1}/reject`, president.token, {
    reason,
  });
  check(
    "an officer declines with a reason (200)",
    declined.status === 200,
    declined.data,
  );
  const d1 = (await ofType(s1, "join_request_declined"))[0];
  check(
    "the student is told, with the reason",
    d1?.message.includes(orgName) && d1?.message.includes(reason),
    d1?.message,
  );
  check(
    "it points at the organization",
    d1?.ref?.kind === "organization" && d1?.ref?.id === orgId,
    d1?.ref,
  );
  got = await received();
  check(
    "the officers are not alerted about decisions",
    got.pres === 1 && got.off === 1,
    got,
  );

  const sent2 = await api("POST", base, s2.token, {});
  const r2 = sent2.data.request?.id;
  got = await received();
  check(
    "a second student's request alerts both again",
    got.pres === 2 && got.off === 2,
    got,
  );
  const declinedNoReason = await api(
    "PATCH",
    `${base}/${r2}/reject`,
    officer.token,
    {},
  );
  check(
    "an officer declines without a reason (200)",
    declinedNoReason.status === 200,
    declinedNoReason.data,
  );
  const d2 = (await ofType(s2, "join_request_declined"))[0];
  check(
    "the message reads cleanly without a reason",
    d2?.message.includes(orgName) && d2?.message.endsWith("declined."),
    d2?.message,
  );

  section("Approving");
  const sent3 = await api("POST", base, s1.token, { message: "Trying again" });
  const r3 = sent3.data.request?.id;
  check(
    "a declined student can ask again (201)",
    sent3.status === 201,
    sent3.data,
  );
  got = await received();
  check("officers are alerted again", got.pres === 3 && got.off === 3, got);

  const sneaky = await api("PATCH", `${base}/${r3}/approve`, member.token);
  check(
    "a regular member cannot approve (403)",
    sneaky.status === 403,
    sneaky.data,
  );
  check(
    "and the student is told nothing",
    (await count(s1, "join_request_approved")) === 0,
  );

  const approved = await api("PATCH", `${base}/${r3}/approve`, officer.token);
  check("an officer approves (200)", approved.status === 200, approved.data);
  const a1 = (await ofType(s1, "join_request_approved"))[0];
  check(
    "the student gets a welcome message naming the organization",
    a1?.message.includes(orgName) && /accepted/i.test(a1?.message),
    a1?.message,
  );
  check(
    "it points at the organization",
    a1?.ref?.kind === "organization" && a1?.ref?.id === orgId,
    a1?.ref,
  );
  check(
    "the earlier decline notice is still there",
    (await count(s1, "join_request_declined")) === 1,
  );

  section("Repeated decisions send nothing");
  const again = await api("PATCH", `${base}/${r3}/approve`, officer.token);
  check("approving twice is refused (409)", again.status === 409, again.data);
  const flip = await api("PATCH", `${base}/${r3}/reject`, officer.token, {
    reason: "Changed my mind",
  });
  check(
    "declining after approving is refused (409)",
    flip.status === 409,
    flip.data,
  );
  check(
    "the student still has exactly one approval and one decline",
    (await count(s1, "join_request_approved")) === 1 &&
      (await count(s1, "join_request_declined")) === 1,
  );
  check(
    "the second student only has the one decline",
    (await inbox(s2)).length === 1,
  );
});
