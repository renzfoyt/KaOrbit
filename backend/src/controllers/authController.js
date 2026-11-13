const User = require("../models/User");
const generateToken = require("../utils/generateToken");
const { checkPassword } = require("../utils/passwordPolicy");
const { parseInterests } = require("../utils/interests");
const { sendMail } = require("../utils/mailer");
const { issueCode, checkCode, MAX_ATTEMPTS } = require("../utils/codes");
const { currentVersion } = require("../utils/privacyNotice");

const formatUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  program: user.program,
  yearLevel: user.yearLevel,
  interests: user.interests,
  bio: user.bio,
  role: user.role,
  emailVerified: user.emailVerified === true,
  consent:
    user.consent && user.consent.version
      ? { version: user.consent.version, acceptedAt: user.consent.acceptedAt }
      : null,
  consentCurrent: !!(user.consent && user.consent.version === currentVersion()),
});

const sendVerificationEmail = (user, code) =>
  sendMail({
    to: user.email,
    subject: "Your KaOrbit verification code",
    text:
      `Hi ${String(user.name).split(" ")[0]},\n\n` +
      `Your KaOrbit verification code is ${code}.\n` +
      `It expires in 15 minutes.\n\n` +
      `If you did not create a KaOrbit account, you can ignore this email.`,
  });

const sendResetEmail = (user, code) =>
  sendMail({
    to: user.email,
    subject: "Your KaOrbit password reset code",
    text:
      `Your KaOrbit password reset code is ${code}.\n` +
      `It expires in 15 minutes.\n\n` +
      `If you did not ask to reset your password, you can ignore this email. ` +
      `Your password has not been changed.`,
  });

const SIX_DIGITS = /^\d{6}$/;

const verifyFailMessage = (result) => {
  if (result.reason === "expired") {
    return "This code has expired. Request a new one.";
  }
  if (result.reason === "locked") {
    return "Too many wrong attempts. Request a new code.";
  }
  if (result.reason === "none") {
    return "No code was requested. Request a new one.";
  }
  return result.attemptsLeft > 0
    ? `That code is not correct. ${result.attemptsLeft} attempt(s) left.`
    : "That code is not correct. Request a new code.";
};

const RESET_FAILED = "That code is invalid or has expired. Request a new one.";

// POST /api/auth/register
exports.register = async (req, res, next) => {
  try {
    // Only these fields are accepted. "role" is never read from the request.
    const {
      name,
      email,
      password,
      program,
      yearLevel,
      interests,
      acceptPrivacyNotice,
      privacyNoticeVersion,
    } = req.body || {};

    if (!name || !email || !password) {
      return res
        .status(400)
        .json({ message: "Name, email, and password are required" });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const domain = process.env.ALLOWED_EMAIL_DOMAIN;

    if (!cleanEmail.endsWith(`@${domain}`)) {
      return res
        .status(400)
        .json({ message: `Only @${domain} email addresses can register` });
    }

    const passwordProblem = checkPassword(password);
    if (passwordProblem) {
      return res.status(400).json({ message: passwordProblem });
    }

    if (acceptPrivacyNotice !== true) {
      return res
        .status(400)
        .json({ message: "You must accept the privacy notice to register" });
    }
    if (privacyNoticeVersion !== currentVersion()) {
      return res.status(400).json({
        message:
          "The privacy notice has changed. Please review the current version and accept it again.",
      });
    }

    let cleanInterests;
    if (interests !== undefined) {
      const parsed = parseInterests(interests);
      if (!parsed.ok) return res.status(400).json({ message: parsed.error });
      cleanInterests = parsed.value;
    }

    const exists = await User.findOne({ email: cleanEmail });
    if (exists) {
      return res.status(409).json({ message: "Email is already registered" });
    }

    const user = new User({
      name,
      email: cleanEmail,
      password,
      program,
      yearLevel,
      interests: cleanInterests,
      consent: { version: privacyNoticeVersion, acceptedAt: new Date() },
    });
    const issued = issueCode(user, "emailCode", "email");
    await user.save();

    const mail = await sendVerificationEmail(user, issued.code);

    res.status(201).json({
      token: generateToken(user._id),
      user: formatUser(user),
      verificationEmailSent: mail.ok,
    });
  } catch (err) {
    if (err.name === "ValidationError") {
      const message = Object.values(err.errors)
        .map((e) => e.message)
        .join(", ");
      return res.status(400).json({ message });
    }
    next(err);
  }
};

// POST /api/auth/login
exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body || {};

    if (!email || !password) {
      return res
        .status(400)
        .json({ message: "Email and password are required" });
    }

    const user = await User.findOne({
      email: String(email).toLowerCase().trim(),
    }).select("+password");

    if (!user || !(await user.matchPassword(String(password)))) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    res.json({ token: generateToken(user._id), user: formatUser(user) });
  } catch (err) {
    next(err);
  }
};

