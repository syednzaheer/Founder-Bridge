import { describe, expect, it } from "vitest";
import QRCode from "qrcode";
import { buildPaymentUpiIntent, PAYMENT_PAYEE_NAME, PAYMENT_UPI_ID } from "../client/src/lib/payment";

describe("registration payment QR", () => {
  it("encodes the registered payee, INR 150, and this registration reference", async () => {
    const registrationId = "FB-123456789_";
    const intent = buildPaymentUpiIntent(registrationId);
    const params = new URL(intent).searchParams;
    expect(params.get("pa")).toBe(PAYMENT_UPI_ID);
    expect(params.get("pn")).toBe(PAYMENT_PAYEE_NAME);
    expect(params.get("am")).toBe("150.00");
    expect(params.get("cu")).toBe("INR");
    expect(params.get("tn")).toBe(`FounderBridge ${registrationId}`);
    expect(await QRCode.toDataURL(intent)).toMatch(/^data:image\/png;base64,/);
  });
});
