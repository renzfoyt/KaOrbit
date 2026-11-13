const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      maxlength: 80,
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Invalid email address"],
      validate: {
        validator: (value) =>
          value.endsWith(`@${process.env.ALLOWED_EMAIL_DOMAIN}`),
        message: "Only @dlsau.edu.ph email addresses can register",
      },
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: 8,
      select: false, // hidden from queries unless asked for
    },
    program: { type: String, trim: true, default: "" }, // e.g. BSCS
    yearLevel: { type: Number, min: 1, max: 6 },
    interests: { type: [String], default: [] },
    bio: { type: String, maxlength: 280, default: "" },
    passwordChangedAt: { type: Date }, // logins issued before this stop working
    role: {
      type: String,
      enum: ["student", "officer", "admin"],
      default: "student",
    },
  },
  { timestamps: true },
);

// Hash the password before saving
userSchema.pre("save", async function () {
  if (!this.isModified("password")) return;
  this.password = await bcrypt.hash(this.password, 12);
});

// Compare a typed password with the stored hash
userSchema.methods.matchPassword = function (enteredPassword) {
  return bcrypt.compare(enteredPassword, this.password);
};

module.exports = mongoose.model("User", userSchema);
