"use client";

import { useState, useTransition } from "react";
import { MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { updateOrderStatus } from "@/lib/admin/orders-actions";
import type { OrderStatus } from "@/types/database";
import { STATUS_HE } from "./status-badge";

const NEXT: Record<OrderStatus, OrderStatus[]> = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["in_preparation", "ready", "completed", "cancelled"],
  in_preparation: ["ready", "completed", "cancelled"],
  ready: ["completed", "cancelled"],
  completed: [],
  cancelled: ["pending"],
};

/**
 * Status buttons for an order. After confirming or cancelling, a green WhatsApp
 * button appears with the customer message ready. It is a plain link the owner
 * clicks herself, so browsers never block it (unlike pop-ups opened by code).
 * Customers who left an email also get the message by email automatically.
 */
export function OrderStatusActions({
  orderId,
  status,
  confirmWhatsAppLink,
  cancelWhatsAppLink,
  hasEmail,
}: {
  orderId: string;
  status: OrderStatus;
  confirmWhatsAppLink: string;
  cancelWhatsAppLink: string;
  hasEmail: boolean;
}) {
  const [pending, start] = useTransition();
  const [sendNow, setSendNow] = useState<{ kind: "confirmed" | "cancelled"; link: string } | null>(null);
  const options = NEXT[status];

  function change(s: OrderStatus) {
    if (s === "cancelled" && !window.confirm("לבטל את ההזמנה?")) return;
    start(async () => {
      let r: Awaited<ReturnType<typeof updateOrderStatus>>;
      try {
        r = await updateOrderStatus(orderId, s);
      } catch (e) {
        // Usually a page left open from before the latest site update.
        console.error(e);
        toast.error("האתר התעדכן בזמן שהדף היה פתוח. רענני את הדף (F5) ונסי שוב.", { duration: 10000 });
        return;
      }
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      if (s === "confirmed" || s === "cancelled") {
        setSendNow({ kind: s, link: s === "confirmed" ? confirmWhatsAppLink : cancelWhatsAppLink });
        toast.success(s === "confirmed" ? "ההזמנה אושרה" : "ההזמנה בוטלה");
      } else {
        setSendNow(null);
        toast.success(r.message);
      }
    });
  }

  return (
    <div className="space-y-3">
      {sendNow && (
        <div className="space-y-2 rounded-xl border-2 border-[#25D366] bg-[#25D366]/10 p-4">
          <p className="text-sm font-medium">
            {sendNow.kind === "confirmed" ? "ההזמנה אושרה." : "ההזמנה בוטלה."} {hasEmail ? "נשלח גם מייל ללקוח." : ""}
          </p>
          <Button asChild size="lg" className="w-full bg-[#25D366] text-white hover:bg-[#1fb857]">
            <a href={sendNow.link} target="_blank" rel="noopener" onClick={() => setTimeout(() => setSendNow(null), 500)}>
              <MessageCircle className="size-5" aria-hidden />
              {sendNow.kind === "confirmed" ? "שליחת הודעת אישור ללקוח ב-WhatsApp" : "שליחת הודעת ביטול ללקוח ב-WhatsApp"}
            </a>
          </Button>
          <p className="text-xs text-muted-foreground">ייפתח WhatsApp עם ההודעה מוכנה. ההודעה יוצאת רק אחרי שלוחצים שם על כפתור השליחה ➤.</p>
        </div>
      )}

      {options.length === 0 ? (
        <p className="text-sm text-muted-foreground">אין מעברי סטטוס נוספים.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {options.map((s) => (
            <Button key={s} size="sm" variant={s === "cancelled" ? "destructive" : s === "pending" ? "outline" : "default"} disabled={pending} onClick={() => change(s)}>
              {s === "cancelled" ? "ביטול הזמנה" : s === "pending" ? "פתיחה מחדש" : s === "confirmed" ? "אישור ההזמנה" : `סימון: ${STATUS_HE[s]}`}
            </Button>
          ))}
        </div>
      )}

      {status === "pending" && (
        <p className="text-xs text-muted-foreground">
          {hasEmail
            ? "ללקוח יש מייל: באישור יישלח אליו אוטומטית מייל „הזמנתך התקבלה בהצלחה” עם אפשרויות התשלום. אחר כך יופיע כפתור לשליחה גם ב-WhatsApp."
            : "ללקוח אין מייל: אחרי האישור יופיע כפתור ירוק לשליחת ההודעה ב-WhatsApp."}
        </p>
      )}
    </div>
  );
}
