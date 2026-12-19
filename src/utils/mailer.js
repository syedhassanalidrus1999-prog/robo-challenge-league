// ============================================================================
// Sending email (used for "forgot password")
//   Set these variables on the server:
//     SMTP_HOST, SMTP_PORT (587 or 465), SMTP_USER, SMTP_PASS, MAIL_FROM (e.g. "RCL <no-reply@...>")
//   For Gmail: SMTP_HOST=smtp.gmail.com, SMTP_PORT=465 and use an App Password
//   If not set → mailEnabled() = false and the page tells the user to contact the team on LINE instead
//   MAIL_DEV_LOG=1 (development) → print the email to the console instead of sending it
// ============================================================================

const nodemailer = require("nodemailer");

let transport = null;

function mailEnabled() {
  return !!(process.env.MAIL_DEV_LOG || (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS));
}

function getTransport() {
  if (!transport) {
    const port = parseInt(process.env.SMTP_PORT, 10) || 587;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transport;
}

async function sendMail({ to, subject, text, html }) {
  if (process.env.MAIL_DEV_LOG) {
    console.log("\n📧 [MAIL_DEV_LOG] to=%s\nsubject=%s\n%s\n", to, subject, text);
    return;
  }
  if (!mailEnabled()) throw new Error("MAIL_DISABLED");
  await getTransport().sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to,
    subject,
    text,
    html,
  });
}

module.exports = { mailEnabled, sendMail };
