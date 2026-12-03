import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

function hex(bytes: ArrayBuffer) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function validSignature(body: string, signature: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return safeEqual(hex(digest), signature.toLowerCase());
}
function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return respond({ success: false, message: "Method not allowed." }, 405);
  try {
    const secret = Deno.env.get("PAYSTACK_SECRET_KEY");
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const signature = req.headers.get("x-paystack-signature") || "";
    if (!secret || !url || !serviceKey || !signature) return respond({ success: false, message: "Webhook is not configured." }, 503);

    const rawBody = await req.text();
    if (!await validSignature(rawBody, signature, secret)) return respond({ success: false, message: "Invalid webhook signature." }, 401);
    const event = JSON.parse(rawBody);
    const reference = event?.data?.reference;
    if (!reference) return respond({ success: true, ignored: true });

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    if (event.event !== "charge.success") return respond({ success: true, ignored: true });

    const { data: payment, error: paymentError } = await admin.from("artist_payments")
      .select("reference,amount_minor,currency,status").eq("reference", reference).maybeSingle();
    if (paymentError) throw paymentError;
    if (!payment) return respond({ success: true, ignored: true });

    const paystackResponse = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    });
    const paystack = await paystackResponse.json().catch(() => ({}));
    const transaction = paystack?.data;
    if (!paystackResponse.ok || paystack.status !== true || transaction?.status !== "success"
      || transaction.reference !== reference
      || Number(transaction.amount) !== Number(payment.amount_minor)
      || String(transaction.currency).toUpperCase() !== String(payment.currency).toUpperCase()) {
      return respond({ success: false, message: "Paystack verification did not match the pending payment." }, 409);
    }

    const { error: activationError } = await admin.rpc("activate_artist_subscription", {
      p_reference: reference,
      p_verified_amount_minor: Number(transaction.amount),
      p_verified_currency: String(transaction.currency),
      p_paystack_transaction_id: String(transaction.id ?? ""),
    });
    if (activationError) throw activationError;
    return respond({ success: true, processed: true });
  } catch (error) {
    console.error("handle-artist-subscription-webhook error:", error);
    return respond({ success: false, message: "Could not process this payment notification." }, 500);
  }
});