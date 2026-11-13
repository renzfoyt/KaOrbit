const User = require("../models/User");
const generateToken = require("../utils/generateToken");
const { checkPassword } = require("../utils/passwordPolicy");
const { parseInterests } = require("../utils/interests");

const formatUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  program: user.program,
  yearLevel: user.yearLevel,
  interests: user.interests,
  bio: user.bio,
  role: user.role,
});

// POST /api/auth/register
exports.register = async (req, res, next) => {
  try {
    // Only these fields are accepted. "role" is never read from the request.
    const { name, email, password, program, yearLevel, interests } =
      req.body || {};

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

    const user = await User.create({
      name,
      email: cleanEmail,
      password,
      program,
      yearLevel,
      interests: cleanInterests,
    });

    res
      .status(201)
      .json({ token: generateToken(user._id), user: formatUser(user) });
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

// GET /api/auth/me
exports.getMe = async (req, res) => {
  res.json({ user: formatUser(req.user) });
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
