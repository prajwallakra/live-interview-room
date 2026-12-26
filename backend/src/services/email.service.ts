import nodemailer from "nodemailer";

const requiredSmtpValue = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required to send email.`);
  }
  return value;
};

/** Sends an email verification code. The code is never logged or returned. */
export const sendEmailVerificationOtp = async (
  recipient: string,
  otp: string,
): Promise<void> => {
  const port = Number(requiredSmtpValue("SMTP_PORT"));
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("SMTP_PORT must be a valid TCP port.");
  }

  const transporter = nodemailer.createTransport({
    host: requiredSmtpValue("SMTP_HOST"),
    port,
    secure: process.env.SMTP_SECURE?.trim().toLowerCase() === "true",
    auth: {
      user: requiredSmtpValue("SMTP_USER"),
      pass: requiredSmtpValue("SMTP_PASS"),
    },
  });

  await transporter.sendMail({
    from: requiredSmtpValue("SMTP_FROM"),
    to: recipient,
    subject: "Verify your Live Interview Room email",
    text: `Your email verification code is ${otp}. It expires in 10 minutes.`,
    html: `<p>Your email verification code is <strong>${otp}</strong>.</p><p>It expires in 10 minutes.</p>`,
  });
};
