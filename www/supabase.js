import { createClient } from "./supabase-browser.js";

const supabaseUrl = "https://kokjxhgnguskgioeqhul.supabase.co";
const supabaseKey = "sb_publishable_zoBChaJuIHnR0ArIGK4MKA_B9XBi3PN";

const EDEN_ACCOUNTS_KEY = "edenmusic-account-centre";
const EDEN_ACCOUNT_SESSION_PREFIX = "edenmusic-account-session-";
const EDEN_ACTIVE_ACCOUNT_KEY = "edenmusic-active-account";
const EDEN_STORAGE_MAP_KEY = "edenmusic-account-storage-map";
export let supabase;
const accountClients = new Map();
const authSubscribers = new Set();
let lastAuthEvent = null;
let lastAuthSession = null;
let activeStorageKey = null;
let pendingAccountLogin = null;
let visibilityHandlerInstalled = false;

function readJson(key, fallback) {
    try {
        const value = JSON.parse(localStorage.getItem(key) || "null");
        return value ?? fallback;
    } catch {
        return fallback;
    }
}

function readEdenAccounts() {
    const accounts = readJson(EDEN_ACCOUNTS_KEY, []);
    return Array.isArray(accounts) ? accounts : [];
}

function writeEdenAccounts(accounts) {
    localStorage.setItem(EDEN_ACCOUNTS_KEY, JSON.stringify(accounts));
}

function readStorageMap() {
    const map = readJson(EDEN_STORAGE_MAP_KEY, {});
    return map && typeof map === "object" && !Array.isArray(map) ? map : {};
}

function writeStorageMap(map) {
    localStorage.setItem(EDEN_STORAGE_MAP_KEY, JSON.stringify(map));
}

function createAccountClient(storageKey) {
    if (accountClients.has(storageKey)) return accountClients.get(storageKey);
    const client = createClient(supabaseUrl, supabaseKey, {
        auth: {
            storageKey,
            persistSession: true,
            autoRefreshToken: false,
            detectSessionInUrl: true,
            storage: window.localStorage
        }
    });
    accountClients.set(storageKey, client);
    client.auth.onAuthStateChange((event, session) => {
        if (session?.user) {
            const map = readStorageMap();
            map[session.user.id] = storageKey;
            writeStorageMap(map);
            storeEdenSession(session, client === supabase);
            if (client === supabase) {
                Promise.resolve().then(() => saveEdenAccount(session.user, null, client));
            }
        } else if (event === "SIGNED_OUT" && localStorage.getItem(EDEN_ACTIVE_ACCOUNT_KEY)) {
            const activeId = localStorage.getItem(EDEN_ACTIVE_ACCOUNT_KEY);
            const map = readStorageMap();
            if (map[activeId] === storageKey) localStorage.removeItem(EDEN_ACTIVE_ACCOUNT_KEY);
        }
        if (client === supabase) {
            lastAuthEvent = event;
            lastAuthSession = session || null;
            lastAuthEvent = event;
            lastAuthSession = session || null;
            for (const callback of authSubscribers) {
                try { callback(event, session); }
                catch (error) { console.error("Eden auth subscriber error:", error); }
            }
        }
    });
    return client;
}

function activateClient(client, storageKey, userId = null) {
    const previousClient = supabase;
    if (previousClient && previousClient !== client) {
        previousClient.auth.stopAutoRefresh();
    }
    supabase = client;
    activeStorageKey = storageKey;
    window.supabase = client;
    if (!visibilityHandlerInstalled) {
        document.addEventListener("visibilitychange", () => {
            if (!supabase) return;
            if (document.visibilityState === "visible") supabase.auth.startAutoRefresh();
            else supabase.auth.stopAutoRefresh();
        });
        visibilityHandlerInstalled = true;
    }
    if (document.visibilityState === "visible") client.auth.startAutoRefresh();
    else client.auth.stopAutoRefresh();
    if (userId) localStorage.setItem(EDEN_ACTIVE_ACCOUNT_KEY, userId);
}

