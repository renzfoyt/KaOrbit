const mongoose = require("mongoose");

const RETENTION_DAYS = 90;

const TYPES = [
  "organization_approved",
  "organization_rejected",
  "circle_approved",
  "circle_rejected",
  "join_request_received",
  "join_request_approved",
  "join_request_declined",
  "announcement_posted",
  "event_posted",
  "removed_from_organization",
  "officer_role_changed",
  "presidency_transferred",
  "admin_review_needed",
];

const notificationSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    type: { type: String, enum: TYPES, required: true },
    message: { type: String, required: true, trim: true, maxlength: 300 },
    // What it is about, so the app can open the right screen
    ref: {
      kind: {
        type: String,
        enum: [
          "organization",
          "circle",
          "event",
          "announcement",
          "join_request",
        ],
      },
      id: { type: mongoose.Schema.Types.ObjectId },
      organization: { type: mongoose.Schema.Types.ObjectId },
    },
    read: { type: Boolean, default: false },
  },
  { timestamps: true },
);

notificationSchema.index({ user: 1, read: 1, createdAt: -1 });
// Old notifications delete themselves
notificationSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: RETENTION_DAYS * 24 * 60 * 60 },
);

module.exports = mongoose.model("Notification", notificationSchema);
module.exports.TYPES = TYPES;
module.exports.RETENTION_DAYS = RETENTION_DAYS;
