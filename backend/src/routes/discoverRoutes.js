const express = require("express");
const {
  discoverCircles,
  discoverPeople,
} = require("../controllers/discoverController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(protect);

router.get("/circles", discoverCircles);
router.get("/people", discoverPeople);

module.exports = router;