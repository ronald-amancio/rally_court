import { config } from './config.js';
import nodemailer from 'nodemailer';

type EmailMessage={email:string;name:string;subject:string;htmlContent:string};
const smtpConfigured=Boolean(config.BREVO_SMTP_USER&&config.BREVO_SMTP_PASSWORD);
const transporter=smtpConfigured?nodemailer.createTransport({host:config.BREVO_SMTP_HOST,port:config.BREVO_SMTP_PORT,secure:config.BREVO_SMTP_PORT===465,auth:{user:config.BREVO_SMTP_USER,pass:config.BREVO_SMTP_PASSWORD}}):null;

async function sendEmail(message:EmailMessage){
  if(transporter){await transporter.sendMail({from:{address:config.EMAIL_FROM,name:config.EMAIL_FROM_NAME},to:{address:message.email,name:message.name},subject:message.subject,html:message.htmlContent});return true;}
  if(!config.BREVO_API_KEY)return false;
  const response=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',headers:{'api-key':config.BREVO_API_KEY,'content-type':'application/json',accept:'application/json'},body:JSON.stringify({sender:{email:config.EMAIL_FROM,name:config.EMAIL_FROM_NAME},to:[{email:message.email,name:message.name}],subject:message.subject,htmlContent:message.htmlContent})});
  if(!response.ok)throw new Error(`Brevo rejected email (${response.status}).`);return true;
}

/** Sends security email through Brevo's HTTPS API so credentials remain API-side. */
export async function sendVerificationCode(email: string, name: string, code: string) {
  return sendEmail({email,name,subject:'Verify your Rally Court account',htmlContent:`<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px"><h1 style="color:#0d7465">Rally Court</h1><p>Hello ${escapeHtml(name)},</p><p>Your verification code is:</p><p style="font-size:30px;font-weight:700;letter-spacing:8px">${code}</p><p>This code expires in 15 minutes. Never share it with anyone.</p></div>`});
}

export async function sendUserInvitation(email:string,name:string,role:string,invitationUrl:string,inviterName:string){
  return sendEmail({email,name,subject:`You're invited to Rally Court as ${role}`,htmlContent:`<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;padding:28px;background:#f4f8fc"><div style="background:white;border-radius:18px;padding:30px;border:1px solid #dce6f1"><h1 style="margin:0;color:#0d7465">Rally Court</h1><p style="color:#61708a">Court reservations, sales, and inventory</p><h2>Hello ${escapeHtml(name)},</h2><p>${escapeHtml(inviterName)} invited you to join Rally Court with the <strong>${escapeHtml(role)}</strong> role.</p><p>Use the secure button below to create your password. We will then email a six-digit verification code before your first sign-in.</p><p style="margin:28px 0"><a href="${escapeHtml(invitationUrl)}" style="display:inline-block;padding:13px 22px;border-radius:10px;background:#0d9488;color:white;text-decoration:none;font-weight:bold">Accept invitation</a></p><p style="font-size:12px;color:#718096;overflow-wrap:anywhere">Or copy this link: ${escapeHtml(invitationUrl)}</p><p style="font-size:12px;color:#718096">This invitation expires in 72 hours. If you were not expecting it, you can ignore this email.</p></div></div>`});
}

type ReservationEmail = { reference:string; customerName:string; customerEmail:string; courtName:string; startsAt:Date; endsAt:Date; totalMinor:number; depositMinor:number; paymentMethod:string };

/** Sends the customer proof of reservation and a separate operational alert to the administrator. */
export async function sendReservationConfirmation(details:ReservationEmail) {
  if (!config.BREVO_API_KEY&&!smtpConfigured) return false;
  const money=(minor:number)=>new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(minor/100);
  const schedule=`${details.startsAt.toLocaleString('en-PH',{timeZone:'Asia/Manila'})} - ${details.endsAt.toLocaleString('en-PH',{timeZone:'Asia/Manila'})}`;
  const summary=`<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;padding:28px"><h1 style="color:#0d7465">Rally Court</h1><h2>Reservation acknowledgment</h2><p>Hello ${escapeHtml(details.customerName)},</p><p>Your court reservation has been recorded.</p><table style="width:100%;border-collapse:collapse"><tr><td>Reference</td><td><b>${escapeHtml(details.reference)}</b></td></tr><tr><td>Court</td><td>${escapeHtml(details.courtName)}</td></tr><tr><td>Schedule</td><td>${escapeHtml(schedule)}</td></tr><tr><td>Total</td><td>${money(details.totalMinor)}</td></tr><tr><td>Required deposit</td><td><b>${money(details.depositMinor)}</b></td></tr><tr><td>Payment</td><td>${escapeHtml(details.paymentMethod)}</td></tr></table><p>Please retain this email as proof of your booking and payment details.</p></div>`;
  const send=async(email:string,name:string,subject:string,htmlContent:string)=>{await sendEmail({email,name,subject,htmlContent});};
  await Promise.all([send(details.customerEmail,details.customerName,`Rally Court reservation ${details.reference}`,summary),send(config.ADMIN_NOTIFICATION_EMAIL,'Rally Court Administrator',`New reservation: ${details.reference}`,summary)]);
  return true;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[character]!);

