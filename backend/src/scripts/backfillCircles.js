//one time seed script to backfill circles created before the approval flow was implemented
require("dotenv").config();
const dns = require("dns");

if (process.env.USE_PUBLIC_DNS === "true") {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
}

const mongoose = require("mongoose");
const Circle = require("../models/Circle");

(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);

    // Only circles created before the approval flow (no status field yet)
    const result = await Circle.updateMany(
      { status: { $exists: false } },
      {
        $set: {
          status: "approved",
          rejectionReason: "",
          reviewedAt: new Date(),
        },
      },
    );

    console.log(`Backfilled ${result.modifiedCount} circle(s) as approved`);
  } catch (err) {
    console.error("Failed:", err.message);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
})();
