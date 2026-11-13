const mongoose = require("mongoose");

const attendanceSchema = new mongoose.Schema(
  {
    event: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Event",
      required: true,
    },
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
    checkedInAt: { type: Date, default: Date.now },
    method: { type: String, enum: ["qr", "manual"], required: true },
    rsvped: { type: Boolean, default: false }, // had an RSVP when checking in
    checkedInBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, // manual only
  },
  { timestamps: true },
);

// A student can only be checked in once per event
attendanceSchema.index({ event: 1, user: 1 }, { unique: true });
attendanceSchema.index({ organization: 1, checkedInAt: -1 });
attendanceSchema.index({ user: 1 });

module.exports = mongoose.model("Attendance", attendanceSchema);
