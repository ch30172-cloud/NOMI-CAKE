import "server-only";
import nodemailer from "nodemailer";
import { Resend } from "resend";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatMoney } from "@/lib/pricing/money";
import { buildStatusMessage } from "@/lib/whatsapp/message";
import { formatPhoneForDisplay } from "@/lib/whatsapp/phone";
import { buttonHtml, esc, layoutHtml, noteBoxHtml, orderSummaryHtml, type Brand } from "./template";

const MAX_ATTEMPTS = 6;

type Mail = { from: string; to: string; subject: string; html: string; text: string; id: string };
type Sender = (m: Mail) => Promise<void>;

/**
 * Picks the email provider from the environment:
 * - SMTP (e.g. Gmail with an app password): SMTP_USER + SMTP_PASS, optional SMTP_HOST/SMTP_PORT.
 * - Resend: RESEND_API_KEY (needs a verified domain to email customers).
 * Returns null when nothing is configured; rows then stay pending.
 */
/** Parses "Name <email>" (or a bare address) for worker-mailer. */
function parseAddress(s: string): { name?: string; email: string } {
  const m = s.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { name: m[1] || undefined, email: m[2] } : { email: s.trim() };
}

/** True when running inside a Cloudflare Worker (no Node TCP sockets for nodemailer). */
function onCloudflare(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

function createSender(): Sender | null {
  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    const port = Number(process.env.SMTP_PORT || 465);
    const host = process.env.SMTP_HOST || "smtp.gmail.com";
    const username = process.env.SMTP_USER;
    const password = process.env.SMTP_PASS.replace(/\s+/g, "");
    if (onCloudflare()) {
      return async (m) => {
        // Provided by the Worker entry (worker.ts), which can load "cloudflare:sockets".
        const send = (globalThis as { __cfSendMail?: (x: unknown) => Promise<void> }).__cfSendMail;
        if (!send) throw new Error("Cloudflare mail sender not available");
        await send({ host, port, username, password, from: parseAddress(m.from), to: parseAddress(m.to), subject: m.subject, html: m.html, text: m.text, headers: { "X-Entity-Ref-ID": m.id } });
      };
    }
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS.replace(/\s+/g, "") },
    });
    return async (m) => {
      await transport.sendMail({ from: m.from, to: m.to, subject: m.subject, html: m.html, text: m.text, headers: { "X-Entity-Ref-ID": m.id } });
    };
  }
  if (process.env.RESEND_API_KEY) {
    const resend = new Resend(process.env.RESEND_API_KEY);
    return async (m) => {
      const { error } = await resend.emails.send({ from: m.from, to: m.to, subject: m.subject, html: m.html, text: m.text, headers: { "X-Entity-Ref-ID": m.id } });
      if (error) throw new Error(error.message);
    };
  }
  return null;
}

function backoffMinutes(attempt: number): number {
  return Math.min(2 ** attempt, 240); // 2, 4, 8, ... max 4h
}

/**
 * Outbox worker. Picks pending email notifications and sends them through Resend.
 * Safe to run concurrently: a row is claimed by bumping attempts + next_attempt_at
 * before sending, so two workers never send the same email twice.
 * Returns counts for logging. If RESEND_API_KEY is missing, rows stay pending.
 */
export async function sendPendingNotifications(limit = 10): Promise<{ sent: number; failed: number; skipped: number }> {
  const send = createSender();
  const admin = createAdminClient();

  const { data: settings } = await admin.from("business_settings").select("business_name, business_email").eq("id", 1).maybeSingle();
  // With SMTP the sender is the mailbox itself unless EMAIL_FROM overrides it.
  const from = process.env.EMAIL_FROM || (process.env.SMTP_USER ? `${settings?.business_name ?? "Nomi Nebentzhal"} <${process.env.SMTP_USER}>` : "");
  if (!send || !from) return { sent: 0, failed: 0, skipped: limit };

  const { data: pending } = await admin
    .from("notifications")
    .select("*")
    .eq("channel", "email")
    .eq("status", "pending")
    .lte("next_attempt_at", new Date().toISOString())
    .order("created_at")
    .limit(limit);
  if (!pending?.length) return { sent: 0, failed: 0, skipped: 0 };

  let sent = 0;
  let failed = 0;

  for (const n of pending) {
    // Claim the row (optimistic lock on attempts).
    const { data: claimed } = await admin
      .from("notifications")
      .update({ attempts: n.attempts + 1, next_attempt_at: new Date(Date.now() + backoffMinutes(n.attempts + 1) * 60_000).toISOString() })
      .eq("id", n.id)
      .eq("attempts", n.attempts)
      .select("id")
      .maybeSingle();
    if (!claimed) continue; // someone else took it

    // Customer emails carry their recipient in the payload; owner alerts go to the business email.
    const payloadTo = (n.payload as { to?: string } | null)?.to;
    const to = payloadTo || settings?.business_email;
    if (!to) {
      await admin.from("notifications").update({ attempts: n.attempts, last_error: "no recipient (set the business email in Settings)" }).eq("id", n.id);
      continue;
    }

    try {
      const { subject, html, text } = await buildEmail(n.type, n.order_id, settings?.business_name ?? "Nomi Nebentzhal");
      await send({ from, to, subject, html, text, id: n.id });
      await admin.from("notifications").update({ status: "sent", sent_at: new Date().toISOString(), last_error: null }).eq("id", n.id);
      sent += 1;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const exhausted = n.attempts + 1 >= MAX_ATTEMPTS;
      await admin.from("notifications").update({ status: exhausted ? "failed" : "pending", last_error: message }).eq("id", n.id);
      failed += 1;
    }
  }
  return { sent, failed, skipped: 0 };
}

