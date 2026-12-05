import { currency, type OrderAdjustment } from "../lib/model";

export default function OrderAmounts({
  adjustments,
  tax = 0,
  giftCard = 0,
  gross,
  total,
  paid = false,
}: {
  adjustments: OrderAdjustment[];
  tax?: number;
  giftCard?: number;
  gross: number;
  total: number;
  paid?: boolean;
}) {
  const payments = adjustments.filter((a) => a.kind === "payment");
  const excess =
    giftCard + payments.reduce((sum, a) => sum + a.amount, 0) - gross;
  return (
    <>
      {tax > 0 && (
        <div>
          Sales tax <span>{currency(tax)}</span>
        </div>
      )}
      {adjustments
        .filter((a) => a.kind === "charge")
        .map((a, i) => (
          <div key={i}>
            {a.name || "Charge"} <span>{currency(a.amount)}</span>
          </div>
        ))}
      <div>
        <strong>Order total</strong>
        <strong>{currency(gross)}</strong>
      </div>
      {giftCard > 0 && (
        <div>
          Gift card payment <span>{currency(-giftCard)}</span>
        </div>
      )}
      {payments.map((a, i) => (
        <div key={i}>
          {a.name || "Payment"} <span>{currency(-a.amount)}</span>
        </div>
      ))}
      {excess > 0 && (
        <div>
          Unapplied payment <span>{currency(excess)}</span>
        </div>
      )}
      {(giftCard > 0 || payments.length > 0) && (
        <div>
          <strong>{paid ? "Settled by payout" : "Amount due"}</strong>
          <strong>{currency(total)}</strong>
        </div>
      )}
    </>
  );
}
