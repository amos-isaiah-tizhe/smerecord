'use strict';
/**
 * utils/email.js — Email sender
 * Uses Nodemailer. In development emails go to Mailtrap (fake inbox).
 * In production point SMTP_* vars to a real provider (Gmail, SendGrid, etc.)
 */

const nodemailer = require('nodemailer');

const createTransporter = () => {
  return nodemailer.createTransport({
    host:   process.env.SMTP_HOST,
    port:   parseInt(process.env.SMTP_PORT, 10) || 587,
    secure: parseInt(process.env.SMTP_PORT, 10) === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    },
    tls: { rejectUnauthorized: false }
  });
};

const sendEmail = async ({ to, subject, html, text }) => {
  const transporter = createTransporter();
  await transporter.sendMail({
    from:    `"SME Record" <${process.env.EMAIL_FROM || 'noreply@onexportalhq.com'}>`,
    to, subject, html,
    text:    text || html.replace(/<[^>]+>/g, '')
  });
};

const sendVerificationEmail = async (user, token) => {
  const url = `${process.env.CLIENT_URL}/verify-email?token=${token}`;
  await sendEmail({
    to:      user.email,
    subject: 'Verify your SME Record account',
    html: `
      <div style="font-family:Inter,sans-serif;max-width:520px;margin:0 auto;padding:32px;background:#0F0A1F;color:#EDE9FE;border-radius:12px;">
        <div style="text-align:center;margin-bottom:24px;">
          <div style="background:#8B5CF6;display:inline-flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:12px;font-size:22px;margin-bottom:12px;">📒</div>
          <h1 style="font-size:22px;font-weight:700;margin:0;color:#EDE9FE;">Welcome to SME Record</h1>
          <p style="color:#C4B5FD;margin:8px 0 0;">Hi ${user.fullName}, verify your email to get started.</p>
        </div>
        <a href="${url}" style="display:block;text-align:center;background:#8B5CF6;color:#fff;padding:14px 24px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px;margin:24px 0;">
          Verify My Email
        </a>
        <p style="color:#C4B5FD;font-size:12px;text-align:center;">Link expires in 24 hours. If you didn't sign up, ignore this email.</p>
      </div>`
  });
};

const sendPasswordResetEmail = async (user, token) => {
  const url = `${process.env.CLIENT_URL}/reset-password?token=${token}`;
  await sendEmail({
    to:      user.email,
    subject: 'Reset your SME Record password',
    html: `
      <div style="font-family:Inter,sans-serif;max-width:520px;margin:0 auto;padding:32px;background:#0F0A1F;color:#EDE9FE;border-radius:12px;">
        <h1 style="font-size:20px;font-weight:700;margin:0 0 12px;color:#EDE9FE;">Reset your password</h1>
        <p style="color:#C4B5FD;margin:0 0 24px;">Hi ${user.fullName},<br/>Click below to set a new password for your SME Record account.</p>
        <a href="${url}" style="display:block;text-align:center;background:#8B5CF6;color:#fff;padding:14px 24px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px;margin:0 0 20px;">
          Reset Password
        </a>
        <p style="color:#C4B5FD;font-size:12px;text-align:center;">Link expires in 1 hour. If you didn't request this, ignore this email.</p>
      </div>`
  });
};

module.exports = { sendEmail, sendVerificationEmail, sendPasswordResetEmail };
