import nodemailer from "nodemailer";

const requiredValue = (name: string): string => {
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
  const subject = "Verify your Live Interview Room email";
  const text = `Your email verification code is ${otp}. It expires in 10 minutes.`;
  const html = `<p>Your email verification code is <strong>${otp}</strong>.</p><p>It expires in 10 minutes.</p>`;
  const provider = process.env.EMAIL_PROVIDER ?? "smtp";

  if (provider === "brevo") {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": requiredValue("BREVO_API_KEY"),
      },
      body: JSON.stringify({
        sender: { name: "Live Interview Room", email: requiredValue("BREVO_SENDER_EMAIL") },
        to: [{ email: recipient }],
        subject,
        textContent: text,
        htmlContent: html,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      const errorBody = await response.text();

      console.error("Brevo API error:", {
        status: response.status,
        response: errorBody,
      });

      throw new Error(
        `Brevo rejected the email request (${response.status}): ${errorBody}`,
      );
    }
    return;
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
