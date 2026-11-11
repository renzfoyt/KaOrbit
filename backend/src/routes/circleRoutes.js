const express = require("express");
const {
  createCircle,
  listCircles,
  getCircle,
  joinCircle,
  leaveCircle,
  deleteCircle,
} = require("../controllers/circleController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(protect); // every circle route requires login

router.route("/").get(listCircles).post(createCircle);
router.route("/:id").get(getCircle).delete(deleteCircle);
router.post("/:id/join", joinCircle);
router.post("/:id/leave", leaveCircle);

module.exports = router;