import { config } from './config.js';

/** Sends security email through Brevo's HTTPS API so credentials remain API-side. */
export async function sendVerificationCode(email: string, name: string, code: string) {
  if (!config.BREVO_API_KEY) return false;
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': config.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: config.EMAIL_FROM, name: config.EMAIL_FROM_NAME },
      to: [{ email, name }],
      subject: 'Verify your Rally Court account',
      htmlContent: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px"><h1 style="color:#0d7465">Rally Court</h1><p>Hello ${escapeHtml(name)},</p><p>Your verification code is:</p><p style="font-size:30px;font-weight:700;letter-spacing:8px">${code}</p><p>This code expires in 15 minutes. Never share it with anyone.</p></div>`
    })
  });
  if (!response.ok) throw new Error(`Brevo rejected verification email (${response.status}).`);
  return true;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[character]!);
