const mongoose = require("mongoose");

const organizationSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Organization name is required"],
      trim: true,
      maxlength: 80,
    },
    description: {
      type: String,
      required: [true, "A short description is required"],
      trim: true,
      maxlength: 1000,
    },
    category: { type: String, trim: true, maxlength: 40, default: "" },
    creator: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // Approval flow (reviewed by Student Affairs = admin role)
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    rejectionReason: { type: String, trim: true, maxlength: 500, default: "" },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    reviewedAt: { type: Date },

    // Filled in once approved
    officers: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        title: { type: String, trim: true, default: "Officer" },
      },
    ],
    members: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true },
);

// No two organizations with the same name (case-insensitive)
organizationSchema.index(
  { name: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } },
);
organizationSchema.index({ status: 1, createdAt: -1 });
organizationSchema.index({ creator: 1 });

module.exports = mongoose.model("Organization", organizationSchema);
