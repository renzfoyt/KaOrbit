const mongoose = require("mongoose");
const { RUN, api, check, section, makeUser, run } = require("./helpers");
const AuditLog = require("../src/models/AuditLog");
const { audit } = require("../src/utils/audit");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const oid = () => new mongoose.Types.ObjectId();
const note = `Smoke audit ${RUN}`;

run("Audit log", async () => {
  const admin = await makeUser("admin", { admin: true });
  const admin2 = await makeUser("admin2", { admin: true });
  const student = await makeUser("student");
  const unver = await makeUser("unver", { verified: false });

  section("Recording entries (helper)");
  const orgA = oid();
  const saved = await audit({
    actor: { _id: student.id, role: "student" },
    action: "organization.approved",
    target: { kind: "organization", id: orgA },
    details: { note },
  });
  const e1 = await AuditLog.findOne({ "target.id": orgA }).lean();
  check(
    "an entry is saved with an actor object",
    saved === true && e1?.action === "organization.approved",
    e1,
  );
  check(
    "it stores the actor id, role, target, details, and time",
    String(e1?.actor) === student.id &&
      e1?.actorRole === "student" &&
      e1?.target?.kind === "organization" &&
      e1?.details?.note === note &&
      e1?.createdAt instanceof Date,
    e1,
  );
  check(
    "an entry has no updatedAt (it never changes)",
    e1 && !("updatedAt" in e1),
    e1,
  );

  const userT = oid();
  await audit({
    actor: student.id,
    action: "account.password_changed",
    target: { kind: "user", id: userT },
    details: { note },
  });
  const e2 = await AuditLog.findOne({ "target.id": userT }).lean();
  check(
    "a plain user id works as actor (no role stored)",
    String(e2?.actor) === student.id && e2?.actorRole === undefined,
    e2,
  );

  const bad = await audit({
    actor: student.id,
    action: "nonsense",
    details: { note: `${note} bad` },
  });
  check(
    "an unknown action is refused without crashing",
    bad === false &&
      (await AuditLog.countDocuments({ "details.note": `${note} bad` })) === 0,
  );
  check(
    "a missing action is refused without crashing",
    (await audit({ actor: student.id })) === false,
  );
  check(
    "an unknown target kind is refused without crashing",
    (await audit({
      actor: student.id,
      action: "circle.approved",
      target: { kind: "planet", id: oid() },
      details: { note: `${note} badkind` },
    })) === false &&
      (await AuditLog.countDocuments({ "details.note": `${note} badkind` })) ===
        0,
  );

  const orgB = oid();
  await audit({
    actor: student.id,
    action: "circle.rejected",
    target: { kind: "circle", id: orgB },
    details: {
      note,
      long: "x".repeat(400),
      count: 5,
      ok: true,
      nested: { a: 1 },
      list: [1, 2],
      "bad.key": "x",
      $bad: "x",
      nothing: null,
    },
  });
  const e3 = await AuditLog.findOne({ "target.id": orgB }).lean();
  check(
    "details keep only text, numbers, and true/false",
    JSON.stringify(Object.keys(e3?.details || {}).sort()) ===
      JSON.stringify(["count", "long", "note", "ok"]),
    e3?.details,
  );
  check(
    "long text is cut to 300 characters",
    e3?.details?.long?.length === 300,
    e3?.details?.long?.length,
  );

  const orgC = oid();
  const many = { note };
  for (let i = 0; i < 15; i++) many[`k${i}`] = "v";
  await audit({
    actor: student.id,
    action: "circle.approved",
    target: { kind: "circle", id: orgC },
    details: many,
  });
  const e4 = await AuditLog.findOne({ "target.id": orgC }).lean();
  check(
    "at most 10 detail keys are kept",
    Object.keys(e4?.details || {}).length === 10,
    Object.keys(e4?.details || {}).length,
  );

  const orgD = oid();
  await audit({
    actor: student.id,
    action: "circle.approved",
    target: { kind: "circle", id: orgD },
    details: "just some text",
  });
  const e5 = await AuditLog.findOne({ "target.id": orgD }).lean();
  check(
    "details that are not an object are dropped, the entry is still saved",
    e5?.action === "circle.approved" && e5?.details === undefined,
    e5,
  );
  check(
    "entries expire after 365 days",
    AuditLog.schema
      .indexes()
      .some(
        ([fields, opts]) =>
          fields.createdAt === 1 &&
          opts.expireAfterSeconds === 365 * 24 * 60 * 60,
      ),
  );

  section("Setting up entries for reading");
  const org2 = oid();
  const circle2 = oid();
  const ghost = oid(); // a person whose account no longer exists
  await audit({
    actor: { _id: admin.id, role: "admin" },
    action: "organization.approved",
    target: { kind: "organization", id: org2 },
    details: { note },
  });
  await sleep(10);
  await audit({
    actor: { _id: admin.id, role: "admin" },
    action: "circle.rejected",
    target: { kind: "circle", id: circle2 },
    details: { note, reason: "Too vague" },
  });
  await sleep(10);
  await audit({
    actor: { _id: admin2.id, role: "admin" },
    action: "organization.rejected",
    target: { kind: "organization", id: org2 },
    details: { note },
  });
  await sleep(10);
  await audit({
    actor: { _id: ghost, role: "student" },
    action: "account.deleted",
    target: { kind: "user", id: ghost },
    details: { note },
  });
  // An older entry, written directly so it can carry an old date
  await AuditLog.collection.insertOne({
    actor: new mongoose.Types.ObjectId(admin.id),
    actorRole: "admin",
    action: "organization.approved",
    target: { kind: "organization", id: org2 },
    details: { note },
    createdAt: new Date(Date.now() - 2 * 24 * 3600 * 1000),
  });

  const get = (qs, u = admin) =>
    api("GET", `/api/admin/audit-log${qs}`, u.token);

  section("Reading the log");
  const byAdmin = await get(`?actor=${admin.id}`);
  const acts = byAdmin.data.entries?.map((e) => e.action);
  check("an admin can read it (200)", byAdmin.status === 200, byAdmin.data);
  check(
    "filtering by actor returns that admin's three entries, newest first",
    byAdmin.data.total === 3 &&
      JSON.stringify(acts) ===
        JSON.stringify([
          "circle.rejected",
          "organization.approved",
          "organization.approved",
        ]),
    acts,
  );
  check(
    "the oldest one is last",
    new Date(byAdmin.data.entries?.[2]?.at) <
      new Date(byAdmin.data.entries?.[1]?.at),
  );
  const first = byAdmin.data.entries?.[0];
  check(
    "an entry shows the actor's name and role, and the target and details",
    first?.actor?.name === "Smoke admin" &&
      first?.actor?.role === "admin" &&
      first?.actor?.id === admin.id &&
      first?.target?.kind === "circle" &&
      first?.target?.id === String(circle2) &&
      first?.details?.reason === "Too vague",
    first,
  );
  check(
    "the other admin's entry is separate",
    (await get(`?actor=${admin2.id}`)).data.total === 1,
  );
  const ghostRes = await get(`?actor=${ghost}`);
  check(
    "a deleted account shows no name, only its id",
    ghostRes.data.total === 1 &&
      ghostRes.data.entries?.[0]?.actor?.name === null &&
      ghostRes.data.entries?.[0]?.actor?.id === String(ghost),
    ghostRes.data.entries?.[0],
  );
  check(
    "no email addresses appear in the log",
    !/@/.test(JSON.stringify(byAdmin.data) + JSON.stringify(ghostRes.data)),
  );

  section("Filters and paging");
  check(
    "filtering by action and actor (2)",
    (await get(`?action=organization.approved&actor=${admin.id}`)).data
      .total === 2,
  );
  const byTarget = await get(`?targetId=${org2}`);
  check(
    "filtering by target returns every entry about it, newest first",
    byTarget.data.total === 3 &&
      JSON.stringify(byTarget.data.entries?.map((e) => e.action)) ===
        JSON.stringify([
          "organization.rejected",
          "organization.approved",
          "organization.approved",
        ]),
    byTarget.data.entries?.map((e) => e.action),
  );
  const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  check(
    "from yesterday excludes the old entry (2)",
    (await get(`?actor=${admin.id}&from=${encodeURIComponent(dayAgo)}`)).data
      .total === 2,
  );
  check(
    "to yesterday returns only the old entry (1)",
    (await get(`?actor=${admin.id}&to=${encodeURIComponent(dayAgo)}`)).data
      .total === 1,
  );
  const today = new Date().toISOString().slice(0, 10);
  check(
    "a date-only 'to' includes the whole day (3)",
    (await get(`?actor=${admin.id}&to=${today}`)).data.total === 3,
  );
  const p2 = await get(`?actor=${admin.id}&limit=2&page=2`);
  check(
    "paging works (page 2 of size 2 holds the last entry)",
    p2.status === 200 && p2.data.entries?.length === 1 && p2.data.total === 3,
    p2.data,
  );
  check(
    "an oversized limit is capped, not an error",
    (await get("?limit=500")).status === 200,
  );
  check(
    "an unknown action is refused (400)",
    (await get("?action=nonsense")).status === 400,
  );
  check(
    "an invalid actor id is refused (400)",
    (await get("?actor=123")).status === 400,
  );
  check(
    "an invalid target id is refused (400)",
    (await get("?targetId=123")).status === 400,
  );
  check(
    "an invalid date is refused (400)",
    (await get("?from=banana")).status === 400 &&
      (await get("?to=banana")).status === 400,
  );
  check(
    "to before from is refused (400)",
    (await get("?from=2026-12-01&to=2026-11-01")).status === 400,
  );

  section("Access and tamper-proofing");
  check(
    "a student cannot read it (403)",
    (await get("", student)).status === 403,
  );
  check(
    "an unverified account cannot read it (403)",
    (await get("", unver)).status === 403,
  );
  check(
    "no token returns 401",
    (await api("GET", "/api/admin/audit-log", null)).status === 401,
  );
  check(
    "POST is not available (404)",
    (
      await api("POST", "/api/admin/audit-log", admin.token, {
        action: "organization.approved",
      })
    ).status === 404,
  );
  check(
    "PUT is not available (404)",
    (await api("PUT", "/api/admin/audit-log", admin.token, {})).status === 404,
  );
  check(
    "DELETE is not available (404)",
    (await api("DELETE", "/api/admin/audit-log", admin.token)).status === 404,
  );
  check(
    "an entry cannot be deleted by id either (404)",
    (
      await api(
        "DELETE",
        `/api/admin/audit-log/${byAdmin.data.entries?.[0]?.id}`,
        admin.token,
      )
    ).status === 404,
  );
  check(
    "the entries are all still there",
    (await get(`?actor=${admin.id}`)).data.total === 3,
  );
});
