const mongoose = require("mongoose");

const circleSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Circle name is required"],
      trim: true,
      maxlength: 60,
    },
    description: { type: String, trim: true, maxlength: 500, default: "" },
    interests: { type: [String], default: [] },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    members: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    maxMembers: { type: Number, min: 2, max: 50, default: 10 },
  },
  { timestamps: true }
);

circleSchema.index({ interests: 1 });

module.exports = mongoose.model("Circle", circleSchema);