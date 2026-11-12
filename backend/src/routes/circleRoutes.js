const express = require("express");
const {
  createCircle,
  listCircles,
  myCircles,
  getCircle,
  updateCircle,
  joinCircle,
  leaveCircle,
  deleteCircle,
} = require("../controllers/circleController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(protect); // every circle route requires login

router.route("/").get(listCircles).post(createCircle);
router.get("/mine", myCircles); // must stay above "/:id"
router.route("/:id").get(getCircle).put(updateCircle).delete(deleteCircle);
router.post("/:id/join", joinCircle);
router.post("/:id/leave", leaveCircle);

module.exports = router;
