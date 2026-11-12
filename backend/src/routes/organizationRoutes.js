const express = require("express");
const {
  createOrganization,
  listOrganizations,
  myOrganizations,
  getOrganization,
  updateOrganization,
} = require("../controllers/organizationController");
const {
  requestToJoin,
  cancelMyRequest,
  myRequests,
  listJoinRequests,
  approveRequest,
  rejectRequest,
} = require("../controllers/membershipController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(protect);

router.route("/").get(listOrganizations).post(createOrganization);
router.get("/mine", myOrganizations); // must stay above "/:id"
router.get("/requests/mine", myRequests);

router.get("/:id", getOrganization);
router.put("/:id", updateOrganization);

router.route("/:id/join-requests").get(listJoinRequests).post(requestToJoin);
router.delete("/:id/join-requests/mine", cancelMyRequest);
router.patch("/:id/join-requests/:requestId/approve", approveRequest);
router.patch("/:id/join-requests/:requestId/reject", rejectRequest);

module.exports = router;
