import { createClient } from "./supabase-browser.js";

const supabaseUrl = "https://kokjxhgnguskgioeqhul.supabase.co"
const supabaseKey = "sb_publishable_zoBChaJuIHnR0ArIGK4MKA_B9XBi3PN"

export const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storage: window.localStorage
    }
});

window.supabase = supabase;



// Eden Music Account Centre: keep a separate restorable session for each saved account.
const EDEN_ACCOUNTS_KEY = "edenmusic-account-centre";
const EDEN_ACCOUNT_SESSION_PREFIX = "edenmusic-account-session-";
const EDEN_ACTIVE_ACCOUNT_KEY = "edenmusic-active-account";

function readEdenAccounts() {
    try {
        const accounts = JSON.parse(localStorage.getItem(EDEN_ACCOUNTS_KEY) || "[]");
        return Array.isArray(accounts) ? accounts : [];
    } catch {
        return [];
    }
}

function writeEdenAccounts(accounts) {
    localStorage.setItem(EDEN_ACCOUNTS_KEY, JSON.stringify(accounts));
}

function storeEdenSession(session) {
    if (!session?.user?.id) return;
    const userId = session.user.id;
    localStorage.setItem(EDEN_ACCOUNT_SESSION_PREFIX + userId, JSON.stringify(session));
    localStorage.setItem(EDEN_ACTIVE_ACCOUNT_KEY, userId);
    const accounts = readEdenAccounts();
    const existing = accounts.findIndex(account => account.user_id === userId);
    const previous = existing >= 0 ? accounts[existing] : {};
    const entry = {
        ...previous,
        user_id: userId,
        email: session.user.email || previous.email || "",
        display_name: previous.display_name || session.user.user_metadata?.display_name || session.user.email?.split("@")[0] || "Eden Music Account",
        role: previous.role || "account",
        avatar_url: previous.avatar_url || "",
        last_used_at: new Date().toISOString()
    };
    if (existing >= 0) accounts[existing] = entry;
    else accounts.push(entry);
    writeEdenAccounts(accounts);
}

export function getSavedEdenAccounts() {
    return readEdenAccounts().sort((a, b) => (b.last_used_at || "").localeCompare(a.last_used_at || ""));
}

export async function saveEdenAccount(user, profile = null) {
    if (!user?.id) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user?.id === user.id) storeEdenSession(session);
    let accountProfile = profile;
    if (!accountProfile) {
        const { data } = await supabase.from("profiles")
            .select("role, display_name, avatar_url")
            .eq("user_id", user.id)
            .maybeSingle();
        accountProfile = data;
    }
    const accounts = readEdenAccounts();
    const existing = accounts.findIndex(account => account.user_id === user.id);
    const previous = existing >= 0 ? accounts[existing] : {};
    const updated = {
        ...previous,
        user_id: user.id,
        email: user.email || previous.email || "",
        display_name: accountProfile?.display_name || previous.display_name || user.email?.split("@")[0] || "Eden Music Account",
        role: accountProfile?.role || previous.role || "account",
        avatar_url: accountProfile?.avatar_url || previous.avatar_url || "",
        last_used_at: new Date().toISOString()
    };
    if (existing >= 0) accounts[existing] = updated;
    else accounts.push(updated);
    writeEdenAccounts(accounts);
}

export async function switchSavedEdenAccount(userId) {
    const sessionText = localStorage.getItem(EDEN_ACCOUNT_SESSION_PREFIX + userId);
    if (!sessionText) return { error: new Error("This account has no saved session. Sign in to add it again.") };
    let targetSession;
    try { targetSession = JSON.parse(sessionText); }
    catch { return { error: new Error("The saved account session is invalid. Sign in again.") }; }

    const { data: { session: currentSession } } = await supabase.auth.getSession();
    if (currentSession?.user?.id) storeEdenSession(currentSession);

    localStorage.setItem(EDEN_ACTIVE_ACCOUNT_KEY, userId);
    const { data, error } = await supabase.auth.setSession({
        access_token: targetSession.access_token,
        refresh_token: targetSession.refresh_token
    });
    if (error) {
        if (currentSession?.user?.id) localStorage.setItem(EDEN_ACTIVE_ACCOUNT_KEY, currentSession.user.id);
        return { error };
    }
    if (data?.session) {
        storeEdenSession(data.session);
        await saveEdenAccount(data.session.user);
    }
    return { data, error: null };
}

export function removeSavedEdenAccount(userId) {
    if (localStorage.getItem(EDEN_ACTIVE_ACCOUNT_KEY) === userId) {
        return { error: new Error("Switch to another account before removing the active account.") };
    }
    const accounts = readEdenAccounts().filter(account => account.user_id !== userId);
    writeEdenAccounts(accounts);
    localStorage.removeItem(EDEN_ACCOUNT_SESSION_PREFIX + userId);
    return { error: null };
}

supabase.auth.onAuthStateChange((event, session) => {
    if (session?.user) {
        storeEdenSession(session);
        // Defer profile lookup so the auth callback never blocks Supabase's auth lock.
        Promise.resolve().then(() => saveEdenAccount(session.user));
    } else if (event === "SIGNED_OUT") {
        localStorage.removeItem(EDEN_ACTIVE_ACCOUNT_KEY);
    }
});

window.getSavedEdenAccounts = getSavedEdenAccounts;
window.saveEdenAccount = saveEdenAccount;
window.switchSavedEdenAccount = switchSavedEdenAccount;
window.removeSavedEdenAccount = removeSavedEdenAccount;
