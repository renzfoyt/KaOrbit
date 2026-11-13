const mongoose = require("mongoose");

const eventSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    title: {
      type: String,
      required: [true, "A title is required"],
      trim: true,
      maxlength: 100,
    },
    description: { type: String, trim: true, maxlength: 1000, default: "" },
    location: {
      type: String,
      required: [true, "A location is required"],
      trim: true,
      maxlength: 100,
    },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    capacity: { type: Number, min: 1, max: 1000, default: null }, // null = unlimited
    membersOnly: { type: Boolean, default: false },
    allowWalkIns: { type: Boolean, default: false }, // check-in without an RSVP
    going: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true },
);

eventSchema.index({ organization: 1, startsAt: 1 });
eventSchema.index({ endsAt: 1 });
eventSchema.index({ going: 1 });

module.exports = mongoose.model("Event", eventSchema);
