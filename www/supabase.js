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
        // Only the active client may register an account mapping. Pending and
        // inactive clients are registered explicitly after successful login.
        if (client === supabase && session?.user) {
            const map = readStorageMap();
            map[session.user.id] = storageKey;
            writeStorageMap(map);
            storeEdenSession(session, true);
            Promise.resolve().then(() => saveEdenAccount(session.user, null, client));
        } else if (client === supabase && event === "SIGNED_OUT") {
            const activeId = localStorage.getItem(EDEN_ACTIVE_ACCOUNT_KEY);
            const map = readStorageMap();
            if (activeId && map[activeId] === storageKey) {
                localStorage.removeItem(EDEN_ACTIVE_ACCOUNT_KEY);
            }
        }

        if (client === supabase) {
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
    if (session?.user?.id === user.id) {
        const isActiveClient = client === supabase;
        if (isActiveClient && activeStorageKey) {
            const map = readStorageMap();
            map[user.id] = activeStorageKey;
            writeStorageMap(map);
        }
        storeEdenSession(session, isActiveClient);
    }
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
    if (!userId) return { error: new Error("Choose an account to switch to.") };

    const map = readStorageMap();
    const mappedKey = map[userId];
    const candidateKeys = [
        mappedKey,
        "edenmusic-auth-account-" + userId,
        ...Object.keys(localStorage).filter(key =>
            key.startsWith("edenmusic-auth-account-") ||
            key.startsWith("edenmusic-auth-pending-") ||
            key === "edenmusic-auth-default"
        )
    ].filter((key, index, all) => !!key && all.indexOf(key) === index);

    let targetClient = null;
    let storageKey = null;
    let session = null;
    let lastLookupError = null;

    // A stale mapping must not prevent recovery from another valid saved key.
    for (const candidateKey of candidateKeys) {
        const candidateClient = createAccountClient(candidateKey);
        const result = await candidateClient.auth.getSession();
        if (result.error) {
            lastLookupError = result.error;
            continue;
        }
        if (result.data?.session?.user?.id === userId) {
            targetClient = candidateClient;
            storageKey = candidateKey;
            session = result.data.session;
            break;
        }
    }

    // Migrate the legacy per-user session only after checking all current keys.
    if (!session) {
        const legacyText = localStorage.getItem(EDEN_ACCOUNT_SESSION_PREFIX + userId);
        if (legacyText) {
            try {
                const legacySession = JSON.parse(legacyText);
                storageKey = mappedKey || ("edenmusic-auth-account-" + userId);
                targetClient = createAccountClient(storageKey);
                const migration = await targetClient.auth.setSession({
                    access_token: legacySession.access_token,
                    refresh_token: legacySession.refresh_token
                });
                if (migration.error) throw migration.error;
                const restored = await targetClient.auth.getSession();
                if (restored.error) throw restored.error;
                if (restored.data?.session?.user?.id === userId) {
                    session = restored.data.session;
                }
            } catch (migrationError) {
                return { error: new Error("The older saved session could not be restored. Sign in to this account again to create a fresh independent session.") };
            }
        }
    }

    if (!session || !targetClient || !storageKey) {
        return {
            error: lastLookupError || new Error("This account's saved session could not be found. Sign in to this account again to restore it.")
        };
    }

    // Repair the map only after verifying the user ID stored in this client.
    const repairedMap = readStorageMap();
    repairedMap[userId] = storageKey;
    writeStorageMap(repairedMap);

    activateClient(targetClient, storageKey, userId);
    localStorage.removeItem(EDEN_ACCOUNT_SESSION_PREFIX + userId);
    storeEdenSession(session, true);
    lastAuthEvent = "ACCOUNT_SWITCHED";
    lastAuthSession = session;
    for (const callback of authSubscribers) {
        try { callback("ACCOUNT_SWITCHED", session); }
        catch (callbackError) { console.error("Eden auth subscriber error:", callbackError); }
    }
    await saveEdenAccount(session.user, null, targetClient);
    return { data: { session }, error: null };
}

export function beginEdenAccountLogin() {
    const storageKey = "edenmusic-auth-pending-" + crypto.randomUUID();
    const client = createAccountClient(storageKey);
    pendingAccountLogin = { client, storageKey };
    // Keep the current account active until the new account authenticates
    // and its role has been checked.
    return { data: { storageKey } };
}

export async function cancelEdenAccountLogin(client) {
    if (!client || pendingAccountLogin?.client !== client) return { error: null };
    try {
        await client.auth.signOut({ scope: "local" });
    } catch (error) {
        console.warn("Could not clear pending account session:", error);
    }
    pendingAccountLogin = null;
    return { error: null };
}

export function getPendingEdenAccountLoginClient() {
    return pendingAccountLogin?.client || null;
}

export async function completeEdenAccountLogin(client, userId) {
    if (!client || !userId || pendingAccountLogin?.client !== client) {
        return { error: new Error("The pending account login is no longer active.") };
    }

    const { data: { session }, error } = await client.auth.getSession();
    if (error) return { error };
    if (!session?.user?.id || session.user.id !== userId) {
        return { error: new Error("The new account session could not be verified.") };
    }

    const storageKey = pendingAccountLogin.storageKey;
    const accounts = readEdenAccounts();
    if (!accounts.some(account => account.user_id === userId) && accounts.length >= 7) {
        return { error: new Error("You can have a maximum of 7 accounts in the Account Centre.") };
    }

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
window.cancelEdenAccountLogin = cancelEdenAccountLogin;
