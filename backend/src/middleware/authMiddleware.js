const jwt = require("jsonwebtoken");
const User = require("../models/User");

// Builds a login check. requireVerified: also block accounts whose email is unverified.
const guard = (requireVerified) => async (req, res, next) => {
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

    // A password change logs out every older session
    if (
      user.passwordChangedAt &&
      decoded.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)
    ) {
      return res
        .status(401)
        .json({ message: "Password was changed, please log in again" });
    }

    if (requireVerified && !user.emailVerified) {
      return res.status(403).json({
        message: "Please verify your email to continue",
        code: "EMAIL_NOT_VERIFIED",
      });
    }

    req.user = user;
    next();
  } catch (err) {
    return res
      .status(401)
      .json({ message: "Not authorized, token invalid or expired" });
  }
};

// Blocks the request unless a valid login token is sent and the email is verified
exports.protect = guard(true);

// Same, but lets unverified accounts through (only for /me, verify, and resend)
exports.protectUnverified = guard(false);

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
