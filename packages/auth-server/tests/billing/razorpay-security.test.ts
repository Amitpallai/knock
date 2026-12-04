import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  getRazorpayApiCredentials,
  getRazorpayWebhookSecret,
  verifyRazorpayPaymentSignature,
  verifyRazorpaySubscriptionSignature,
  verifyRazorpayWebhookSignature,
} from "../../src/billing/providers/razorpay-security";

const secret = "test_secret_for_unit_tests_only";

function sign(message: string): string {
  return createHmac("sha256", secret)
    .update(message, "utf8")
    .digest("hex");
}

describe("Razorpay security helpers", () => {
  it("reads API credentials from server environment values", () => {
    expect(
      getRazorpayApiCredentials({
        RAZORPAY_KEY_ID: "rzp_test_example",
        RAZORPAY_KEY_SECRET: secret,
      } as NodeJS.ProcessEnv),
    ).toEqual({
      keyId: "rzp_test_example",
      keySecret: secret,
    });
  });

  it("rejects missing API credentials", () => {
    expect(() =>
      getRazorpayApiCredentials({} as NodeJS.ProcessEnv),
    ).toThrow("RAZORPAY_KEY_ID");

    expect(() =>
      getRazorpayApiCredentials({
        RAZORPAY_KEY_ID: "rzp_test_example",
      } as NodeJS.ProcessEnv),
    ).toThrow("RAZORPAY_KEY_SECRET");
  });

  it("reads the webhook secret separately", () => {
    expect(
      getRazorpayWebhookSecret({
        RAZORPAY_WEBHOOK_SECRET: secret,
      } as NodeJS.ProcessEnv),
    ).toBe(secret);

    expect(() =>
      getRazorpayWebhookSecret({} as NodeJS.ProcessEnv),
    ).toThrow("RAZORPAY_WEBHOOK_SECRET");
  });

  it("verifies a valid checkout payment signature", () => {
    const orderId = "order_test_123";
    const paymentId = "pay_test_456";

    expect(
      verifyRazorpayPaymentSignature({
        orderId,
        paymentId,
        signature: sign(`${orderId}|${paymentId}`),
        secret,
      }),
    ).toBe(true);
  });

  it("rejects invalid checkout payment signatures", () => {
    expect(
      verifyRazorpayPaymentSignature({
        orderId: "order_test_123",
        paymentId: "pay_test_456",
        signature: "invalid",
        secret,
      }),
    ).toBe(false);
  });

  it("verifies a valid subscription payment signature", () => {
    const subscriptionId = "sub_test_123";
    const paymentId = "pay_test_456";

    expect(
      verifyRazorpaySubscriptionSignature({
        subscriptionId,
        paymentId,
        signature: sign(`${subscriptionId}|${paymentId}`),
        secret,
      }),
    ).toBe(true);
  });

  it("verifies a webhook signature against the exact raw body", () => {
    const rawBody = '{"event":"payment.captured","payload":{}}';

    expect(
      verifyRazorpayWebhookSignature({
        rawBody,
        signature: sign(rawBody),
        secret,
      }),
    ).toBe(true);
  });

  it("rejects a webhook signature when the body changes", () => {
    const rawBody = '{"event":"payment.captured"}';

    expect(
      verifyRazorpayWebhookSignature({
        rawBody: `${rawBody} `,
        signature: sign(rawBody),
        secret,
      }),
    ).toBe(false);
  });

  it("rejects malformed signatures and missing identifiers", () => {
    expect(
      verifyRazorpayPaymentSignature({
        orderId: "",
        paymentId: "pay_test_456",
        signature: sign("|pay_test_456"),
        secret,
      }),
    ).toBe(false);

    expect(
      verifyRazorpayWebhookSignature({
        rawBody: "{}",
        signature: "not-a-hex-signature",
        secret,
      }),
    ).toBe(false);
  });
});
