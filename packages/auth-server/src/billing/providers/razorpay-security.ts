import { createHmac, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";

export type RazorpayClient = InstanceType<typeof Razorpay>;

export interface RazorpayApiCredentials {
  keyId: string;
  keySecret: string;
}

function requiredEnvironmentValue(
  env: NodeJS.ProcessEnv,
  name: string,
): string {
  const value = env[name]?.trim();

  if (!value) {
    throw new Error(`Missing required server environment variable: ${name}`);
  }

  return value;
}

export function getRazorpayApiCredentials(
  env: NodeJS.ProcessEnv = process.env,
): RazorpayApiCredentials {
  return {
    keyId: requiredEnvironmentValue(env, "RAZORPAY_KEY_ID"),
    keySecret: requiredEnvironmentValue(env, "RAZORPAY_KEY_SECRET"),
  };
}

export function getRazorpayWebhookSecret(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return requiredEnvironmentValue(env, "RAZORPAY_WEBHOOK_SECRET");
}

export function createRazorpayClient(
  env: NodeJS.ProcessEnv = process.env,
): RazorpayClient {
  const credentials = getRazorpayApiCredentials(env);

  return new Razorpay({
    key_id: credentials.keyId,
    key_secret: credentials.keySecret,
  });
}

function verifyHmacSha256(
  message: string,
  signature: string,
  secret: string,
): boolean {
  if (
    typeof message !== "string" ||
    typeof signature !== "string" ||
    typeof secret !== "string" ||
    !secret ||
    !/^[a-f0-9]{64}$/i.test(signature)
  ) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(message, "utf8")
    .digest();

  const supplied = Buffer.from(signature, "hex");

  return (
    supplied.length === expected.length &&
    timingSafeEqual(expected, supplied)
  );
}

export function verifyRazorpayPaymentSignature(input: {
  orderId: string;
  paymentId: string;
  signature: string;
  secret: string;
}): boolean {
  if (!input.orderId || !input.paymentId) {
    return false;
  }

  return verifyHmacSha256(
    `${input.orderId}|${input.paymentId}`,
    input.signature,
    input.secret,
  );
}

export function verifyRazorpaySubscriptionSignature(input: {
  subscriptionId: string;
  paymentId: string;
  signature: string;
  secret: string;
}): boolean {
  if (!input.subscriptionId || !input.paymentId) {
    return false;
  }

  return verifyHmacSha256(
    `${input.subscriptionId}|${input.paymentId}`,
    input.signature,
    input.secret,
  );
}

export function verifyRazorpayWebhookSignature(input: {
  rawBody: string;
  signature: string;
  secret: string;
}): boolean {
  return verifyHmacSha256(
    input.rawBody,
    input.signature,
    input.secret,
  );
}
