const {
  RUN,
  api,
  check,
  section,
  makeUser,
  consentFields,
  run,
} = require("./helpers");

const DOMAIN = process.env.ALLOWED_EMAIL_DOMAIN;
const PASSWORD = "Smoke12345"; // what makeUser registers with
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let regCount = 0;
const register = (overrides = {}) =>
  api("POST", "/api/auth/register", null, {
    name: "Smoke Reg",
    email: `smoke.${RUN}.reg${regCount++}@${DOMAIN}`,
    password: PASSWORD,
    ...consentFields(),
    ...overrides,
  });

run("Accounts: registration rules, profile, and password", async () => {
  section("Registration: password policy");
  check(
    "too short is refused (400)",
    (await register({ password: "abc1" })).status === 400,
  );
  check(
    "no number is refused (400)",
    (await register({ password: "Abcdefghij" })).status === 400,
  );
  check(
    "no letter is refused (400)",
    (await register({ password: "12345678" })).status === 400,
  );
  check(
    "over 72 bytes is refused (400)",
    (await register({ password: "a1".repeat(37) })).status === 400,
  );
  const bad = await register({ email: `smoke.${RUN}.bad@gmail.com` });
  check(
    "a non-school email is still refused (400)",
    bad.status === 400,
    bad.data,
  );

  section("Registration: interests");
  check(
    "interests that are not a list are refused (400)",
    (await register({ interests: "coding" })).status === 400,
  );
  check(
    "interests that are not text are refused (400)",
    (await register({ interests: [1, 2] })).status === 400,
  );
  check(
    "more than 10 interests are refused (400)",
    (
      await register({
        interests: Array.from({ length: 11 }, (_, i) => `topic${i}`),
      })
    ).status === 400,
  );
  const good = await register({ interests: ["  Coding ", "CODING", "Music"] });
  check(
    "a good registration works (201)",
    good.status === 201 && !!good.data.token,
    good.data,
  );
  check(
    "interests are cleaned: lowercase and no duplicates",
    JSON.stringify(good.data.user?.interests) ===
      JSON.stringify(["coding", "music"]),
    good.data.user?.interests,
  );

  const student = await makeUser("student");
  const other = await makeUser("other");
  const me = (token) => api("GET", "/api/auth/me", token);
  const update = (payload, token = student.token) =>
    api("PUT", "/api/auth/me", token, payload);

  section("Profile: updating");
  check(
    "no token returns 401",
    (await api("PUT", "/api/auth/me", null, { bio: "x" })).status === 401,
  );
  const full = await update({
    name: "  New Name  ",
    program: "BSIT",
    yearLevel: 3,
    interests: ["Photography", "gaming", "photography"],
    bio: "Hello there",
  });
  const u = full.data.user;
  check(
    "all fields update (200, name trimmed, interests cleaned)",
    full.status === 200 &&
      u?.name === "New Name" &&
      u?.program === "BSIT" &&
      u?.yearLevel === 3 &&
      u?.bio === "Hello there" &&
      JSON.stringify(u?.interests) ===
        JSON.stringify(["photography", "gaming"]),
    full.data,
  );
  const persisted = (await me(student.token)).data.user;
  check(
    "the changes are saved",
    persisted?.name === "New Name" &&
      persisted?.yearLevel === 3 &&
      persisted?.interests?.length === 2,
    persisted,
  );
  const partial = await update({ bio: "Only the bio changed" });
  check(
    "a partial update keeps the other fields",
    partial.status === 200 &&
      partial.data.user?.name === "New Name" &&
      partial.data.user?.program === "BSIT" &&
      partial.data.user?.bio === "Only the bio changed",
    partial.data,
  );
  check(
    "an empty body changes nothing (200)",
    (await update({})).status === 200,
  );

  section("Profile: validation");
  check(
    "empty name is refused (400)",
    (await update({ name: "   " })).status === 400,
  );
  check(
    "name over 80 characters is refused (400)",
    (await update({ name: "x".repeat(81) })).status === 400,
  );
  check(
    "name that is not text is refused (400)",
    (await update({ name: 123 })).status === 400,
  );
  check(
    "program that is not text is refused (400)",
    (await update({ program: 5 })).status === 400,
  );
  check(
    "program over 40 characters is refused (400)",
    (await update({ program: "x".repeat(41) })).status === 400,
  );
  check(
    "year level 0 is refused (400)",
    (await update({ yearLevel: 0 })).status === 400,
  );
  check(
    "year level 7 is refused (400)",
    (await update({ yearLevel: 7 })).status === 400,
  );
  check(
    "year level 2.5 is refused (400)",
    (await update({ yearLevel: 2.5 })).status === 400,
  );
  check(
    'year level "3" as text is refused (400)',
    (await update({ yearLevel: "3" })).status === 400,
  );
  check(
    "interests that are not a list are refused (400)",
    (await update({ interests: "coding" })).status === 400,
  );
  check(
    "11 interests are refused (400)",
    (
      await update({
        interests: Array.from({ length: 11 }, (_, i) => `topic${i}`),
      })
    ).status === 400,
  );
  check(
    "an interest over 30 characters is refused (400)",
    (await update({ interests: ["x".repeat(31)] })).status === 400,
  );
  check(
    "bio over 280 characters is refused (400)",
    (await update({ bio: "x".repeat(281) })).status === 400,
  );
  check(
    "bio that is not text is refused (400)",
    (await update({ bio: 42 })).status === 400,
  );
  const cleared = await update({ yearLevel: null });
  check(
    "year level can be cleared with null (200)",
    cleared.status === 200 &&
      (await me(student.token)).data.user?.yearLevel === undefined,
    cleared.data,
  );
  const interestsCleared = await update({ interests: [] });
  check(
    "interests can be emptied (200)",
    interestsCleared.status === 200 &&
      interestsCleared.data.user?.interests?.length === 0,
    interestsCleared.data,
  );

  section("Profile: protected fields");
  const sneaky = await update({ email: `hacker@${DOMAIN}`, role: "admin" });
  check(
    "sending email and role is ignored (200)",
    sneaky.status === 200,
    sneaky.data,
  );
  const after = (await me(student.token)).data.user;
  check("email did not change", after?.email === student.email, after?.email);
  check("role is still student", after?.role === "student", after?.role);
  check(
    "an admin route still refuses this user (403)",
    (await api("GET", "/api/admin/circles", student.token)).status === 403,
  );

  section("Password: validation");
  const change = (payload, token = student.token) =>
    api("PUT", "/api/auth/password", token, payload);
  check(
    "no token returns 401",
    (
      await api("PUT", "/api/auth/password", null, {
        currentPassword: PASSWORD,
        newPassword: "Another123",
      })
    ).status === 401,
  );
  check(
    "missing fields are refused (400)",
    (await change({ currentPassword: PASSWORD })).status === 400,
  );
  check(
    "fields that are not text are refused (400)",
    (await change({ currentPassword: PASSWORD, newPassword: { $gt: "" } }))
      .status === 400,
  );
  check(
    "wrong current password is refused (400)",
    (
      await change({
        currentPassword: "WrongPass999",
        newPassword: "Another123",
      })
    ).status === 400,
  );
  check(
    "weak new password is refused (400)",
    (await change({ currentPassword: PASSWORD, newPassword: "short1" }))
      .status === 400,
  );
  check(
    "new password without a number is refused (400)",
    (await change({ currentPassword: PASSWORD, newPassword: "Abcdefghij" }))
      .status === 400,
  );
  check(
    "new password the same as the old one is refused (400)",
    (await change({ currentPassword: PASSWORD, newPassword: PASSWORD }))
      .status === 400,
  );

  section("Password: changing it");
  const NEW_PASSWORD = "Newpass2345";
  const session2 = await api("POST", "/api/auth/login", null, {
    email: student.email,
    password: PASSWORD,
  });
  check(
    "a second device is logged in",
    session2.status === 200 && !!session2.data.token,
    session2.data,
  );
  await sleep(1100); // tokens are timestamped in whole seconds
  const changed = await change({
    currentPassword: PASSWORD,
    newPassword: NEW_PASSWORD,
  });
  check(
    "password changes (200) and a new token is returned",
    changed.status === 200 && !!changed.data.token,
    changed.data,
  );
  const oldToken = await me(student.token);
  check(
    "the old token stops working (401)",
    oldToken.status === 401 &&
      /log in again/i.test(oldToken.data.message || ""),
    oldToken.data,
  );
  check(
    "the other device is logged out too (401)",
    (await me(session2.data.token)).status === 401,
  );
  check(
    "the new token works (200)",
    (await me(changed.data.token)).status === 200,
  );
  check(
    "login with the old password fails (401)",
    (
      await api("POST", "/api/auth/login", null, {
        email: student.email,
        password: PASSWORD,
      })
    ).status === 401,
  );
  const relogin = await api("POST", "/api/auth/login", null, {
    email: student.email,
    password: NEW_PASSWORD,
  });
  check(
    "login with the new password works (200)",
    relogin.status === 200 && !!relogin.data.token,
    relogin.data,
  );
  check(
    "the new login token works (200)",
    (await me(relogin.data.token)).status === 200,
  );
  check(
    "another student's session is unaffected (200)",
    (await me(other.token)).status === 200,
  );
  check(
    "the profile changes survived the password change",
    (await me(relogin.data.token)).data.user?.program === "BSIT",
  );
});
