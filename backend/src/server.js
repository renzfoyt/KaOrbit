require("dotenv").config();
const dns = require("dns");

// Dev workaround: some networks refuse the SRV lookups Atlas needs
if (process.env.USE_PUBLIC_DNS === "true") {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
}

const app = require("./app");
const connectDB = require("./config/db");

const PORT = process.env.PORT || 5000;

connectDB().then(() => {
  app.listen(PORT, () => {
    console.log(`Kaorbit API running on port ${PORT}`);
  });
});