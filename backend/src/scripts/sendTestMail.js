require("dotenv").config();
process.env.MAIL_MODE = "smtp"; // this script always sends for real

const { sendMail } = require("../utils/mailer");

const to = process.argv[2];
if (!to) {
  console.error("Usage: node src/scripts/sendTestMail.js <your email address>");
  process.exit(1);
}

(async () => {
  const result = await sendMail({
    to,
    subject: "KaOrbit test email",
    text: "If you can read this, KaOrbit can send email.",
  });
  console.log(
    result.ok
      ? `Sent to ${to}. Check the inbox and the spam folder.`
      : "Failed. See the error above.",
  );
  process.exit(result.ok ? 0 : 1);
})();
