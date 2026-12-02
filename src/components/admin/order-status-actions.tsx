"use client";

import { useTransition } from "react";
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

export function OrderStatusActions({
  orderId,
  status,
  confirmWhatsAppLink,
  hasEmail,
}: {
  orderId: string;
  status: OrderStatus;
  confirmWhatsAppLink: string;
  hasEmail: boolean;
}) {
  const [pending, start] = useTransition();
  const options = NEXT[status];
  if (options.length === 0) return <p className="text-sm text-muted-foreground">אין מעברי סטטוס נוספים.</p>;

  function change(s: OrderStatus, viaWhatsApp = true) {
    // Open the WhatsApp tab during the click itself (browsers block pop-ups opened later),
    // then point it at the message once the status change succeeded.
    const waTab = s === "confirmed" && viaWhatsApp ? window.open("about:blank", "_blank") : null;
    start(async () => {
      let r: Awaited<ReturnType<typeof updateOrderStatus>>;
      try {
        r = await updateOrderStatus(orderId, s);
      } catch (e) {
        // Usually a page left open from before the latest site update.
        console.error(e);
        waTab?.close();
        toast.error("האתר התעדכן בזמן שהדף היה פתוח. רענני את הדף (F5) ונסי שוב.", { duration: 10000 });
        return;
      }
      if (!r.ok) {
        waTab?.close();
        toast.error(r.error);
        return;
      }
      if (s === "confirmed" && !viaWhatsApp) {
        toast.success("ההזמנה אושרה ונשלח מייל ללקוח.");
      } else if (s === "confirmed") {
        if (waTab) waTab.location.href = confirmWhatsAppLink;
        else window.location.href = confirmWhatsAppLink;
        toast.success(hasEmail ? "ההזמנה אושרה. נפתח WhatsApp עם ההודעה ללקוח, ונשלח גם אימייל." : "ההזמנה אושרה. נפתח WhatsApp עם ההודעה ללקוח, לחצי שם על שליחה.");
      } else {
        toast.success(r.message);
      }
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {status === "pending" && hasEmail && (
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => change("confirmed", false)}>
            אישור ושליחה במייל בלבד
          </Button>
        )}
        {options.map((s) => (
          <Button key={s} size="sm" variant={s === "cancelled" ? "destructive" : s === "pending" ? "outline" : "default"} disabled={pending} onClick={() => change(s)}>
            {s === "cancelled" ? "ביטול הזמנה" : s === "pending" ? "פתיחה מחדש" : s === "confirmed" ? (hasEmail ? "אישור ושליחה ב-WhatsApp (וגם במייל)" : "אישור ושליחה ב-WhatsApp") : `סימון: ${STATUS_HE[s]}`}
          </Button>
        ))}
      </div>
      {status === "pending" && (
        <p className="text-xs text-muted-foreground">
          {hasEmail
            ? "ללקוח יש מייל: בכל אישור נשלח אליו אוטומטית מייל „הזמנתך התקבלה בהצלחה” עם אפשרויות התשלום. אם יש לו גם WhatsApp, בחרי באישור עם WhatsApp ולחצי שם על שליחה."
            : "ללקוח אין מייל: באישור ייפתח WhatsApp עם ההודעה „הזמנתך התקבלה בהצלחה” ואפשרויות התשלום. ההודעה נשלחת רק אחרי שתלחצי שם על שליחה."}
        </p>
      )}
    </div>
  );
}
