import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
function respond(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } }); }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return respond({ success: false, message: "Method not allowed." }, 405);
  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return respond({ success: false, message: "Sign in is required." }, 401);
    const url = Deno.env.get("SUPABASE_URL"), anonKey = Deno.env.get("SUPABASE_ANON_KEY"), serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) return respond({ success: false, message: "Subscription service is not configured." }, 503);
    const authClient = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: userData, error: authError } = await authClient.auth.getUser();
    if (authError || !userData?.user) return respond({ success: false, message: "Your session is invalid." }, 401);
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const userId = userData.user.id;
    const [{ data: profile, error: profileError }, { data: subscription, error: subscriptionError }] = await Promise.all([
      admin.from("profiles").select("role").eq("user_id", userId).maybeSingle(),
      admin.from("artist_subscriptions").select("status,started_at,ends_at,plan_id").eq("user_id", userId).maybeSingle(),
    ]);
    if (profileError) throw profileError;
    if (subscriptionError) throw subscriptionError;
    if (subscription?.status === "active" && subscription.ends_at && new Date(subscription.ends_at).getTime() <= Date.now()) {
      const { error: expiryError } = await admin.from("artist_subscriptions").update({ status: "expired", updated_at: new Date().toISOString() }).eq("user_id", userId).eq("status", "active");
      if (expiryError) throw expiryError;
      subscription.status = "expired";
    }
    const staff = profile?.role === "developer";
    const active = staff || (profile?.role === "artist" && subscription?.status === "active" && new Date(subscription.ends_at).getTime() > Date.now());
    return respond({ success: true, role: profile?.role || null, is_staff: staff, has_artist_access: !!active, subscription: subscription || null });
  } catch (error) {
    console.error("check-artist-subscription error:", error);
    return respond({ success: false, message: "Could not load subscription status." }, 500);
  }
});