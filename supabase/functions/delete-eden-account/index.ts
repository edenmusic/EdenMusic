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
function fail(error: unknown, context: string) {
  console.error(context, error);
  throw new Error(context);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return respond({ success: false, message: "Method not allowed." }, 405);
  try {
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!token) return respond({ success: false, message: "Sign in is required." }, 401);
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return respond({ success: false, message: "Account deletion is not configured." }, 503);
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) return respond({ success: false, message: "Your session is invalid. Sign in again." }, 401);
    const body = await req.json().catch(() => ({}));
    if (body.confirm !== "DELETE") return respond({ success: false, message: "Deletion confirmation is required." }, 400);
    const keepListings = body.keep_published_listings === true;
    const userId = user.id;
    const { data: profile, error: profileError } = await admin.from("profiles")
      .select("display_name").eq("user_id", userId).maybeSingle();
    if (profileError) throw profileError;
    const publisherName = String(profile?.display_name || user.email || "Former Eden Music account").slice(0, 160);
    const deletedAt = new Date().toISOString();

    const hasRows = async (table: string, column: string, value: string) => {
      const { data, error } = await admin.from(table).select("id").eq(column, value).limit(1);
      if (error) throw error;
      return !!data?.length;
    };
    const processListings = async (table: string, published: (row: any) => boolean, orderTable?: string, orderForeignKey?: string) => {
      const { data: rows, error } = await admin.from(table).select("*").eq("owner_id", userId);
      if (error) throw error;
      for (const row of rows || []) {
        const isPublished = published(row);
        const hasOrders = !!(orderTable && orderForeignKey && await hasRows(orderTable, orderForeignKey, row.id));
        if (keepListings && isPublished) {
          const { error: updateError } = await admin.from(table).update({
            owner_id: null, publisher_display_name: publisherName, publisher_deleted_at: deletedAt,
          }).eq("id", row.id);
          if (updateError) throw updateError;
        } else if (hasOrders) {
          const updates: Record<string, unknown> = {
            owner_id: null, publisher_display_name: publisherName, publisher_deleted_at: deletedAt,
          };
          if (table === "merchandise" || table === "upcoming_events") updates.is_available = false;
          if (table === "live_events") { updates.is_live = false; updates.broadcast_live = false; }
          const { error: hideError } = await admin.from(table).update(updates).eq("id", row.id);
          if (hideError) throw hideError;
        } else {
          const { error: deleteError } = await admin.from(table).delete().eq("id", row.id);
          if (deleteError) throw deleteError;
        }
      }
    };

    await processListings("song", () => true);
    await processListings("fun_vault_videos", row => row.is_published === true);
    await processListings("merchandise", row => row.is_available === true, "merch_orders", "merchandise_id");
    await processListings("upcoming_events", row => row.is_available !== false, "event_orders", "event_id");
    await processListings("live_events", row => row.is_live === true || row.broadcast_live === true);
    await processListings("linked_account_content", row => ["published", "approved"].includes(String(row.status || "").toLowerCase()));

    const deletes: Array<[string, string]> = [
      ["fun_vault_comments", "user_id"], ["fun_vault_likes", "user_id"], ["fun_vault_saves", "user_id"],
      ["fan_vault_event_reminders", "user_id"], ["linked_social_accounts", "user_id"],
      ["live_comments", "user_id"], ["artist_payments", "user_id"], ["artist_subscriptions", "user_id"],
      ["profile_social_links", "profile_user_id"],
    ];
    for (const [table, column] of deletes) {
      const { error } = await admin.from(table).delete().eq(column, userId);
      if (error && !/does not exist|relation .* not found/i.test(error.message || "")) throw error;
    }
    for (const column of ["follower_id", "following_id"]) {
      const { error } = await admin.from("account_follows").delete().eq(column, userId);
      if (error && !/does not exist|relation .* not found/i.test(error.message || "")) throw error;
    }

    const removeUserFolder = async (bucket: string, prefix: string): Promise<void> => {
      const { data: entries, error } = await admin.storage.from(bucket).list(prefix, { limit: 1000 });
      if (error) throw error;
      const files: string[] = [];
      for (const entry of entries || []) {
        const path = prefix ? prefix + "/" + entry.name : entry.name;
        if (entry.id) files.push(path);
        else await removeUserFolder(bucket, path);
      }
      if (files.length) {
        const { error: removeError } = await admin.storage.from(bucket).remove(files);
        if (removeError) throw removeError;
      }
    };
    const buckets = keepListings
      ? ["profiles-avatars"]
      : ["profiles-avatars", "songs", "music-videos", "fun-vault-videos", "merchandise"];
    for (const bucket of buckets) await removeUserFolder(bucket, userId);

    const { error: deleteUserError } = await admin.auth.admin.deleteUser(userId);
    if (deleteUserError) throw deleteUserError;
    return respond({ success: true, keep_published_listings: keepListings, message: "The account and its private profile data have been deleted." });
  } catch (error) {
    console.error("delete-eden-account error:", error);
    return respond({ success: false, message: error instanceof Error ? error.message : "Could not delete this account. Please contact support." }, 500);
  }
});
