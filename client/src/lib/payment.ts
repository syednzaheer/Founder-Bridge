export const PAYMENT_UPI_ID = "aunisa@axl";
export const PAYMENT_PAYEE_NAME = "ASHRAF UNNISA";

export function buildPaymentUpiIntent(registrationId: string) {
  const params = new URLSearchParams({
    pa: PAYMENT_UPI_ID,
    pn: PAYMENT_PAYEE_NAME,
    am: "150.00",
    cu: "INR",
    tn: `FounderBridge ${registrationId}`,
  });
  return `upi://pay?${params.toString()}`;
}
