const nodemailer = require("nodemailer");

let transporter = null;

// "smtp" sends real email. "log" prints the email in the server terminal instead.
const mailMode = () =>
  process.env.MAIL_MODE || (process.env.SMTP_USER ? "smtp" : "log");

const getTransporter = () => {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT) || 587;
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transporter;
};

// Sends a plain-text email. Never throws: returns { ok: true } or { ok: false }.
const sendMail = async ({ to, subject, text }) => {
  if (mailMode() !== "smtp") {
    console.log(
      `\n[MAIL - log mode, not sent]\nTo: ${to}\nSubject: ${subject}\n${text}\n`,
    );
    return { ok: true, logged: true };
  }

  try {
    await getTransporter().sendMail({
      from: process.env.MAIL_FROM || `"KaOrbit" <${process.env.SMTP_USER}>`,
      to,
      subject,
      text,
    });
    return { ok: true };
  } catch (err) {
    console.error("Mail failed:", err.message);
    return { ok: false };
  }
};

module.exports = { sendMail, mailMode };
