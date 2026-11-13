const express = require("express");
const {
  listOrganizations,
  approveOrganization,
  rejectOrganization,
  listCircles,
  approveCircle,
  rejectCircle,
} = require("../controllers/adminController");
const { adminOverview } = require("../controllers/reportController");
const { protect, authorize } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(protect, authorize("admin"));

router.get("/organizations", listOrganizations);
router.patch("/organizations/:id/approve", approveOrganization);
router.patch("/organizations/:id/reject", rejectOrganization);

router.get("/circles", listCircles);
router.patch("/circles/:id/approve", approveCircle);
router.patch("/circles/:id/reject", rejectCircle);

router.get("/reports/overview", adminOverview);

module.exports = router;
