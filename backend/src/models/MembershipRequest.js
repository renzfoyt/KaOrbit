const mongoose = require("mongoose");

const membershipRequestSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    message: { type: String, trim: true, maxlength: 300, default: "" },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    decisionReason: { type: String, trim: true, maxlength: 300, default: "" },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    decidedAt: { type: Date },
  },
  { timestamps: true },
);

// One pending request per student per organization (declined ones can be re-sent)
membershipRequestSchema.index(
  { organization: 1, user: 1 },
  { unique: true, partialFilterExpression: { status: "pending" } },
);
membershipRequestSchema.index({ organization: 1, status: 1, createdAt: 1 });
membershipRequestSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model("MembershipRequest", membershipRequestSchema);
