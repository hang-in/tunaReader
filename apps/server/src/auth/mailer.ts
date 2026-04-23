import nodemailer from 'nodemailer';
import { env } from '../env.js';

let transporter: nodemailer.Transporter | null = null;

export async function getMailer(): Promise<nodemailer.Transporter> {
  if (transporter) return transporter;

  if (env.NODE_ENV === 'development' && !env.SMTP_USER) {
    const test = await nodemailer.createTestAccount();
    transporter = nodemailer.createTransport({
      host: 'smtp.ethereal.email',
      port: 587,
      auth: { user: test.user, pass: test.pass },
    });
    return transporter;
  }

  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
  });
  return transporter;
}

export async function sendMagicLinkEmail(
  to: string,
  url: string,
): Promise<string | undefined> {
  const mailer = await getMailer();
  const info = await mailer.sendMail({
    from: env.SMTP_FROM,
    to,
    subject: 'tunaReader 로그인 링크',
    text: `아래 링크를 클릭해 로그인하세요 (15분 내):\n\n${url}\n\n본인 요청이 아니면 무시하세요.`,
    html: `<p>아래 링크를 클릭해 로그인하세요 (15분 내):</p>
<p><a href="${url}">${url}</a></p>
<p><small>본인 요청이 아니면 무시하세요.</small></p>
<meta name="referrer" content="no-referrer">`,
  });
  return nodemailer.getTestMessageUrl(info) || undefined;
}