function storeEdenSession(session, makeActive = true) {
    if (!session?.user?.id) return;
    const user = session.user;
    const accounts = readEdenAccounts();
    const existing = accounts.findIndex(account => account.user_id === user.id);
    const previous = existing >= 0 ? accounts[existing] : {};
    const entry = {
        ...previous,
        user_id: user.id,
        email: user.email || previous.email || "",
        display_name: previous.display_name || user.user_metadata?.display_name || user.email?.split("@")[0] || "Eden Music Account",
        role: previous.role || "account",
        avatar_url: previous.avatar_url || "",
        last_used_at: new Date().toISOString()
    };
    if (existing >= 0) accounts[existing] = entry;
    else if (accounts.length < 7) accounts.push(entry);
    else return;
    writeEdenAccounts(accounts);
    if (makeActive) localStorage.setItem(EDEN_ACTIVE_ACCOUNT_KEY, user.id);
}

export function onEdenAuthStateChange(callback) {
    authSubscribers.add(callback);
    if (lastAuthEvent === "PASSWORD_RECOVERY") {
        Promise.resolve().then(() => {
            if (authSubscribers.has(callback)) callback(lastAuthEvent, lastAuthSession);
        });
    } else {
        supabase.auth.getSession().then(({ data, error }) => {
            if (!error && authSubscribers.has(callback)) callback("INITIAL_SESSION", data.session);
        });
    }
    return { data: { subscription: { unsubscribe: () => authSubscribers.delete(callback) } } };
}

export function getSavedEdenAccounts() {
    return readEdenAccounts().sort((a, b) => (b.last_used_at || "").localeCompare(a.last_used_at || ""));
}

