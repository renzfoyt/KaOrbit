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
const {
  privacyNotice,
  acceptConsent,
  exportMyData,
  deleteMyAccount,
} = require("../controllers/accountController");
const { protect, protectUnverified } = require("../middleware/authMiddleware");

const router = express.Router();

router.post("/register", register);
router.post("/login", login);
router.post("/forgot-password", forgotPassword);
router.post("/reset-password", resetPassword);
router.get("/privacy-notice", privacyNotice);

// Open to accounts that are not verified yet
router.get("/me", protectUnverified, getMe);
router.post("/verify-email", protectUnverified, verifyEmail);
router.post("/resend-verification", protectUnverified, resendVerification);
router.post("/consent", protectUnverified, acceptConsent);
router.get("/me/export", protectUnverified, exportMyData);
router.delete("/me", protectUnverified, deleteMyAccount);

// Verified accounts only
router.put("/me", protect, updateMe);
router.put("/password", protect, changePassword);

module.exports = router;
