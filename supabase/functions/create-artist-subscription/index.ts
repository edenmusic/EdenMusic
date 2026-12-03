import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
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
    if (!url || !anonKey || !serviceKey || !paystackKey) {
      return respond({ success: false, message: "Subscription payments are not configured on the server." }, 503);
    }

    const authClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: authError } = await authClient.auth.getUser();
    const user = userData?.user;
    if (authError || !user) return respond({ success: false, message: "Your session is invalid. Please sign in again." }, 401);

    const body = await req.json().catch(() => ({}));
    const planId = typeof body.plan_id === "string" ? body.plan_id.trim() : "";
    if (!planId) return respond({ success: false, message: "Choose an Artist subscription plan." }, 400);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const [{ data: profile, error: profileError }, { data: plan, error: planError }] = await Promise.all([
      admin.from("profiles").select("role").eq("user_id", user.id).maybeSingle(),
      admin.from("artist_plans").select("id,name,duration_days,amount_minor,currency").eq("id", planId).eq("is_active", true).maybeSingle(),
    ]);
    if (profileError) throw profileError;
    if (!profile || !["fan", "artist"].includes(profile.role)) {
      return respond({ success: false, message: "This account cannot purchase an Artist subscription." }, 403);
    }
    if (planError) throw planError;
    if (!plan) return respond({ success: false, message: "That subscription plan is unavailable." }, 404);

    const reference = "eden_artist_" + crypto.randomUUID().replaceAll("-", "");
    const { error: paymentInsertError } = await admin.from("artist_payments").insert({
      user_id: user.id,
      plan_id: plan.id,
      reference,
      amount_minor: plan.amount_minor,
      duration_days: plan.duration_days,
      currency: plan.currency,
      status: "pending",
    });
    if (paymentInsertError) throw paymentInsertError;

    const origin = req.headers.get("origin");
    const callbackUrl = origin ? `${origin.replace(/\/$/, "")}/?artist_payment=1` : undefined;
    const paystackResponse = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${paystackKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: user.email,
        amount: plan.amount_minor,
        currency: plan.currency,
        reference,
        metadata: { purpose: "artist_subscription", user_id: user.id, plan_id: plan.id },
        ...(callbackUrl ? { callback_url: callbackUrl } : {}),
      }),
    });
    const paystack = await paystackResponse.json().catch(() => ({}));
    if (!paystackResponse.ok || paystack.status !== true || !paystack.data?.authorization_url) {
      await admin.from("artist_payments").update({ status: "failed", updated_at: new Date().toISOString() }).eq("reference", reference);
      return respond({ success: false, message: paystack.message || "Paystack could not initialize this payment." }, 502);
    }

    const { error: updateError } = await admin.from("artist_payments").update({
      authorization_url: paystack.data.authorization_url,
      access_code: paystack.data.access_code,
      updated_at: new Date().toISOString(),
    }).eq("reference", reference);
    if (updateError) throw updateError;

    return respond({
      success: true,
      reference,
      authorization_url: paystack.data.authorization_url,
      plan: { id: plan.id, name: plan.name, duration_days: plan.duration_days, amount_minor: plan.amount_minor, currency: plan.currency },
    });
  } catch (error) {
    console.error("create-artist-subscription error:", error);
    return respond({ success: false, message: "Could not start the Artist subscription payment." }, 500);
  }
});