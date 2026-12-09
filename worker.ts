// Cloudflare Worker entry: serves the Next.js app (built by OpenNext) and,
// every 10 minutes, calls the protected cron route that retries queued emails.
// @ts-expect-error generated at build time by `opennextjs-cloudflare build`
import { default as handler } from "./.open-next/worker.js";

interface Env {
  CRON_SECRET?: string;
  NEXT_PUBLIC_SITE_URL?: string;
}

export default {
  fetch: handler.fetch,
  async scheduled(_event: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    if (!env.CRON_SECRET || !env.NEXT_PUBLIC_SITE_URL) return;
    const req = new Request(`${env.NEXT_PUBLIC_SITE_URL}/api/cron/notifications`, {
      headers: { authorization: `Bearer ${env.CRON_SECRET}` },
    });
    ctx.waitUntil(handler.fetch(req, env, ctx));
  },
};

// Re-export Durable Object classes OpenNext may generate (none with the default config).
export * from "./.open-next/worker.js";