export async function saveEdenAccount(user, profile = null, client = supabase) {
    if (!user?.id || !client) return;
    const { data: { session } } = await client.auth.getSession();
    if (session?.user?.id === user.id) storeEdenSession(session, client === supabase);
    let accountProfile = profile;
    if (!accountProfile) {
        const { data } = await client.from("profiles")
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
    else if (accounts.length < 7) accounts.push(updated);
    else return;
    writeEdenAccounts(accounts);
}

export async function switchSavedEdenAccount(userId) {
    const map = readStorageMap();
    let storageKey = map[userId];
    let targetClient = storageKey ? createAccountClient(storageKey) : null;

    if (!targetClient) {
        storageKey = "edenmusic-auth-account-" + userId;
        targetClient = createAccountClient(storageKey);
        const legacyText = localStorage.getItem(EDEN_ACCOUNT_SESSION_PREFIX + userId);
        if (legacyText) {
            try {
                const legacySession = JSON.parse(legacyText);
                const { error } = await targetClient.auth.setSession({
                    access_token: legacySession.access_token,
                    refresh_token: legacySession.refresh_token
                });
                if (error) throw error;
            } catch (error) {
                return { error: new Error("This account's older saved session could not be migrated. Its session may have expired; sign in to this account once to move it to independent storage.") };
            }
        }
        const updatedMap = readStorageMap();
        updatedMap[userId] = storageKey;
        writeStorageMap(updatedMap);
    }

    let { data: { session }, error } = await targetClient.auth.getSession();
    if (error) return { error };
    if (!session?.user?.id) {
        const legacyText = localStorage.getItem(EDEN_ACCOUNT_SESSION_PREFIX + userId);
        if (legacyText) {
            try {
                const legacySession = JSON.parse(legacyText);
                const migration = await targetClient.auth.setSession({
                    access_token: legacySession.access_token,
                    refresh_token: legacySession.refresh_token
                });
                if (migration.error) throw migration.error;
                ({ data: { session }, error } = await targetClient.auth.getSession());
            } catch (migrationError) {
                return { error: new Error("The older saved session for this account could not be migrated. Its refresh token may already have been used.") };
            }
        }
    }
    if (error) return { error };
    if (!session?.user?.id || session.user.id !== userId) {
        return { error: new Error("This account's independent session is unavailable. Its older saved session may have expired.") };
    }

    activateClient(targetClient, storageKey, userId);
    localStorage.removeItem(EDEN_ACCOUNT_SESSION_PREFIX + userId);
    storeEdenSession(session);
    lastAuthEvent = "ACCOUNT_SWITCHED";
    lastAuthSession = session;
    for (const callback of authSubscribers) {
        try { callback("ACCOUNT_SWITCHED", session); }
        catch (callbackError) { console.error("Eden auth subscriber error:", callbackError); }
    }
    await saveEdenAccount(session.user, null, targetClient);
    return { data: { session }, error: null };
}

export function beginEdenAccountLogin(options = {}) {
    const storageKey = "edenmusic-auth-pending-" + crypto.randomUUID();
    const client = createAccountClient(storageKey);
    pendingAccountLogin = { client, storageKey };
    // Artist account login stays isolated until credentials are accepted.
    // The current active account remains usable if login fails or is cancelled.
    if (!options.deferActivation) activateClient(client, storageKey);
    return { data: { storageKey } };
}

export function getPendingEdenAccountLoginClient() {
    return pendingAccountLogin?.client || null;
}

export async function completeEdenAccountLogin(client, userId) {
    if (!client || !userId || pendingAccountLogin?.client !== client) {
        return { error: new Error("The pending account login is no longer active.") };
    }

    // Persist the authenticated session mapping explicitly. Do not rely solely
    // on the asynchronous auth-state listener to register this account.
    const { data: { session }, error } = await client.auth.getSession();
    if (error) return { error };
    if (!session?.user?.id || session.user.id !== userId) {
        return { error: new Error("The new account session could not be verified.") };
    }

    const storageKey = pendingAccountLogin.storageKey;
    const map = readStorageMap();
    map[userId] = storageKey;
    writeStorageMap(map);
    activateClient(client, storageKey, userId);
    storeEdenSession(session, true);
    pendingAccountLogin = null;
    return { error: null };
}

export function removeSavedEdenAccount(userId) {
    if (localStorage.getItem(EDEN_ACTIVE_ACCOUNT_KEY) === userId) {
        return { error: new Error("Switch to another account before removing the active account.") };
    }
    const accounts = readEdenAccounts().filter(account => account.user_id !== userId);
    writeEdenAccounts(accounts);
    const map = readStorageMap();
    const storageKey = map[userId];
    if (storageKey) {
        accountClients.get(storageKey)?.auth.stopAutoRefresh();
        localStorage.removeItem(storageKey);
        accountClients.delete(storageKey);
        delete map[userId];
        writeStorageMap(map);
    }
    localStorage.removeItem(EDEN_ACCOUNT_SESSION_PREFIX + userId);
    return { error: null };
}

// One-time migration: stop the legacy client's automatic refresh before transferring
// its existing session into an account-specific storage namespace.
const legacyClient = createClient(supabaseUrl, supabaseKey, {
    auth: {
        persistSession: true,
        autoRefreshToken: false,
        detectSessionInUrl: true,
        storage: window.localStorage
    }
});
const { data: { session: legacySession }, error: legacyError } = await legacyClient.auth.getSession();
if (legacyError) console.warn("Legacy Eden session lookup:", legacyError.message);

if (legacySession?.user?.id) {
    const userId = legacySession.user.id;
    const storageKey = "edenmusic-auth-account-" + userId;
    const client = createAccountClient(storageKey);
    const { error } = await client.auth.setSession({
        access_token: legacySession.access_token,
        refresh_token: legacySession.refresh_token
    });
    if (error) {
        // Keep the original client active rather than risking a forced sign-out.
        supabase = legacyClient;
        window.supabase = supabase;
        legacyClient.auth.onAuthStateChange((event, session) => {
            if (session?.user) {
                storeEdenSession(session);
                Promise.resolve().then(() => saveEdenAccount(session.user, null, legacyClient));
            }
            for (const callback of authSubscribers) {
                try { callback(event, session); }
                catch (callbackError) { console.error("Eden auth subscriber error:", callbackError); }
            }
        });
        if (document.visibilityState === "visible") legacyClient.auth.startAutoRefresh();
        console.warn("Eden account session migration deferred:", error.message);
    } else {
        const map = readStorageMap();
        map[userId] = storageKey;
        writeStorageMap(map);
        activateClient(client, storageKey, userId);
        localStorage.removeItem(EDEN_ACCOUNT_SESSION_PREFIX + userId);
        await saveEdenAccount(legacySession.user);
        await legacyClient.auth.signOut({ scope: "local" });
    }
} else {
    const activeUserId = localStorage.getItem(EDEN_ACTIVE_ACCOUNT_KEY);
    const map = readStorageMap();
    const storageKey = activeUserId ? map[activeUserId] : null;
    const client = createAccountClient(storageKey || "edenmusic-auth-default");
    activateClient(client, storageKey || "edenmusic-auth-default", activeUserId);
}

window.supabase = supabase;
window.getSavedEdenAccounts = getSavedEdenAccounts;
window.saveEdenAccount = saveEdenAccount;
window.switchSavedEdenAccount = switchSavedEdenAccount;
window.removeSavedEdenAccount = removeSavedEdenAccount;
window.beginEdenAccountLogin = beginEdenAccountLogin;
