import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
function respond(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } }); }
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return respond({ success: false, message: "Method not allowed." }, 405);
  try {
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!token) return respond({ success: false, message: "Sign in is required." }, 401);
    const url = Deno.env.get("SUPABASE_URL"), serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return respond({ success: false, message: "Subscription service is not configured." }, 503);
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: userData, error: authError } = await admin.auth.getUser(token);
    if (authError || !userData?.user) return respond({ success: false, message: "Your session is invalid." }, 401);
    const userId = userData.user.id, now = new Date();
    const [{ data: profile, error: profileError }, { data: subscription, error: subscriptionError }, { data: plan, error: planError }] = await Promise.all([
      admin.from("profiles").select("role").eq("user_id", userId).maybeSingle(),
      admin.from("artist_subscriptions").select("status,ends_at,plan_id").eq("user_id", userId).maybeSingle(),
      admin.from("artist_plans").select("id,amount_minor,is_active").eq("id", "free").maybeSingle(),
    ]);
    if (profileError) throw profileError;
    if (subscriptionError) throw subscriptionError;
    if (planError) throw planError;
    if (!profile || !["fan", "artist"].includes(profile.role)) return respond({ success: false, message: "This account cannot activate an Artist plan." }, 403);
    if (!plan?.is_active || Number(plan.amount_minor) !== 0) return respond({ success: false, message: "The Free Artist plan is not currently available." }, 404);
    if (subscription?.status === "active" && subscription.plan_id !== "free" && subscription.ends_at && new Date(subscription.ends_at).getTime() > now.getTime()) {
      return respond({ success: false, message: "Your current paid Artist plan is still active. You can choose Free after it expires." }, 409);
    }
    if (subscription?.status === "active" && subscription.plan_id === "free") {
      return respond({ success: true, role: "artist", plan_id: "free", has_artist_access: true, message: "Your Free Artist plan is already active." });
    }
    if (profile.role !== "artist") {
      const { error: roleError } = await admin.from("profiles").update({ role: "artist" }).eq("user_id", userId);
      if (roleError) throw roleError;
    }
    const { error: upsertError } = await admin.from("artist_subscriptions").upsert({
      user_id: userId, plan_id: "free", status: "active", started_at: now.toISOString(), ends_at: null, updated_at: now.toISOString(),
    }, { onConflict: "user_id" });
    if (upsertError) {
      if (profile.role === "fan") await admin.from("profiles").update({ role: "fan" }).eq("user_id", userId);
      throw upsertError;
    }
    return respond({ success: true, role: "artist", plan_id: "free", has_artist_access: true, message: "Your account is now an Artist account on the Free plan." });
  } catch (error) {
    console.error("activate-free-artist-plan error:", error);
    return respond({ success: false, message: "Could not activate the Free Artist plan." }, 500);
  }
});