/** Sends queued emails now, but never delays the caller by more than `ms`. */
export async function sendPendingNotificationsSoon(ms = 8000): Promise<void> {
  await Promise.race([
    sendPendingNotifications().catch((e) => console.error("notification send failed", e)),
    new Promise((r) => setTimeout(r, ms)),
  ]);
}

async function loadBrand(locale: "he" | "en"): Promise<Brand> {
  const admin = createAdminClient();
  const { data: s } = await admin.from("business_settings").select("*").eq("id", 1).maybeSingle();
  const pick = (he?: string | null, en?: string | null) => (locale === "en" ? en || he : he) ?? null;
  return {
    businessName: s?.business_name ?? "Nomi Nebentzhal",
    tagline: s?.tagline ?? "CAKES AND BOUTIQUE CONDITORIA",
    siteUrl: (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, ""),
    whatsappPhone: s?.whatsapp_phone ?? null,
    pickupAddress: pick(s?.pickup_address_he, s?.pickup_address_en),
    announcement: s?.announcement_active ? pick(s?.announcement_he, s?.announcement_en) : null,
  };
}

async function buildEmail(type: string, orderId: string | null, businessName: string): Promise<{ subject: string; html: string; text: string }> {
  const admin = createAdminClient();
  if (!orderId) throw new Error(`notification ${type} has no order`);
  const { data: order } = await admin.from("orders").select("*, order_items(*)").eq("id", orderId).single();
  if (!order) throw new Error("order not found");

  if (type === "order_created") {
    // To the owner, always in Hebrew.
    const brand = await loadBrand("he");
    const adminUrl = `${brand.siteUrl}/he/admin/orders/${order.id}`;
    const items = order.order_items
      .map((i) => `• ${i.product_name_he}${i.variant_label_he ? ` (${i.variant_label_he})` : ""} × ${i.quantity} – ${i.line_total_agorot === null ? "מחיר בתיאום" : formatMoney(i.line_total_agorot, "he")}`)
      .join("\n");
    const text = [
      `הזמנה חדשה #${order.order_number}`,
      `שם: ${order.customer_name}`,
      `טלפון: ${order.customer_phone}`,
      order.customer_email ? `אימייל: ${order.customer_email}` : null,
      `אופן קבלה: ${order.fulfillment === "pickup" ? "איסוף עצמי" : `משלוח – ${order.delivery_address ?? ""}, ${order.delivery_city_name ?? ""}`}`,
      `תאריך: ${order.scheduled_date} ${order.scheduled_time.slice(0, 5)}`,
      "",
      items,
      "",
      `סה״כ${order.has_custom_pricing ? " (חלקי)" : ""}: ${formatMoney(order.total_agorot, "he")}`,
      order.notes ? `הערות: ${order.notes}` : null,
      "",
      `לצפייה במערכת הניהול: ${adminUrl}`,
    ]
      .filter((l) => l !== null)
      .join("\n");
    const phone = formatPhoneForDisplay(order.customer_phone);
    const customer = noteBoxHtml(
      "👤 פרטי הלקוח",
      `<strong>${esc(order.customer_name)}</strong><br><a href="tel:${esc(order.customer_phone)}" style="color:#49343c" dir="ltr">${esc(phone)}</a>${order.customer_email ? `<br><span dir="ltr">${esc(order.customer_email)}</span>` : ""}`,
      "he"
    );
    const body = `<p style="margin:0 0 6px;font-size:16px;text-align:center">התקבלה הזמנה חדשה באתר והיא ממתינה לאישורך.</p>
      ${customer}${orderSummaryHtml(order, "he", brand)}${buttonHtml(adminUrl, "לאישור ההזמנה במערכת הניהול")}`;
    const html = layoutHtml({ locale: "he", brand, preheader: `${order.customer_name} · ${formatMoney(order.total_agorot, "he")}`, title: `🎉 הזמנה חדשה #${order.order_number}`, bodyHtml: body });
    return { subject: `הזמנה חדשה #${order.order_number} – ${order.customer_name}`, html, text };
  }

  const locale = order.locale;
  const brand = await loadBrand(locale);
  const he = locale === "he";

  if (type === "order_confirmed") {
    const text = buildStatusMessage("confirmed", order.order_number, order.customer_name, locale, order.fulfillment, brand.whatsappPhone) + `\n\n${businessName}`;
    const bit = brand.whatsappPhone ? formatPhoneForDisplay(brand.whatsappPhone) : null;
    const cash = order.fulfillment === "delivery" ? (he ? "במזומן לשליח" : "Cash to the courier") : he ? "במזומן באיסוף" : "Cash at pickup";
    const pay = [
      `💵 ${cash}`,
      `🏦 ${he ? "בהעברה בנקאית" : "Bank transfer"}`,
      `📱 ${he ? "בביט" : "Bit"}${bit ? ` ${he ? "למספר" : "to"} <strong dir="ltr">${esc(bit)}</strong>` : ""}`,
    ].join("<br>");
    const body = `<p style="margin:0 0 6px;font-size:17px;text-align:center">${he ? `שלום ${esc(order.customer_name)},` : `Hi ${esc(order.customer_name)},`}</p>
      <p style="margin:0;font-size:16px;text-align:center;line-height:1.7">${he ? `שמחים לאשר את הזמנתך <strong>מספר ${order.order_number}</strong>.<br>אנחנו כבר מתחילים להכין אותה באהבה 🤍` : `We're happy to confirm your order <strong>no. ${order.order_number}</strong>.<br>We're already preparing it with love 🤍`}</p>
      ${orderSummaryHtml(order, locale, brand)}
      ${noteBoxHtml(he ? "אפשרויות תשלום" : "Payment options", pay, locale)}
      <p style="margin:0 0 8px;text-align:center;font-size:16px">${he ? "תודה שבחרת בנו!" : "Thank you for choosing us!"}</p>`;
    const title = he ? "הזמנתך התקבלה בהצלחה 🎂" : "Your order is confirmed 🎂";
    const html = layoutHtml({ locale, brand, preheader: he ? `הזמנה ${order.order_number} אושרה` : `Order ${order.order_number} confirmed`, title, bodyHtml: body });
    const subject = he ? `הזמנתך מספר ${order.order_number} התקבלה בהצלחה – ${businessName}` : `Your order no. ${order.order_number} was received – ${businessName}`;
    return { subject, html, text };
  }

  if (type === "order_cancelled") {
    const text = buildStatusMessage("cancelled", order.order_number, order.customer_name, locale) + `\n\n${businessName}`;
    const body = `<p style="margin:0 0 6px;font-size:17px;text-align:center">${he ? `שלום ${esc(order.customer_name)},` : `Hi ${esc(order.customer_name)},`}</p>
      <p style="margin:0 0 10px;font-size:16px;text-align:center;line-height:1.7">${he ? `לצערנו, עקב עומס עבודה לא נוכל לקבל את הזמנתכם (<strong>מספר ${order.order_number}</strong>).<br>נשמח לעמוד לשירותכם באהבה 💗` : `Unfortunately, due to a heavy workload we are unable to accept your order (<strong>no. ${order.order_number}</strong>).<br>We'd be happy to serve you with love 💗`}</p>
      ${brand.siteUrl ? buttonHtml(`${brand.siteUrl}/${locale}/products`, he ? "לקטלוג המלא" : "Browse the catalog") : ""}`;
    const html = layoutHtml({ locale, brand, preheader: he ? `לצערנו לא נוכל לקבל את הזמנה ${order.order_number}` : `We are unable to accept order ${order.order_number}`, title: he ? "עדכון לגבי ההזמנה" : "An update about your order", bodyHtml: body });
    const subject = he ? `עדכון לגבי הזמנה מספר ${order.order_number} – ${businessName}` : `An update about order no. ${order.order_number} – ${businessName}`;
    return { subject, html, text };
  }

  throw new Error(`unknown notification type ${type}`);
}
