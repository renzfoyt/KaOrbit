const mongoose = require("mongoose");

const RETENTION_DAYS = 365;

const ACTIONS = [
  "organization.approved",
  "organization.rejected",
  "circle.approved",
  "circle.rejected",
  "organization.officer_set",
  "organization.officer_removed",
  "organization.presidency_transferred",
  "organization.member_removed",
  "account.deleted",
  "account.password_changed",
  "account.password_reset",
];

const TARGET_KINDS = ["organization", "circle", "user"];

const auditLogSchema = new mongoose.Schema(
  {
    // Only ids are stored. Names are looked up when the log is read.
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    actorRole: { type: String, maxlength: 20 },
    action: { type: String, enum: ACTIONS, required: true },
    target: {
      kind: { type: String, enum: TARGET_KINDS },
      id: { type: mongoose.Schema.Types.ObjectId },
    },
    details: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });
auditLogSchema.index({ "target.id": 1, createdAt: -1 });
// Old entries delete themselves
auditLogSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: RETENTION_DAYS * 24 * 60 * 60 },
);

module.exports = mongoose.model("AuditLog", auditLogSchema);
module.exports.ACTIONS = ACTIONS;
module.exports.TARGET_KINDS = TARGET_KINDS;
module.exports.RETENTION_DAYS = RETENTION_DAYS;