// GET /api/auth/me (also works for accounts that are not verified yet)
exports.getMe = async (req, res) => {
  res.json({ user: formatUser(req.user) });
};

// POST /api/auth/verify-email  body: { "code": "123456" }
exports.verifyEmail = async (req, res, next) => {
  try {
    const code = String((req.body || {}).code ?? "").trim();
    if (!SIX_DIGITS.test(code)) {
      return res.status(400).json({ message: "Enter the 6-digit code" });
    }

    const user = await User.findById(req.user._id).select("+emailCode");

    if (user.emailVerified) {
      return res.json({
        message: "Your email is already verified",
        user: formatUser(user),
      });
    }

    const result = checkCode(user, "emailCode", "email", code);
    if (!result.ok) {
      if (result.reason === "wrong") await user.save(); // keeps the attempt count
      return res.status(400).json({ message: verifyFailMessage(result) });
    }

    user.emailVerified = true;
    user.emailVerifiedAt = new Date();
    user.emailCode = undefined;
    await user.save();

    res.json({ message: "Email verified", user: formatUser(user) });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/resend-verification
exports.resendVerification = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select("+emailCode");

    if (user.emailVerified) {
      return res
        .status(400)
        .json({ message: "Your email is already verified" });
    }

    const issued = issueCode(user, "emailCode", "email");
    if (!issued.ok) {
      return res.status(429).json({
        message:
          issued.reason === "cooldown"
            ? `Please wait ${issued.retryAfterSeconds} seconds before requesting another code`
            : "Too many codes requested. Please try again later.",
        retryAfterSeconds: issued.retryAfterSeconds,
      });
    }
    await user.save();

    const mail = await sendVerificationEmail(user, issued.code);
    if (!mail.ok) {
      return res.status(503).json({
        message:
          "We could not send the email right now. Try again in a minute.",
      });
    }

    res.json({ message: "A new code was sent to your email", sent: true });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/forgot-password  body: { "email": "..." }
// Answers the same way whether or not the email has an account.
exports.forgotPassword = async (req, res, next) => {
  try {
    const email = (req.body || {}).email;
    if (typeof email !== "string" || !email.trim()) {
      return res.status(400).json({ message: "Email is required" });
    }

    const user = await User.findOne({
      email: email.toLowerCase().trim(),
    }).select("+resetCode");

    if (user) {
      const issued = issueCode(user, "resetCode", "reset");
      if (issued.ok) {
        await user.save();
        await sendResetEmail(user, issued.code);
      }
    }

    res.json({
      message:
        "If that email has an account, we sent a reset code. It expires in 15 minutes.",
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/reset-password  body: { "email", "code", "newPassword" }
exports.resetPassword = async (req, res, next) => {
  try {
    const { email, code, newPassword } = req.body || {};

    if (
      typeof email !== "string" ||
      !email.trim() ||
      typeof newPassword !== "string" ||
      !newPassword
    ) {
      return res
        .status(400)
        .json({ message: "Email, code, and new password are required" });
    }
    if (!SIX_DIGITS.test(String(code ?? "").trim())) {
      return res.status(400).json({ message: "Enter the 6-digit code" });
    }

    // Checked first so a weak password does not use up a code attempt
    const problem = checkPassword(newPassword);
    if (problem) return res.status(400).json({ message: problem });

    const user = await User.findOne({
      email: email.toLowerCase().trim(),
    }).select("+password +resetCode");

    // Every failure gets the same answer, so nobody can probe which emails exist
    if (!user) return res.status(400).json({ message: RESET_FAILED });

    const result = checkCode(user, "resetCode", "reset", String(code).trim());
    if (!result.ok) {
      if (result.reason === "wrong") await user.save(); // keeps the attempt count
      return res.status(400).json({ message: RESET_FAILED });
    }

    if (await user.matchPassword(newPassword)) {
      return res.status(400).json({
        message: "Choose a password different from your current one",
      });
    }

    user.password = newPassword; // hashed by the model before saving
    user.passwordChangedAt = new Date(); // logs out every device
    user.resetCode = undefined;
    if (!user.emailVerified) {
      // They just proved they can read this inbox
      user.emailVerified = true;
      user.emailVerifiedAt = new Date();
      user.emailCode = undefined;
    }
    await user.save();

    res.json({
      message: "Password reset. Please log in with your new password.",
    });
  } catch (err) {
    next(err);
  }
};

// PUT /api/auth/me  body: any of { name, program, yearLevel, interests, bio }
// Email and role cannot be changed here.
exports.updateMe = async (req, res, next) => {
  try {
    const { name, program, yearLevel, interests, bio } = req.body || {};
    const user = req.user;

    if (name !== undefined) {
      const clean = typeof name === "string" ? name.trim() : "";
      if (!clean) {
        return res.status(400).json({ message: "Name cannot be empty" });
      }
      if (clean.length > 80) {
        return res
          .status(400)
          .json({ message: "Name must be 80 characters or fewer" });
      }
      user.name = clean;
    }

    if (program !== undefined) {
      if (typeof program !== "string") {
        return res.status(400).json({ message: "Program must be text" });
      }
      const clean = program.trim();
      if (clean.length > 40) {
        return res
          .status(400)
          .json({ message: "Program must be 40 characters or fewer" });
      }
      user.program = clean;
    }

    if (yearLevel !== undefined) {
      if (yearLevel === null) {
        user.yearLevel = undefined; // clears it
      } else if (
        !Number.isInteger(yearLevel) ||
        yearLevel < 1 ||
        yearLevel > 6
      ) {
        return res
          .status(400)
          .json({ message: "Year level must be a whole number from 1 to 6" });
      } else {
        user.yearLevel = yearLevel;
      }
    }

    if (interests !== undefined) {
      const parsed = parseInterests(interests);
      if (!parsed.ok) return res.status(400).json({ message: parsed.error });
      user.interests = parsed.value;
    }

    if (bio !== undefined) {
      if (typeof bio !== "string") {
        return res.status(400).json({ message: "Bio must be text" });
      }
      const clean = bio.trim();
      if (clean.length > 280) {
        return res
          .status(400)
          .json({ message: "Bio must be 280 characters or fewer" });
      }
      user.bio = clean;
    }

    await user.save();
    res.json({ message: "Profile updated", user: formatUser(user) });
  } catch (err) {
    if (err.name === "ValidationError") {
      const message = Object.values(err.errors)
        .map((e) => e.message)
        .join(", ");
      return res.status(400).json({ message });
    }
    next(err);
  }
};

// PUT /api/auth/password  body: { currentPassword, newPassword }
exports.changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};

    if (
      typeof currentPassword !== "string" ||
      !currentPassword ||
      typeof newPassword !== "string" ||
      !newPassword
    ) {
      return res.status(400).json({
        message: "Current password and new password are required",
      });
    }

    const user = await User.findById(req.user._id).select("+password");
    if (!(await user.matchPassword(currentPassword))) {
      return res.status(400).json({ message: "Current password is incorrect" });
    }

    const problem = checkPassword(newPassword);
    if (problem) return res.status(400).json({ message: problem });

    if (newPassword === currentPassword) {
      return res.status(400).json({
        message: "Choose a password different from your current one",
      });
    }

    user.password = newPassword; // hashed by the model before saving
    user.passwordChangedAt = new Date();
    await user.save();

    res.json({
      message: "Password changed. Other devices have been logged out.",
      token: generateToken(user._id), // keeps this device logged in
    });
  } catch (err) {
    next(err);
  }
};
