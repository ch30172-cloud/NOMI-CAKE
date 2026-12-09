import { formatMoney } from "@/lib/pricing/money";
import { formatPhoneForDisplay, toWhatsAppDigits } from "@/lib/whatsapp/phone";

/**
 * Branded HTML emails (table layout + inline styles, so Gmail/Outlook/phones render them the same).
 * Every value that comes from a customer or the database is escaped here.
 */

const C = {
  bg: "#fff9f7",
  card: "#ffffff",
  cream: "#fbf6f1",
  blush: "#f7dde5",
  rose: "#d98fa6",
  roseDeep: "#b76e86",
  text: "#49343c",
  muted: "#7d6670",
  border: "#f0dfe5",
  whatsapp: "#25D366",
};

export function esc(s: string | number | null | undefined): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

type Locale = "he" | "en";

export interface EmailOrder {
  order_number: number;
  customer_name: string;
  customer_phone?: string;
  customer_email?: string | null;
  fulfillment: "pickup" | "delivery";
  delivery_address?: string | null;
  delivery_city_name?: string | null;
  scheduled_date: string;
  scheduled_time: string;
  subtotal_agorot: number;
  discount_agorot: number;
  delivery_fee_agorot: number;
  total_agorot: number;
  has_custom_pricing: boolean;
  coupon_code?: string | null;
  notes?: string | null;
  order_items: Array<{
    product_name_he: string;
    product_name_en: string | null;
    variant_label_he: string | null;
    variant_label_en: string | null;
    quantity: number;
    line_total_agorot: number | null;
    notes?: string | null;
  }>;
}

export interface Brand {
  businessName: string;
  tagline: string;
  siteUrl: string;
  whatsappPhone: string | null;
  pickupAddress: string | null;
  announcement: string | null;
}

const T = {
  he: {
    orderNo: "מספר הזמנה",
    details: "פרטי ההזמנה",
    date: "תאריך",
    time: "שעה",
    pickup: "איסוף עצמי",
    delivery: "משלוח",
    address: "כתובת",
    pickupAt: "כתובת לאיסוף",
    subtotal: "סכום ביניים",
    discount: "הנחה",
    deliveryFee: "משלוח",
    free: "חינם",
    total: "סה״כ לתשלום",
    partialTotal: "סכום ידוע (ללא פריטים בתיאום)",
    quoted: "בתיאום אישי",
    notes: "הערות",
    questions: "יש שאלה? כתבו לנו ב-WhatsApp",
    visit: "לאתר",
  },
  en: {
    orderNo: "Order no.",
    details: "Order details",
    date: "Date",
    time: "Time",
    pickup: "Pickup",
    delivery: "Delivery",
    address: "Address",
    pickupAt: "Pickup address",
    subtotal: "Subtotal",
    discount: "Discount",
    deliveryFee: "Delivery",
    free: "Free",
    total: "Total to pay",
    partialTotal: "Known amount (excluding quoted items)",
    quoted: "to be quoted",
    notes: "Notes",
    questions: "Questions? Message us on WhatsApp",
    visit: "Visit the site",
  },
} as const;

function formatDate(d: string, locale: Locale): string {
  const dt = new Date(`${d}T12:00:00Z`);
  return new Intl.DateTimeFormat(locale === "he" ? "he-IL" : "en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jerusalem" }).format(dt);
}

/** Order summary card: items, date/time, fulfillment and totals. */
export function orderSummaryHtml(o: EmailOrder, locale: Locale, brand: Brand): string {
  const t = T[locale];
  const align = locale === "he" ? "right" : "left";
  const opp = locale === "he" ? "left" : "right";
  const row = (label: string, value: string, strong = false) =>
    `<tr><td style="padding:6px 0;color:${strong ? C.text : C.muted};font-size:${strong ? 17 : 15}px;${strong ? "font-weight:bold;" : ""}text-align:${align}">${label}</td><td style="padding:6px 0;color:${C.text};font-size:${strong ? 17 : 15}px;${strong ? "font-weight:bold;" : ""}text-align:${opp};white-space:nowrap">${value}</td></tr>`;

  const items = o.order_items
    .map((i) => {
      const name = locale === "en" && i.product_name_en ? i.product_name_en : i.product_name_he;
      const variant = locale === "en" && i.variant_label_en ? i.variant_label_en : i.variant_label_he;
      const price = i.line_total_agorot === null ? t.quoted : formatMoney(i.line_total_agorot, locale);
      return `<tr>
        <td style="padding:10px 0;border-bottom:1px solid ${C.border};text-align:${align};font-size:15px;color:${C.text}">
          <strong>${esc(name)}</strong>${variant ? ` <span style="color:${C.muted}">(${esc(variant)})</span>` : ""} <span style="color:${C.muted}">× ${i.quantity}</span>
          ${i.notes ? `<div style="font-size:13px;color:${C.muted};margin-top:2px">${esc(i.notes)}</div>` : ""}
        </td>
        <td style="padding:10px 0;border-bottom:1px solid ${C.border};text-align:${opp};font-size:15px;color:${C.text};white-space:nowrap;vertical-align:top">${esc(price)}</td>
      </tr>`;
    })
    .join("");

  const where =
    o.fulfillment === "delivery"
      ? row(`🚚 ${t.delivery}`, esc([o.delivery_address, o.delivery_city_name].filter(Boolean).join(", ")))
      : row(`🏠 ${t.pickup}`, esc(brand.pickupAddress ?? ""));

  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.cream};border-radius:14px;margin:20px 0">
    <tr><td style="padding:18px 20px">
      <div style="font-size:13px;letter-spacing:1px;color:${C.roseDeep};font-weight:bold;text-align:${align};margin-bottom:6px">${t.details}</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${row(`📅 ${t.date}`, esc(formatDate(o.scheduled_date, locale)))}
        ${row(`🕙 ${t.time}`, esc(o.scheduled_time.slice(0, 5)))}
        ${where}
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px;border-top:1px solid ${C.border}">${items}</table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px">
        ${row(t.subtotal, esc(formatMoney(o.subtotal_agorot, locale)))}
        ${o.discount_agorot > 0 ? row(`${t.discount}${o.coupon_code ? ` (${esc(o.coupon_code)})` : ""}`, `-${esc(formatMoney(o.discount_agorot, locale))}`) : ""}
        ${o.fulfillment === "delivery" ? row(t.deliveryFee, o.delivery_fee_agorot === 0 ? `<span style="color:#2e7d4f;font-weight:bold">${t.free}</span>` : esc(formatMoney(o.delivery_fee_agorot, locale))) : ""}
        <tr><td colspan="2" style="border-top:2px solid ${C.rose};padding-top:4px"></td></tr>
        ${row(o.has_custom_pricing ? t.partialTotal : t.total, esc(formatMoney(o.total_agorot, locale)), true)}
      </table>
      ${o.notes ? `<div style="margin-top:10px;font-size:14px;color:${C.muted};text-align:${align}">${t.notes}: ${esc(o.notes)}</div>` : ""}
    </td></tr>
  </table>`;
}

/** Rounded button that works in every mail client. */
export function buttonHtml(href: string, label: string, color: string = C.roseDeep): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:22px auto"><tr>
    <td style="background:${color};border-radius:999px;text-align:center">
      <a href="${esc(href)}" target="_blank" style="display:inline-block;padding:13px 30px;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none;border-radius:999px">${label}</a>
    </td></tr></table>`;
}

