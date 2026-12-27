export const requiredValue = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required to send email.`);
  }
  return value;
};

export async function sendBrevo(recipient: string, subject: string, text: string, html?: string) {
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
      ...(html ? { htmlContent: html } : {}),
    }),
    signal: AbortSignal.timeout(10000),
  });
  // Never include provider bodies in errors. They may echo private content.
  if (!response.ok) throw new Error("Brevo rejected the email request (" + response.status + ").");
}
