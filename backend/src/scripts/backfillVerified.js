require("dotenv").config();
const dns = require("dns");

if (process.env.USE_PUBLIC_DNS === "true") {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
}

const mongoose = require("mongoose");
const User = require("../models/User");

(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);

    // Only accounts created before email verification existed (no field yet)
    const result = await User.updateMany(
      { emailVerified: { $exists: false } },
      { $set: { emailVerified: true, emailVerifiedAt: new Date() } },
    );

    console.log(
      `Marked ${result.modifiedCount} existing account(s) as verified`,
    );
  } catch (err) {
    console.error("Failed:", err.message);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
})();
