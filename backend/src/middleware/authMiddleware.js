const jwt = require("jsonwebtoken");
const User = require("../models/User");

// Blocks the request unless a valid login token is sent
exports.protect = async (req, res, next) => {
  try {
    const header = req.headers.authorization || "";

    if (!header.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Not authorized, no token" });
    }

    const token = header.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(401).json({ message: "User no longer exists" });
    }

    req.user = user;
    next();
  } catch (err) {
    console.log("AUTH ERROR:", err.name, "-", err.message);
    return res
      .status(401)
      .json({ message: "Not authorized, token invalid or expired" });
  }
};

// Limits a route to certain roles, used after protect.
// Example: authorize("officer", "admin")
exports.authorize =
  (...roles) =>
  (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res
        .status(403)
        .json({ message: "You do not have permission to do this" });
    }
    next();
  };
