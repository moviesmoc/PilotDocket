import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { config } from './config.js';
import { logger } from './logger.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  link?: string;
}

export async function sendMail(message: MailMessage): Promise<void> {
  if (config.smtpHost) {
    const nodemailer = await import('nodemailer');
    const useAuth = Boolean(config.smtpUser && config.smtpPass);
    const secure = config.smtpPort === 465;
    const transport = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure,
      ...(useAuth ? { auth: { user: config.smtpUser, pass: config.smtpPass } } : { ignoreTLS: true })
    });
    await transport.sendMail({
      from: config.smtpFrom,
      to: message.to,
      subject: message.subject,
      text: message.link ? `${message.text}\n\n${message.link}` : message.text,
      ...(message.html ? { html: message.html } : {})
    });
    logger.info({ event: 'mail_sent_smtp', host: config.smtpHost, authenticated: useAuth }, 'Mail sent through configured SMTP');
    return;
  }
  fs.mkdirSync(config.mailDir, { recursive: true });
  const id = `${Date.now()}-${randomBytes(6).toString('hex')}`;
  const record = { id, to: message.to, subject: message.subject, text: message.text, link: message.link ?? null, at: new Date().toISOString() };
  fs.writeFileSync(path.join(config.mailDir, `${id}.json`), JSON.stringify(record, null, 2), { mode: 0o600 });
  // Never log the link or token. Only the local inbox file id is logged.
  logger.info({ event: 'mail_written_local', mailId: id }, 'Local development mail written to the mail catcher directory');
}

export function readLocalMail(): Array<MailMessage & { id: string; at: string }> {
  if (!fs.existsSync(config.mailDir)) return [];
  return fs
    .readdirSync(config.mailDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(config.mailDir, f), 'utf8')));
}
