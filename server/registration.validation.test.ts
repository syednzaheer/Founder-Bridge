import { describe, expect, it } from "vitest";
import { paymentReferenceInput, registrationInput } from "./registration";

describe("registration and payment input validation", () => {
  it("accepts IDs in the generated format, including nanoid separators", () => {
    expect(paymentReferenceInput.safeParse({ registrationId: "FB-123456789_", transactionReference: "123456789012" }).success).toBe(true);
  });

  it("rejects malformed registration IDs and short transaction references", () => {
    expect(paymentReferenceInput.safeParse({ registrationId: "FB-invalid", transactionReference: "123456789012" }).success).toBe(false);
    expect(paymentReferenceInput.safeParse({ registrationId: "FB-123456789_", transactionReference: "1234" }).success).toBe(false);
  });

  it("requires exactly the participant count declared by the team size", () => {
    const input = {
      registrationType: "team",
      teamSize: 2,
      teamName: "Team One",
      participants: [{ fullName: "A Person", phone: "9876543210", email: "a@example.com", emergencyContact: "9876543211", whatsappConsent: false }],
      ideaTitle: "A valid idea",
      ideaDescription: "A sufficiently long description for the project idea.",
      informationConfirmed: true,
    };
    expect(registrationInput.safeParse(input).success).toBe(false);
  });
});
