const {
  RUN,
  api,
  check,
  section,
  makeUser,
  consentFields,
  run,
} = require("./helpers");
const User = require("../src/models/User");
const { hashCode, issueCode, checkCode } = require("../src/utils/codes");
const { mailMode } = require("../src/utils/mailer");

const DOMAIN = process.env.ALLOWED_EMAIL_DOMAIN;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ago = (ms) => new Date(Date.now() - ms);
const doc = (id, field) => User.findById(id).select(`+${field}`).lean();

// Writes a known code straight into the database (the real code only goes to email)
const setCode = (userId, field, purpose, code, extra = {}) =>
  User.updateOne(
    { _id: userId },
    {
      $set: {
        [field]: {
          hash: hashCode(purpose, userId, code),
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
          attempts: 0,
          lastSentAt: ago(120000),
          windowStart: new Date(),
          sentCount: 1,
          ...extra,
        },
      },
    },
  );

run("Accounts: email verification and password reset", async () => {
  section("Code helper (no server needed)");
  const f1 = { _id: "507f1f77bcf86cd799439011" };
  const first = issueCode(f1, "emailCode", "email");
  check("issues a 6-digit code", first.ok && /^\d{6}$/.test(first.code), first);
  check(
    "stores a hash, never the code itself",
    f1.emailCode.hash.length === 64 &&
      !Object.values(f1.emailCode).includes(first.code),
    f1.emailCode,
  );
  const again = issueCode(f1, "emailCode", "email");
  check(
    "a second code within a minute is refused",
    !again.ok &&
      again.reason === "cooldown" &&
      again.retryAfterSeconds >= 1 &&
      again.retryAfterSeconds <= 60,
    again,
  );
  const later = issueCode(f1, "emailCode", "email", Date.now() + 61000);
  check(
    "after a minute a new code is allowed",
    later.ok && f1.emailCode.sentCount === 2,
    later,
  );
  const f2 = {
    _id: "507f1f77bcf86cd799439012",
    emailCode: {
      hash: "x",
      expiresAt: new Date(),
      attempts: 0,
      lastSentAt: ago(120000),
      windowStart: new Date(),
      sentCount: 5,
    },
  };
  const capped = issueCode(f2, "emailCode", "email");
  check(
    "six codes in an hour are refused",
    !capped.ok && capped.reason === "limit" && capped.retryAfterSeconds > 0,
    capped,
  );
  const f3 = {
    _id: "507f1f77bcf86cd799439013",
    emailCode: {
      hash: "x",
      expiresAt: new Date(),
      attempts: 0,
      lastSentAt: ago(2 * 3600000),
      windowStart: ago(2 * 3600000),
      sentCount: 5,
    },
  };
  const rolled = issueCode(f3, "emailCode", "email");
  check(
    "the hourly count resets after an hour",
    rolled.ok && f3.emailCode.sentCount === 1,
    f3.emailCode,
  );
  const f4 = { _id: "507f1f77bcf86cd799439014" };
  const real = issueCode(f4, "emailCode", "email");
  check(
    "a wrong code is refused and counted",
    checkCode(
      f4,
      "emailCode",
      "email",
      real.code === "000000" ? "000001" : "000000",
    ).reason === "wrong" && f4.emailCode.attempts === 1,
  );
  check(
    "the right code is accepted",
    checkCode(f4, "emailCode", "email", real.code).ok === true,
  );
  check(
    "the same code used for another purpose fails",
    checkCode(f4, "emailCode", "reset", real.code).ok === false,
  );
  check(
    "an expired code is refused",
    checkCode(f4, "emailCode", "email", real.code, Date.now() + 16 * 60000)
      .reason === "expired",
  );
  f4.emailCode.attempts = 5;
  check(
    "after five wrong attempts even the right code is refused",
    checkCode(f4, "emailCode", "email", real.code).reason === "locked",
  );
  check(
    "a user with no code gets 'none'",
    checkCode({ _id: "x" }, "emailCode", "email", "123456").reason === "none",
  );
  check("mail mode is log during tests", mailMode() === "log", mailMode());

  section("Registration and the verified-only wall");
  const reg = await api("POST", "/api/auth/register", null, {
    name: "Smoke Reg",
    email: `smoke.${RUN}.reg@${DOMAIN}`,
    password: "Smoke12345",
    ...consentFields(),
  });
  check(
    "registering reports the email as sent and the account as unverified",
    reg.status === 201 &&
      reg.data.verificationEmailSent === true &&
      reg.data.user?.emailVerified === false,
    reg.data,
  );
  const regDoc = await doc(reg.data.user?.id, "emailCode");
  const ttl = regDoc?.emailCode?.expiresAt - Date.now();
  check(
    "a hashed code is stored with a 15-minute expiry",
    regDoc?.emailCode?.hash?.length === 64 &&
      ttl > 14 * 60000 &&
      ttl <= 15 * 60000 + 5000,
    regDoc?.emailCode,
  );

  const unverified = await makeUser("unverified", { verified: false });
  const verified = await makeUser("verified");
  const me = await api("GET", "/api/auth/me", unverified.token);
  check(
    "an unverified account can still read its own profile",
    me.status === 200 && me.data.user?.emailVerified === false,
    me.data,
  );
  const blocked = [
    ["GET", "/api/circles"],
    ["POST", "/api/circles"],
    ["GET", "/api/organizations"],
    ["GET", "/api/organizations/events/upcoming"],
    ["GET", "/api/admin/circles"],
    ["PUT", "/api/auth/me"],
    ["PUT", "/api/auth/password"],
  ];
  for (const [method, path] of blocked) {
    const r = await api(method, path, unverified.token, {});
    check(
      `unverified: ${method} ${path} is blocked (403 EMAIL_NOT_VERIFIED)`,
      r.status === 403 && r.data.code === "EMAIL_NOT_VERIFIED",
      r.data,
    );
  }
  check(
    "a verified account can use the app (200)",
    (await api("GET", "/api/circles", verified.token)).status === 200,
  );

  section("Verifying the email");
  const verify = (token, code) =>
    api("POST", "/api/auth/verify-email", token, { code });
  const resend = (token) =>
    api("POST", "/api/auth/resend-verification", token, {});
  const uid = unverified.id;

  const cool = await resend(unverified.token);
  check(
    "resending right after sign-up is refused (429, wait time given)",
    cool.status === 429 && cool.data.retryAfterSeconds > 0,
    cool.data,
  );
  check(
    "verify needs login (401)",
    (await api("POST", "/api/auth/verify-email", null, { code: "123456" }))
      .status === 401,
  );
  check(
    "resend needs login (401)",
    (await api("POST", "/api/auth/resend-verification", null, {})).status ===
      401,
  );
  for (const bad of [undefined, "abc", "12345", "1234567", {}, ["123456"]]) {
    check(
      `a bad code format is refused (400): ${JSON.stringify(bad)}`,
      (await verify(unverified.token, bad)).status === 400,
    );
  }

  await setCode(uid, "emailCode", "email", "123456");
  const wrong1 = await verify(unverified.token, "111111");
  check(
    "a wrong code is refused and says how many attempts remain (4)",
    wrong1.status === 400 && /4 attempt/.test(wrong1.data.message || ""),
    wrong1.data,
  );
  check(
    "the attempt was counted",
    (await doc(uid, "emailCode")).emailCode?.attempts === 1,
  );
  let last;
  for (let i = 0; i < 4; i++) last = await verify(unverified.token, "111111");
  check(
    "the fifth wrong attempt asks for a new code",
    last.status === 400 && /new code/i.test(last.data.message || ""),
    last.data,
  );
  const lockedTry = await verify(unverified.token, "123456");
  check(
    "after five wrong attempts even the right code is refused",
    lockedTry.status === 400 && /Too many/.test(lockedTry.data.message || ""),
    lockedTry.data,
  );

  const resent = await resend(unverified.token);
  check(
    "a new code can be requested after the cooldown (200)",
    resent.status === 200 && resent.data.sent === true,
    resent.data,
  );
  check(
    "the new code starts with zero attempts",
    (await doc(uid, "emailCode")).emailCode?.attempts === 0,
  );
  check(
    "the old code stops working (400)",
    (await verify(unverified.token, "123456")).status === 400,
  );

  await setCode(uid, "emailCode", "email", "123456", { expiresAt: ago(1000) });
  const expired = await verify(unverified.token, "123456");
  check(
    "an expired code is refused",
    expired.status === 400 && /expired/.test(expired.data.message || ""),
    expired.data,
  );

  await User.updateOne({ _id: uid }, { $unset: { emailCode: 1 } });
  const none = await verify(unverified.token, "123456");
  check(
    "with no code requested the answer says so (400)",
    none.status === 400 && /No code/.test(none.data.message || ""),
    none.data,
  );

  await setCode(uid, "emailCode", "email", "123456");
  const ok = await verify(unverified.token, "123456");
  check(
    "the right code verifies the email (200)",
    ok.status === 200 && ok.data.user?.emailVerified === true,
    ok.data,
  );
  check(
    "the used code is cleared",
    (await doc(uid, "emailCode")).emailCode?.hash === undefined,
  );
  check(
    "the same login now works on the app (200)",
    (await api("GET", "/api/circles", unverified.token)).status === 200,
  );
  const already = await verify(unverified.token, "999999");
  check(
    "verifying again says already verified (200)",
    already.status === 200 && /already/.test(already.data.message || ""),
    already.data,
  );
  check(
    "resending when verified is refused (400)",
    (await resend(unverified.token)).status === 400,
  );

  const limited = await makeUser("limited", { verified: false });
  await setCode(limited.id, "emailCode", "email", "123456", { sentCount: 5 });
  const hourCap = await resend(limited.token);
  check(
    "a sixth code within an hour is refused (429)",
    hourCap.status === 429 &&
      hourCap.data.retryAfterSeconds > 0 &&
      hourCap.data.retryAfterSeconds <= 3600,
    hourCap.data,
  );

  section("Forgot password");
  const forgot = (email) =>
    api("POST", "/api/auth/forgot-password", null, { email });
  const resetUser = await makeUser("reset", { verified: false });
  const bystander = await makeUser("bystander");

  const unknown = await forgot(`smoke.${RUN}.nobody@${DOMAIN}`);
  const known = await forgot(resetUser.email);
  check(
    "an unknown email gets a normal answer (200)",
    unknown.status === 200,
    unknown.data,
  );
  check(
    "a known email gets the same answer",
    known.status === 200 && known.data.message === unknown.data.message,
    [known.data, unknown.data],
  );
  check(
    "a missing email is refused (400)",
    (await forgot(undefined)).status === 400,
  );
  check(
    "an email that is not text is refused (400)",
    (await forgot({ $gt: "" })).status === 400 &&
      (await forgot(12345)).status === 400,
  );
  const issuedDoc = (await doc(resetUser.id, "resetCode")).resetCode;
  check(
    "a hashed reset code was stored for the known email",
    issuedDoc?.hash?.length === 64 && issuedDoc?.sentCount === 1,
    issuedDoc,
  );
  const noMail = await User.findOne({ email: `smoke.${RUN}.nobody@${DOMAIN}` });
  check("no account was created for the unknown email", noMail === null);
  const second = await forgot(resetUser.email);
  check(
    "asking again right away looks the same but sends nothing new",
    second.status === 200 &&
      second.data.message === known.data.message &&
      (await doc(resetUser.id, "resetCode")).resetCode?.sentCount === 1,
  );

  section("Resetting the password");
  const reset = (payload) =>
    api("POST", "/api/auth/reset-password", null, payload);
  const NEW_PASSWORD = "Resetpass123";
  await setCode(resetUser.id, "resetCode", "reset", "654321");
  const good = {
    email: resetUser.email,
    code: "654321",
    newPassword: NEW_PASSWORD,
  };

  check(
    "missing fields are refused (400)",
    (await reset({ email: resetUser.email })).status === 400,
  );
  check(
    "a code that is not 6 digits is refused (400)",
    (await reset({ ...good, code: "abc" })).status === 400,
  );
  check(
    "a newPassword that is not text is refused (400)",
    (await reset({ ...good, newPassword: { $gt: "" } })).status === 400,
  );
  const weak = await reset({ ...good, newPassword: "short1" });
  check("a weak password is refused (400)", weak.status === 400, weak.data);
  check(
    "a weak password does not use up a code attempt",
    (await doc(resetUser.id, "resetCode")).resetCode?.attempts === 0,
  );

  const wrongCode = await reset({ ...good, code: "111111" });
  const noUser = await reset({
    ...good,
    email: `smoke.${RUN}.nobody@${DOMAIN}`,
  });
  check(
    "a wrong code is refused (400)",
    wrongCode.status === 400,
    wrongCode.data,
  );
  check(
    "an unknown email gets exactly the same message",
    noUser.status === 400 && noUser.data.message === wrongCode.data.message,
    [noUser.data, wrongCode.data],
  );
  check(
    "the wrong guess was counted",
    (await doc(resetUser.id, "resetCode")).resetCode?.attempts === 1,
  );
  const samePassword = await reset({ ...good, newPassword: "Smoke12345" });
  check(
    "the same password as now is refused (400)",
    samePassword.status === 400,
    samePassword.data,
  );
  check(
    "and the code is still usable",
    (await doc(resetUser.id, "resetCode")).resetCode?.hash?.length === 64,
  );

  await sleep(1100); // tokens are timestamped in whole seconds
  const done = await reset(good);
  check(
    "the right code resets the password (200)",
    done.status === 200,
    done.data,
  );
  check(
    "the code cannot be used twice (400)",
    (await reset(good)).status === 400,
  );
  check(
    "login with the old password fails (401)",
    (
      await api("POST", "/api/auth/login", null, {
        email: resetUser.email,
        password: "Smoke12345",
      })
    ).status === 401,
  );
  const relogin = await api("POST", "/api/auth/login", null, {
    email: resetUser.email,
    password: NEW_PASSWORD,
  });
  check(
    "login with the new password works (200)",
    relogin.status === 200 && !!relogin.data.token,
    relogin.data,
  );
  check(
    "the old login token stops working (401)",
    (await api("GET", "/api/auth/me", resetUser.token)).status === 401,
  );
  check(
    "resetting verified the previously unverified email",
    relogin.data.user?.emailVerified === true &&
      (await api("GET", "/api/circles", relogin.data.token)).status === 200,
    relogin.data.user,
  );
  check(
    "another student's session is unaffected (200)",
    (await api("GET", "/api/auth/me", bystander.token)).status === 200,
  );

  section("Reset code limits");
  const lockUser = await makeUser("locked");
  await setCode(lockUser.id, "resetCode", "reset", "222222");
  const lockBody = { email: lockUser.email, newPassword: "Lockedpass123" };
  for (let i = 0; i < 5; i++) await reset({ ...lockBody, code: "111111" });
  const afterLock = await reset({ ...lockBody, code: "222222" });
  check(
    "after five wrong guesses the right code is refused (400)",
    afterLock.status === 400,
    afterLock.data,
  );
  check(
    "the password did not change",
    (
      await api("POST", "/api/auth/login", null, {
        email: lockUser.email,
        password: "Smoke12345",
      })
    ).status === 200,
  );

  const expUser = await makeUser("expired");
  await setCode(expUser.id, "resetCode", "reset", "333333", {
    expiresAt: ago(1000),
  });
  check(
    "an expired reset code is refused (400)",
    (
      await reset({
        email: expUser.email,
        code: "333333",
        newPassword: "Expiredpass123",
      })
    ).status === 400,
  );
});
