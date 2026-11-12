const { RUN, api, check, section, makeUser, run } = require("./helpers");

run("Organizations: browse and detail", async () => {
  const creator = await makeUser("creator");
  const viewer = await makeUser("viewer");
  const admin = await makeUser("admin", { admin: true });

  const name = `Smoke Photo Club ${RUN}`;
  const search = `/api/organizations?search=${encodeURIComponent(name)}`;

  section("Pending organizations stay hidden");
  const created = await api("POST", "/api/organizations", creator.token, {
    name,
    description: "Photography meetups",
    category: "Arts",
  });
  check(
    "create returns 201 and pending",
    created.status === 201 && created.data.organization?.status === "pending",
    created.data,
  );
  const orgId = created.data.organization?.id;

  const hidden = await api("GET", search, viewer.token);
  check(
    "pending org not in the list",
    hidden.status === 200 && hidden.data.total === 0,
    hidden.data,
  );

  section("Approved organizations appear");
  const approved = await api(
    "PATCH",
    `/api/admin/organizations/${orgId}/approve`,
    admin.token,
  );
  check(
    "admin approves (200)",
    approved.status === 200 &&
      approved.data.organization?.status === "approved",
    approved.data,
  );

  const asViewer = await api("GET", search, viewer.token);
  const viewerOrg = asViewer.data.organizations?.[0];
  check(
    "approved org is in the list",
    asViewer.data.total === 1,
    asViewer.data,
  );
  check(
    "viewer: isMember false, isOfficer false",
    viewerOrg?.isMember === false && viewerOrg?.isOfficer === false,
    viewerOrg,
  );

  const asCreator = await api("GET", search, creator.token);
  const creatorOrg = asCreator.data.organizations?.[0];
  check(
    "creator: isMember true, isOfficer true",
    creatorOrg?.isMember === true && creatorOrg?.isOfficer === true,
    creatorOrg,
  );

  section("Filters");
  const arts = await api("GET", `${search}&category=arts`, viewer.token);
  check(
    "category filter is case-insensitive (arts)",
    arts.data.total === 1,
    arts.data,
  );
  const sports = await api("GET", `${search}&category=sports`, viewer.token);
  check("other category returns nothing", sports.data.total === 0, sports.data);
  const weird = await api("GET", "/api/organizations?search=(", viewer.token);
  check(
    "special characters in search do not crash (200)",
    weird.status === 200,
    weird.data,
  );
  const wildcard = await api(
    "GET",
    "/api/organizations?search=.*",
    viewer.token,
  );
  check(
    "wildcard text is not treated as a pattern",
    wildcard.status === 200 && wildcard.data.total === 0,
    wildcard.data,
  );

  section("Detail page");
  const detail = await api("GET", `/api/organizations/${orgId}`, viewer.token);
  const officer = detail.data.organization?.officers?.[0];
  check(
    "viewer can open an approved org (200)",
    detail.status === 200,
    detail.data,
  );
  check(
    "officers list shows the president",
    officer?.title === "President" && officer?.name === "Smoke creator",
    officer,
  );
  check(
    "viewer isMember is false",
    detail.data.organization?.isMember === false,
    detail.data.organization,
  );
  const badId = await api("GET", "/api/organizations/123", viewer.token);
  check("invalid id returns 404", badId.status === 404, badId.data);
  const missing = await api(
    "GET",
    "/api/organizations/000000000000000000000000",
    viewer.token,
  );
  check("unknown id returns 404", missing.status === 404, missing.data);

  section("Pending organization visibility");
  const hiddenOrg = await api("POST", "/api/organizations", creator.token, {
    name: `Smoke Hidden Club ${RUN}`,
    description: "Not approved yet",
  });
  const hiddenId = hiddenOrg.data.organization?.id;
  const v = await api("GET", `/api/organizations/${hiddenId}`, viewer.token);
  const c = await api("GET", `/api/organizations/${hiddenId}`, creator.token);
  const a = await api("GET", `/api/organizations/${hiddenId}`, admin.token);
  check("other students get 404", v.status === 404, v.data);
  check("creator can see it (200)", c.status === 200, c.data);
  check("admin can see it (200)", a.status === 200, a.data);

  section("Login required");
  const anon = await api("GET", "/api/organizations", null);
  check("no token returns 401", anon.status === 401, anon.data);
});
