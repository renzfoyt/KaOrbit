const express = require("express");
const {
  register,
  login,
  getMe,
  updateMe,
  changePassword,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
} = require("../controllers/authController");
const { protect, protectUnverified } = require("../middleware/authMiddleware");

const router = express.Router();

router.post("/register", register);
router.post("/login", login);
router.post("/forgot-password", forgotPassword);
router.post("/reset-password", resetPassword);

// Open to accounts that are not verified yet
router.get("/me", protectUnverified, getMe);
router.post("/verify-email", protectUnverified, verifyEmail);
router.post("/resend-verification", protectUnverified, resendVerification);

// Verified accounts only
router.put("/me", protect, updateMe);
router.put("/password", protect, changePassword);

module.exports = router;
