const mongoose = require("mongoose");

const announcementSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    author: {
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
    body: {
      type: String,
      required: [true, "The announcement text is required"],
      trim: true,
      maxlength: 2000,
    },
    pinned: { type: Boolean, default: false },
  },
  { timestamps: true },
);

announcementSchema.index({ organization: 1, pinned: -1, createdAt: -1 });
announcementSchema.index({ organization: 1, createdAt: -1 });

module.exports = mongoose.model("Announcement", announcementSchema);
