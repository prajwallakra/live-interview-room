import nodemailer from "nodemailer";

import { requiredValue, sendBrevo } from "../../../shared/services/brevo.js";

/** Sends an email verification code. The code is never logged or returned. */
export const sendEmailVerificationOtp = async (
  recipient: string,
  otp: string,
): Promise<void> => {
  const subject = "Verify your Live Interview Room email";
  const text = `Your email verification code is ${otp}. It expires in 10 minutes.`;
  const html = `<p>Your email verification code is <strong>${otp}</strong>.</p><p>It expires in 10 minutes.</p>`;
  const provider = process.env.EMAIL_PROVIDER ?? "smtp";

  if (provider === "brevo") {
    return sendBrevo(recipient, subject, text, html);
  }

  if (provider !== "smtp") throw new Error("Unsupported email provider.");
  const port = Number(requiredValue("SMTP_PORT"));
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("SMTP_PORT must be a valid TCP port.");
  }

  const transporter = nodemailer.createTransport({
    host: requiredValue("SMTP_HOST"),
    port,
    secure: process.env.SMTP_SECURE?.trim().toLowerCase() === "true",
    auth: {
      user: requiredValue("SMTP_USER"),
      pass: requiredValue("SMTP_PASS"),
    },
  });

  await transporter.sendMail({
    from: requiredValue("SMTP_FROM"),
    to: recipient,
    subject,
    text,
    html,
  });
};
