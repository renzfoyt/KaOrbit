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
const {
  listMembers,
  leaveOrganization,
  removeMember,
  setOfficer,
  removeOfficer,
  transferPresidency,
} = require("../controllers/memberController");
const {
  createAnnouncement,
  listAnnouncements,
  updateAnnouncement,
  deleteAnnouncement,
  myFeed,
} = require("../controllers/announcementController");
const {
  createEvent,
  listEvents,
  getEvent,
  updateEvent,
  deleteEvent,
  rsvp,
  cancelRsvp,
  listAttendees,
  upcomingEvents,
} = require("../controllers/eventController");
const {
  getCheckInCode,
  checkIn,
  setAttendanceSettings,
  listAttendance,
  manualCheckIn,
  removeAttendance,
} = require("../controllers/attendanceController");
const { organizationReport } = require("../controllers/reportController");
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

router.get("/:id/members", listMembers);
router.delete("/:id/members/:userId", removeMember);
router.post("/:id/leave", leaveOrganization);
router.put("/:id/officers/:userId", setOfficer);
router.delete("/:id/officers/:userId", removeOfficer);
router.post("/:id/transfer-presidency", transferPresidency);

router.get("/announcements/feed", myFeed);
router
  .route("/:id/announcements")
  .get(listAnnouncements)
  .post(createAnnouncement);
router
  .route("/:id/announcements/:announcementId")
  .put(updateAnnouncement)
  .delete(deleteAnnouncement);

router.get("/events/upcoming", upcomingEvents);
router.post("/events/check-in", checkIn);
router.route("/:id/events").get(listEvents).post(createEvent);
router
  .route("/:id/events/:eventId")
  .get(getEvent)
  .put(updateEvent)
  .delete(deleteEvent);
router.route("/:id/events/:eventId/rsvp").post(rsvp).delete(cancelRsvp);
router.get("/:id/events/:eventId/attendees", listAttendees);
router.get("/:id/report", organizationReport);
router.get("/:id/events/:eventId/check-in-code", getCheckInCode);
router.put("/:id/events/:eventId/attendance-settings", setAttendanceSettings);
router
  .route("/:id/events/:eventId/attendance")
  .get(listAttendance)
  .post(manualCheckIn);
router.delete("/:id/events/:eventId/attendance/:userId", removeAttendance);
router.patch("/:id/join-requests/:requestId/approve", approveRequest);
router.patch("/:id/join-requests/:requestId/reject", rejectRequest);

module.exports = router;
