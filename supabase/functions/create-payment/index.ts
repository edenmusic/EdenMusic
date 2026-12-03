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
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const paystackKey = Deno.env.get("PAYSTACK_SECRET_KEY");
    if (!token) return respond({ success: false, message: "Sign in is required." }, 401);
    if (!url || !serviceKey || !paystackKey) return respond({ success: false, message: "Payment service is not configured." }, 503);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) return respond({ success: false, message: "Your session is invalid." }, 401);

    const body = await req.json().catch(() => ({}));
    const reference = typeof body.reference === "string" ? body.reference.trim() : "";
    if (!reference) return respond({ success: false, message: "Order payment reference is required." }, 400);

    let order: any = null;
    let item: any = null;
    let orderType = "";
    if (reference.startsWith("EDEN-EVENT-")) {
      const id = reference.slice("EDEN-EVENT-".length);
      const { data, error } = await admin.from("event_orders").select("id,user_id,event_id,quantity,total_amount,currency,payment_status,payment_reference,order_status").eq("id", id).eq("user_id", user.id).maybeSingle();
      if (error) throw error;
      order = data;
      orderType = "event";
      if (order) {
        const { data: event, error: eventError } = await admin.from("upcoming_events").select("id,price,currency,stock,is_available").eq("id", order.event_id).maybeSingle();
        if (eventError) throw eventError;
        item = event;
      }
    } else if (reference.startsWith("EDEN-")) {
      const id = reference.slice("EDEN-".length);
      const { data, error } = await admin.from("merch_orders").select("id,user_id,merchandise_id,quantity,total_amount,currency,payment_status,payment_reference,order_status").eq("id", id).eq("user_id", user.id).maybeSingle();
      if (error) throw error;
      order = data;
      orderType = "merch";
      if (order) {
        const { data: merch, error: merchError } = await admin.from("merchandise").select("id,price,currency,stock,is_available").eq("id", order.merchandise_id).maybeSingle();
        if (merchError) throw merchError;
        item = merch;
      }
    } else {
      return respond({ success: false, message: "Unrecognized payment reference." }, 400);
    }

    if (!order || order.payment_reference !== reference) return respond({ success: false, message: "This order does not belong to the signed-in account." }, 404);
    if (order.payment_status === "paid") return respond({ success: false, message: "This order has already been paid." }, 409);
    if (order.payment_status !== "pending" || order.order_status !== "pending") return respond({ success: false, message: "This order is not awaiting payment." }, 409);
    if (!item || item.is_available === false) return respond({ success: false, message: "This item is not available for purchase." }, 409);
    const quantity = Number(order.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) return respond({ success: false, message: "Invalid order quantity." }, 400);
    if (item.stock !== null && item.stock !== undefined && quantity > Number(item.stock)) return respond({ success: false, message: "There is not enough stock available." }, 409);
    const expectedTotal = Number(item.price) * quantity;
    if (!Number.isFinite(expectedTotal) || expectedTotal <= 0
      || Math.round(Number(order.total_amount) * 100) !== Math.round(expectedTotal * 100)
      || String(order.currency).toUpperCase() !== String(item.currency || "KES").toUpperCase()) {
      return respond({ success: false, message: "Order total does not match the current item price." }, 409);
    }

    const origin = req.headers.get("origin");
    const callbackUrl = origin ? origin.replace(/\/$/, "") + "/" : undefined;
    const paystackResponse = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${paystackKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: user.email,
        amount: Math.round(expectedTotal * 100),
        currency: String(item.currency || "KES").toUpperCase(),
        reference,
        metadata: { user_id: user.id, order_id: order.id, order_type: orderType },
        ...(callbackUrl ? { callback_url: callbackUrl } : {}),
      }),
    });
    const paystack = await paystackResponse.json().catch(() => ({}));
    if (!paystackResponse.ok || paystack.status !== true || !paystack.data?.authorization_url) {
      return respond({ success: false, message: paystack.message || "Could not initialize payment." }, 502);
    }
    return respond(paystack);
  } catch (error) {
    console.error("create-payment error:", error);
    return respond({ success: false, message: "Could not initialize payment." }, 500);
  }
});