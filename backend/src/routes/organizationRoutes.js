const express = require("express");
const {
  createOrganization,
  myOrganizations,
  getOrganization,
  updateOrganization,
} = require("../controllers/organizationController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(protect);

router.post("/", createOrganization);
router.get("/mine", myOrganizations); // must stay above "/:id"
router.get("/:id", getOrganization);
router.put("/:id", updateOrganization);

module.exports = router;
