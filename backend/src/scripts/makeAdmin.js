require("dotenv").config();
const dns = require("dns");

if (process.env.USE_PUBLIC_DNS === "true") {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
}

const mongoose = require("mongoose");
const User = require("../models/User");

const email = (process.argv[2] || "").toLowerCase().trim();

(async () => {
  if (!email) {
    console.error("Usage: node src/scripts/makeAdmin.js <email>");
    process.exit(1);
  }

  try {
    await mongoose.connect(process.env.MONGO_URI);
    const user = await User.findOneAndUpdate(
      { email },
      { role: "admin" },
      { returnDocument: "after" },
    );

    if (!user) {
      console.error(`No user found with email ${email}`);
      process.exit(1);
    }

    console.log(`${user.email} is now an admin (${user.name})`);
  } catch (err) {
    console.error("Failed:", err.message);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
})();
