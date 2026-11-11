const User = require("../models/User");
const generateToken = require("../utils/generateToken");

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
    const { name, email, password, program, yearLevel, interests } = req.body;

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
      interests,
    });

    res.status(201).json({ token: generateToken(user._id), user: formatUser(user) });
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
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: "Email and password are required" });
    }

    const user = await User.findOne({
      email: String(email).toLowerCase().trim(),
    }).select("+password");

    if (!user || !(await user.matchPassword(password))) {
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