export function whatsappButtonHtml(brand: Brand, locale: Locale): string {
  if (!brand.whatsappPhone) return "";
  return buttonHtml(`https://wa.me/${toWhatsAppDigits(brand.whatsappPhone)}`, `💬 ${T[locale].questions}`, C.whatsapp);
}

/** A soft highlighted box (e.g. payment options). */
export function noteBoxHtml(title: string, bodyHtml: string, locale: Locale): string {
  const align = locale === "he" ? "right" : "left";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.blush};border-radius:14px;margin:20px 0">
    <tr><td style="padding:16px 20px;text-align:${align};color:${C.text};font-size:15px;line-height:1.7">
      <div style="font-weight:bold;color:${C.roseDeep};font-size:16px;margin-bottom:6px">${title}</div>${bodyHtml}
    </td></tr></table>`;
}

/** Full email document around the given content. */
export function layoutHtml(opts: { locale: Locale; brand: Brand; preheader: string; title: string; bodyHtml: string }): string {
  const { locale, brand } = opts;
  const dir = locale === "he" ? "rtl" : "ltr";
  const align = locale === "he" ? "right" : "left";
  const logo = brand.siteUrl ? `${brand.siteUrl}/branding/logo-original.jpg` : "";
  const phone = brand.whatsappPhone ? formatPhoneForDisplay(brand.whatsappPhone) : "";
  return `<!DOCTYPE html>
<html lang="${locale}" dir="${dir}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(opts.title)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};font-family:Arial,'Segoe UI',Helvetica,sans-serif;color:${C.text}">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(opts.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg}">
    <tr><td align="center" style="padding:24px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${C.card};border-radius:20px;overflow:hidden;border:1px solid ${C.border}" dir="${dir}">
        <tr><td style="background:${C.cream};padding:22px 20px;text-align:center;border-bottom:3px solid ${C.blush}">
          ${
            logo
              ? `<a href="${esc(brand.siteUrl)}" target="_blank"><img src="${esc(logo)}" width="220" alt="${esc(brand.businessName)}" style="display:block;margin:0 auto;width:220px;max-width:80%;height:auto;border:0;border-radius:8px"></a>`
              : `<div style="font-size:26px;color:${C.text}">${esc(brand.businessName)}</div>`
          }
        </td></tr>
        <tr><td style="padding:28px 26px 8px;text-align:${align}">
          <h1 style="margin:0 0 14px;font-size:24px;line-height:1.3;color:${C.roseDeep};font-weight:normal;text-align:center">${opts.title}</h1>
          ${opts.bodyHtml}
        </td></tr>
        <tr><td style="padding:18px 26px 26px;text-align:center;color:${C.muted};font-size:13px;line-height:1.7;border-top:1px solid ${C.border}">
          <div style="font-size:15px;color:${C.text};letter-spacing:1px" dir="ltr">${esc(brand.businessName)}</div>
          <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase" dir="ltr">${esc(brand.tagline)}</div>
          ${brand.pickupAddress ? `<div style="margin-top:8px">${esc(brand.pickupAddress)}</div>` : ""}
          ${phone ? `<div dir="ltr">${esc(phone)}</div>` : ""}
          ${brand.announcement ? `<div style="margin-top:8px;font-size:12px">${esc(brand.announcement)}</div>` : ""}
          ${brand.siteUrl ? `<div style="margin-top:8px"><a href="${esc(brand.siteUrl)}" target="_blank" style="color:${C.roseDeep}">${T[locale].visit}</a></div>` : ""}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export const EMAIL_COLORS = C;
