import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return respond({ success: false, message: "Method not allowed." }, 405);

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return respond({ success: false, message: "Sign in is required." }, 401);
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const paystackKey = Deno.env.get("PAYSTACK_SECRET_KEY");
    if (!url || !anonKey || !serviceKey || !paystackKey) return respond({ success: false, message: "Payment verification is not configured." }, 503);

    const authClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: authError } = await authClient.auth.getUser();
    const user = userData?.user;
    if (authError || !user) return respond({ success: false, message: "Your session is invalid. Please sign in again." }, 401);

    const body = await req.json().catch(() => ({}));
    const reference = typeof body.reference === "string" ? body.reference.trim() : "";
    if (!reference) return respond({ success: false, message: "Payment reference is required." }, 400);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: payment, error: paymentError } = await admin.from("artist_payments")
      .select("id,user_id,plan_id,reference,amount_minor,currency,status")
      .eq("reference", reference).eq("user_id", user.id).maybeSingle();
    if (paymentError) throw paymentError;
    if (!payment) return respond({ success: false, message: "This payment does not belong to the signed-in account." }, 404);

    if (payment.status === "success") {
      const { data: subscription } = await admin.from("artist_subscriptions")
        .select("status,started_at,ends_at,plan_id").eq("user_id", user.id).maybeSingle();
      return respond({ success: true, already_processed: true, role: "artist", subscription });
    }
    if (payment.status !== "pending") return respond({ success: false, message: "This payment is no longer pending." }, 409);

    const paystackResponse = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${paystackKey}`, "Content-Type": "application/json" },
    });
    const paystack = await paystackResponse.json().catch(() => ({}));
    const transaction = paystack?.data;
    if (!paystackResponse.ok || paystack.status !== true || transaction?.status !== "success") {
      return respond({ success: false, message: "Paystack has not confirmed a successful payment yet." }, 402);
    }
    if (transaction.reference !== reference
      || Number(transaction.amount) !== Number(payment.amount_minor)
      || String(transaction.currency).toUpperCase() !== String(payment.currency).toUpperCase()
      || (transaction.customer?.email && String(transaction.customer.email).toLowerCase() !== String(user.email || "").toLowerCase())) {
      return respond({ success: false, message: "The verified transaction does not match this account and subscription payment." }, 409);
    }

    const { data: activation, error: activationError } = await admin.rpc("activate_artist_subscription", {
      p_reference: reference,
      p_verified_amount_minor: Number(transaction.amount),
      p_verified_currency: String(transaction.currency),
      p_paystack_transaction_id: String(transaction.id ?? ""),
    });
    if (activationError) throw activationError;

    const { data: subscription, error: subscriptionError } = await admin.from("artist_subscriptions")
      .select("status,started_at,ends_at,plan_id").eq("user_id", user.id).maybeSingle();
    if (subscriptionError) throw subscriptionError;

    return respond({ success: true, activation, role: activation?.role || "artist", subscription });
  } catch (error) {
    console.error("verify-artist-subscription error:", error);
    return respond({ success: false, message: "Could not verify the Artist subscription payment." }, 500);
  }
});