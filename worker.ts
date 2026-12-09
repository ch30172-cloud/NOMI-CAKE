// Cloudflare Worker entry: serves the Next.js app (built by OpenNext) and,
// every 10 minutes, calls the protected cron route that retries queued emails.
// @ts-expect-error generated at build time by `opennextjs-cloudflare build`
import { default as handler } from "./.open-next/worker.js";
import { WorkerMailer } from "worker-mailer";

interface Env {
  CRON_SECRET?: string;
  NEXT_PUBLIC_SITE_URL?: string;
}

interface Ctx {
  waitUntil(p: Promise<unknown>): void;
}

type MailInput = {
  host: string;
  port: number;
  username: string;
  password: string;
  from: { name?: string; email: string };
  to: { name?: string; email: string };
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
};

// SMTP sending lives here, in the Worker entry, because worker-mailer needs the
// Workers-only "cloudflare:sockets" module, which the Next.js bundle cannot load.
// src/lib/email/notifications.ts calls it through this global when on Cloudflare.
(globalThis as { __cfSendMail?: (m: MailInput) => Promise<void> }).__cfSendMail = async (m) => {
  await WorkerMailer.send(
    { host: m.host, port: m.port, secure: m.port === 465, startTls: m.port !== 465, credentials: { username: m.username, password: m.password }, authType: "plain" },
    { from: m.from, to: m.to, subject: m.subject, html: m.html, text: m.text, headers: m.headers }
  );
};

export default {
  fetch: handler.fetch,
  async scheduled(_event: unknown, env: Env, ctx: Ctx) {
    if (!env.CRON_SECRET || !env.NEXT_PUBLIC_SITE_URL) {
      console.error("cron: CRON_SECRET or NEXT_PUBLIC_SITE_URL missing");
      return;
    }
    const req = new Request(`${env.NEXT_PUBLIC_SITE_URL}/api/cron/notifications`, {
      headers: { authorization: `Bearer ${env.CRON_SECRET}` },
    });
    const res: Response = await handler.fetch(req, env, ctx);
    console.log("cron notifications:", res.status, await res.text());
  },
};

// Re-export Durable Object classes OpenNext may generate (none with the default config).
export * from "./.open-next/worker.js";
