const { RUN, api, check, section, makeUser, run } = require("./helpers");

run("Organizations: membership requests", async () => {
  const creator = await makeUser("creator");
  const student1 = await makeUser("student1");
  const student2 = await makeUser("student2");
  const admin = await makeUser("admin", { admin: true });

  // Setup: one approved organization (creator becomes president) and one pending
  const created = await api("POST", "/api/organizations", creator.token, {
    name: `Smoke Chess Club ${RUN}`,
    description: "Weekly chess",
    category: "Games",
  });
  const orgId = created.data.organization?.id;
  await api("PATCH", `/api/admin/organizations/${orgId}/approve`, admin.token);

  const pendingOrg = await api("POST", "/api/organizations", creator.token, {
    name: `Smoke Unapproved Club ${RUN}`,
    description: "Not approved yet",
  });
  const pendingOrgId = pendingOrg.data.organization?.id;

  const joinUrl = `/api/organizations/${orgId}/join-requests`;

  section("Sending a request");
  const sent = await api("POST", joinUrl, student1.token, {
    message: "I love chess",
  });
  check(
    "student requests to join (201, pending)",
    sent.status === 201 && sent.data.request?.status === "pending",
    sent.data,
  );
  const requestId1 = sent.data.request?.id;

  const dup = await api("POST", joinUrl, student1.token, {});
  check(
    "duplicate pending request is rejected (409)",
    dup.status === 409,
    dup.data,
  );

  const alreadyMember = await api("POST", joinUrl, creator.token, {});
  check(
    "existing member cannot request (400)",
    alreadyMember.status === 400,
    alreadyMember.data,
  );

  const toPending = await api(
    "POST",
    `/api/organizations/${pendingOrgId}/join-requests`,
    student1.token,
    {},
  );
  check(
    "cannot request to an unapproved organization (404)",
    toPending.status === 404,
    toPending.data,
  );

  const badOrg = await api(
    "POST",
    "/api/organizations/123/join-requests",
    student1.token,
    {},
  );
  check(
    "invalid organization id returns 404",
    badOrg.status === 404,
    badOrg.data,
  );

  section("Student's own view");
  const mine1 = await api(
    "GET",
    "/api/organizations/requests/mine",
    student1.token,
  );
  const myReq1 = mine1.data.requests?.find((r) => r.id === requestId1);
  check(
    "request shows as pending with the organization name",
    mine1.status === 200 &&
      myReq1?.status === "pending" &&
      !!myReq1?.organization?.name,
    mine1.data,
  );
  check(
    "student is told what is happening (statusMessage)",
    !!myReq1?.statusMessage,
    myReq1,
  );

  section("Officer queue");
  const nonOfficerList = await api("GET", joinUrl, student1.token);
  check(
    "regular student cannot view the queue (403)",
    nonOfficerList.status === 403,
    nonOfficerList.data,
  );

  const queue = await api("GET", joinUrl, creator.token);
  check(
    "president sees the pending request",
    queue.status === 200 && queue.data.total === 1,
    queue.data,
  );
  check(
    "queue shows the student's name and email",
    queue.data.requests?.[0]?.user?.name === "Smoke student1" &&
      queue.data.requests?.[0]?.user?.email === student1.email,
    queue.data.requests?.[0],
  );

  const nonOfficerApprove = await api(
    "PATCH",
    `${joinUrl}/${requestId1}/approve`,
    student2.token,
  );
  check(
    "regular student cannot approve (403)",
    nonOfficerApprove.status === 403,
    nonOfficerApprove.data,
  );

  const before = await api(
    "GET",
    `/api/organizations/${orgId}`,
    student1.token,
  );
  check(
    "member count is still 1 before approval",
    before.data.organization?.memberCount === 1,
    before.data.organization,
  );

  section("Approving");
  const approve = await api(
    "PATCH",
    `${joinUrl}/${requestId1}/approve`,
    creator.token,
  );
  check(
    "president approves (200)",
    approve.status === 200 && approve.data.request?.status === "approved",
    approve.data,
  );

  const after = await api("GET", `/api/organizations/${orgId}`, student1.token);
  check(
    "student is now a member and the count is 2",
    after.data.organization?.isMember === true &&
      after.data.organization?.memberCount === 2,
    after.data.organization,
  );

  const again = await api(
    "PATCH",
    `${joinUrl}/${requestId1}/approve`,
    creator.token,
  );
  check("approving twice is rejected (409)", again.status === 409, again.data);

  const reRequest = await api("POST", joinUrl, student1.token, {});
  check(
    "member cannot request again (400)",
    reRequest.status === 400,
    reRequest.data,
  );

  const mine1b = await api(
    "GET",
    "/api/organizations/requests/mine",
    student1.token,
  );
  check(
    "student sees the request as approved",
    mine1b.data.requests?.find((r) => r.id === requestId1)?.status ===
      "approved",
    mine1b.data,
  );

  section("Declining and cancelling");
  const sent2 = await api("POST", joinUrl, student2.token, {});
  check("second student requests (201)", sent2.status === 201, sent2.data);
  const requestId2 = sent2.data.request?.id;

  const reject = await api(
    "PATCH",
    `${joinUrl}/${requestId2}/reject`,
    creator.token,
    { reason: "Not enough openings" },
  );
  check(
    "president declines with a reason (200)",
    reject.status === 200 && reject.data.request?.status === "rejected",
    reject.data,
  );

  const mine2 = await api(
    "GET",
    "/api/organizations/requests/mine",
    student2.token,
  );
  const myReq2 = mine2.data.requests?.find((r) => r.id === requestId2);
  check(
    "student sees the decline and the reason",
    myReq2?.status === "rejected" &&
      myReq2?.decisionReason === "Not enough openings",
    myReq2,
  );

  const detail2 = await api(
    "GET",
    `/api/organizations/${orgId}`,
    student2.token,
  );
  check(
    "declined student is not a member",
    detail2.data.organization?.isMember === false,
    detail2.data.organization,
  );

  const retry = await api("POST", joinUrl, student2.token, {});
  check(
    "declined student can request again (201)",
    retry.status === 201,
    retry.data,
  );

  const cancel = await api("DELETE", `${joinUrl}/mine`, student2.token);
  check(
    "student cancels the pending request (200)",
    cancel.status === 200,
    cancel.data,
  );

  const cancelAgain = await api("DELETE", `${joinUrl}/mine`, student2.token);
  check(
    "cancelling again returns 404",
    cancelAgain.status === 404,
    cancelAgain.data,
  );

  section("Bad input and login");
  const unknown = await api(
    "PATCH",
    `${joinUrl}/000000000000000000000000/approve`,
    creator.token,
  );
  check("unknown request id returns 404", unknown.status === 404, unknown.data);

  const badReq = await api("PATCH", `${joinUrl}/123/reject`, creator.token, {});
  check("invalid request id returns 404", badReq.status === 404, badReq.data);

  const anon = await api("GET", "/api/organizations/requests/mine", null);
  check("no token returns 401", anon.status === 401, anon.data);
});
