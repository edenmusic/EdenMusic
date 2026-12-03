import { EDEN_APP_ASSETS } from "./app-assets-config.js";
import { supabase, onEdenAuthStateChange, beginEdenAccountLogin, getPendingEdenAccountLoginClient, completeEdenAccountLogin, cancelEdenAccountLogin } from './supabase.js';
window.EDEN_APP_ASSETS = EDEN_APP_ASSETS;

// Initialization
alert("Welcome to Eden Music!");

// App state
let dynamicTrackDatabase = {};
let activelyPlayingTrackId = null;
let loadedTracks = [];

// Load songs from Supabase
async function loadSongsFromSupabase() {
    const { data, error } = await supabase
        .from("song")
        .select("*")
        .order("title");

    if (error) {
        console.error(
            "Supabase songs error:",
            JSON.stringify(error, null, 2)
        );
        return;
    }

    loadedTracks = data.map(song => ({ id: song.id, title: song.title, artist: song.artist || "Eden", duration: song.duration, audioUrl: song.audio_url, coverUrl: song.cover_url, videoUrl: song.video_url || "", lyrics: song.lyrics || "" }));
    data.forEach(song => {
        const track = {
            id: song.id,
            title: song.title,
            artist: song.artist || "Eden",
            duration: song.duration,
            audioUrl: song.audio_url,
            coverUrl: song.cover_url,
            videoUrl: song.video_url || "",
            lyrics: song.lyrics || "",
        };

        // Allow lookup by both UUID and title
        dynamicTrackDatabase[song.id] = track;
        dynamicTrackDatabase[song.title] = track; dynamicTrackDatabase[song.title.toLowerCase()] = track;
    });

    console.log("Songs loaded from Supabase:", data);
    console.log("EDEN SONG DATA:", JSON.stringify(data, null, 2));
    console.log("EDEN VIDEO FROM DATABASE:", JSON.stringify(data.map(song => ({ title: song.title, video_url: song.video_url })), null, 2));
    renderSongList();
    renderFeaturedSong();
}
// Home Featured Song
function renderFeaturedSong() {
    const featuredSong = loadedTracks[0];
    const featuredCard = document.querySelector(".featured-song");

    if (!featuredCard || !featuredSong) return;

    const artwork = featuredCard.querySelector(".song-art");
    const title = featuredCard.querySelector(".song-info h3");
    const description = featuredCard.querySelector(".song-info p");
    const playButton = featuredCard.querySelector(".play-btn");

    if (artwork) {
        artwork.innerHTML = featuredSong.coverUrl
            ? `<img src="${featuredSong.coverUrl}" alt="${featuredSong.title} cover">`
            : "🎵";
    }

    if (title) title.textContent = featuredSong.title;
    if (description) description.textContent = featuredSong.artist || "Eden";

    if (playButton) {
        playButton.onclick = () => { openMusicScreen(); requestAnimationFrame(() => playSong(featuredSong.id)); };
    }
}

// Media Streaming Node Interceptor State Events
function renderSongList() {
    const songList = document.getElementById("song-list");
    const songCount = document.getElementById("song-count");

    if (!songList) return;

    songList.innerHTML = loadedTracks.map((track, index) => {
        const minutes = Math.floor((track.duration || 0) / 60);
        const seconds = Math.floor((track.duration || 0) % 60).toString().padStart(2, "0");
        const duration = track.duration ? `${minutes}:${seconds}` : "--:--";
        const cover = track.coverUrl
            ? `<img src="${track.coverUrl}" alt="${track.title} cover">`
            : "🎵";

        return `<article class="song-row" data-title="${track.title}">
            <div class="song-number">${String(index + 1).padStart(2, "0")}</div>
            <div class="song-cover">${cover}</div>
            <div class="song-details">
                <h3>${track.title}</h3>
                <p>${track.artist} • R&B</p>
            </div>
            <span class="song-duration">${duration}</span>
            <button class="song-play" onclick="playSong('${track.id}')">▶</button>
        </article>`;
    }).join("");

    if (songCount) {
        songCount.textContent = `${loadedTracks.length} ${loadedTracks.length === 1 ? "song" : "songs"}`;
    }
}

async function checkDeveloperSession(sessionOverride = undefined) {
    const client = supabase;
    const refreshId = activeAccountRefreshId;
    const loginPanel = document.getElementById("developer-login");
    const dashboardHeader = document.getElementById("developer-dashboard-header");
    const controls = document.getElementById("developer-controls");
    const dashboard = document.getElementById("artist-dashboard");
    const isCurrent = () => client === supabase && refreshId === activeAccountRefreshId;
    const reset = () => {
        if (!isCurrent()) return;
        developerUserId = null;
        if (loginPanel) loginPanel.style.display = "block";
        if (dashboardHeader) dashboardHeader.style.display = "none";
        if (controls) controls.style.display = "none";
        if (dashboard) dashboard.classList.add("login-required");
    };
    try {
        const sessionResult = sessionOverride === undefined ? await client.auth.getSession() : { data: { session: sessionOverride } };
        if (!isCurrent()) return false;
        const session = sessionResult.data?.session || null;
        if (!session?.user) { reset(); return false; }
        const { data: profile, error } = await client.from("profiles")
            .select("role").eq("user_id", session.user.id).maybeSingle();
        if (!isCurrent()) return false;
        if (error) throw error;
        if (!profile || !["artist", "developer"].includes(profile.role)) { reset(); return false; }
        const { data: access, error: accessError } = await client.functions.invoke("check-artist-subscription");
        if (!isCurrent()) return false;
        if (accessError) throw accessError;
        if (!access?.success || !access.has_artist_access) { reset(); return false; }
        developerUserId = session.user.id;
        dashboard?.classList.remove("login-required");
        if (loginPanel) loginPanel.style.display = "none";
        if (dashboardHeader) dashboardHeader.style.display = "block";
        if (controls) controls.style.display = "flex";
        await Promise.all([
            loadDeveloperReleases(client, developerUserId),
            loadDeveloperProfile(client, developerUserId),
            loadFunVaultVideos(client, developerUserId)
        ]);
        return isCurrent() && developerUserId === session.user.id;
    } catch (error) {
        if (isCurrent()) { console.error("Developer profile check error:", error); reset(); }
        return false;
    }
}


let activeAccountRefreshId = 0;
async function refreshActiveAccountUI() {
    const refreshId = ++activeAccountRefreshId;
    const client = supabase;
    const { data: { session }, error } = await client.auth.getSession();
    if (error) throw error;
    if (refreshId !== activeAccountRefreshId || client !== supabase) return;
    await checkDeveloperSession(session || null);
    if (refreshId !== activeAccountRefreshId || client !== supabase) return;
    await loadFanAccount(session || null);
    if (refreshId !== activeAccountRefreshId || client !== supabase) return;
    await loadPublicProfile();
}
window.refreshActiveAccountUI = refreshActiveAccountUI;

document.addEventListener("DOMContentLoaded", () => {
    const paymentParams = new URLSearchParams(window.location.search);
    const paymentReference = paymentParams.get("reference");
    if (paymentReference && paymentParams.get("artist_payment") === "1") {
        verifyArtistSubscriptionPayment(paymentReference);
    } else if (paymentReference) {
        verifyMerchPayment(paymentReference).then(success => {
            if (success) {
                window.history.replaceState({}, document.title, window.location.pathname);
                showMessage("Payment successful. Your order is now paid.");
            }
        });
    }

    loadPublicReels();
    refreshActiveAccountUI().catch(error => console.error("Active account initialization error:", error));

    const progressBar = document.getElementById("player-progress");
    const currentTimeDisplay = document.getElementById("player-current-time");
    const durationDisplay = document.getElementById("player-duration");

    function formatTime(seconds) {
        if (!Number.isFinite(seconds)) return "0:00";
        const minutes = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60).toString().padStart(2, "0");
        return minutes + ":" + secs;
    }

    const audio = document.getElementById("audio-player");
    const video = document.getElementById("player-video");
    const playButton = document.getElementById("main-play-button");
    const visualizer = document.getElementById("visualizer");

    function getActiveMedia() {
        if (video && video.src && !video.paused) return video;
        if (video && video.src && !audio?.src) return video;
        return audio;
    }

    function updatePlayerDisplay(media) {
        if (!media) return;

        if (progressBar) {
            progressBar.max = Number.isFinite(media.duration) ? media.duration : 0;
            progressBar.value = media.currentTime || 0;
        }

        if (currentTimeDisplay) {
            currentTimeDisplay.textContent = formatTime(media.currentTime);
        }

        if (durationDisplay) {
            durationDisplay.textContent = formatTime(media.duration);
        }
    }

    function handlePlay() {
        if (playButton) playButton.textContent = "⏸";
        if (visualizer) visualizer.classList.add("playing");
    }

    function handlePause() {
        if (playButton) playButton.textContent = "▶";
        if (visualizer) visualizer.classList.remove("playing");
    }

    function handleEnded() {
        if (loadedTracks.length > 1) {
            nextSong();
        } else {
            handlePause();
        }
    }

    [audio, video].forEach(media => {
        if (!media) return;

        media.addEventListener("loadedmetadata", () => {
            updatePlayerDisplay(media);
        });

        media.addEventListener("timeupdate", () => {
            if (getActiveMedia() === media) {
                updatePlayerDisplay(media);
            }
        });

        media.addEventListener("play", handlePlay);
        media.addEventListener("pause", handlePause);
        media.addEventListener("ended", handleEnded);
    });

    if (progressBar) {
        progressBar.addEventListener("input", () => {
            const activeMedia = getActiveMedia();
            if (activeMedia) {
                activeMedia.currentTime = Number(progressBar.value);
            }
        });
    }

    loadSongsFromSupabase();
});

// 1. App Router Controller Mechanics
function switchTab(tabName) {
    document.querySelectorAll('.tab-view').forEach(view => view.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(btn => btn.classList.remove('active'));
    document.getElementById(`${tabName}-view`).classList.add('active');
    
    const navButtons = document.querySelectorAll('.nav-item');
    if (tabName === 'home') navButtons[0].classList.add('active');
    if (tabName === 'songs') navButtons[1].classList.add('active');
    if (tabName === 'vault') navButtons[2].classList.add('active');
    if (tabName === 'profile') navButtons[3].classList.add('active');
}

// 2. Playback Ingest Automation System
function playSong(trackId) {
    let track = dynamicTrackDatabase[trackId] || dynamicTrackDatabase[String(trackId).toLowerCase()];

    if (!track) {
        track = {
            id: trackId,
            title: trackId,
            artist: "Eden"
        };
    }

    activelyPlayingTrackId = track.id;
    console.log("EDEN PLAY TRACK:", track);
    console.log("EDEN FULL TRACK:", JSON.stringify(track, null, 2));

    const player = document.getElementById("song-player");
    const audio = document.getElementById("audio-player");
    const title = document.getElementById("player-title");
    const artist = document.getElementById("player-artist");
    const cover = document.getElementById("player-cover");
    const lyricsElement = document.getElementById("player-lyrics-text");
    const media = document.getElementById("player-media");

    if (player) {
        openMusicScreen();
        player.classList.add("active");
    }

    if (title) {
        title.textContent = track.title;
    }

    if (artist) {
        artist.textContent = track.artist || "Eden";
    }

    if (lyricsElement) {
        lyricsElement.textContent = track.lyrics || "Lyrics will appear here.";
    }

    if (cover) {
        if (track.coverUrl) {
            cover.innerHTML = `<img src="${track.coverUrl}" alt="${track.title} cover">`;
        } else {
            cover.textContent = "🎵";
        }
    }

if (audio) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
}

if (audio && track.audioUrl) {
    audio.src = track.audioUrl;
    audio.load();

    audio.play().catch(error => {
        console.error("Audio playback error:", error);
    });
}

document.body.classList.add("player-open");

    renderLyricsDisplay(track.id);
}

// 3. Media Ingestion Node Engine (Artist Dashboard Preference)
let developerUserId = null;
function showArtistAuthPanel(panelId) {
    ["artist-login-panel","artist-register-panel","artist-forgot-panel","artist-password-recovery-panel"].forEach(id => {
        const panel = document.getElementById(id);
        if (panel) panel.style.display = id === panelId ? "block" : "none";
    });
}

function showArtistLogin() {
    const dashboard = document.getElementById("artist-dashboard");
    if (dashboard) {
        dashboard.style.display = "block";
        dashboard.classList.add("login-required");
    }
    const loginContainer = document.getElementById("developer-login");
    if (loginContainer) loginContainer.style.display = "flex";
    showArtistAuthPanel("artist-login-panel");
}
function showArtistRegister() { showArtistAuthPanel("artist-register-panel"); }
function showArtistForgotPassword() {
    const email = document.getElementById("developer-email")?.value.trim();
    const target = document.getElementById("artist-forgot-email");
    if (target && email) target.value = email;
    showArtistAuthPanel("artist-forgot-panel");
}
window.showArtistLogin = showArtistLogin;
window.showArtistRegister = showArtistRegister;
window.showArtistForgotPassword = showArtistForgotPassword;

async function registerArtistAccount() {
    const client = supabase;
    const name = document.getElementById("artist-register-name")?.value.trim();
    const email = document.getElementById("artist-register-email")?.value.trim();
    const password = document.getElementById("artist-register-password")?.value || "";
    const message = document.getElementById("artist-register-message");
    const button = document.getElementById("artist-register-button");
    if (!name || !email || password.length < 8) {
        if (message) message.textContent = "Enter your artist name, email, and a password of at least 8 characters.";
        return;
    }
    if (button) { button.disabled = true; button.textContent = "Submitting..."; }
    try {
        const { data, error } = await client.auth.signUp({
            email, password, options: { data: { display_name: name } }
        });
        if (error) throw error;
        if (!data.user) throw new Error("The registration request could not be created.");
        if (client !== supabase) throw new Error("The active account changed. Please retry the registration.");
        const { data: sessionData, error: sessionError } = await client.auth.getSession();
        if (sessionError) throw sessionError;
        if (sessionData?.session?.user?.id === data.user.id) {
            const { error: profileError } = await client.from("profiles").upsert({
                user_id: data.user.id, display_name: name, bio: "", avatar_url: "", role: "user"
            }, { onConflict: "user_id" });
            if (profileError) throw profileError;
        }
        if (message) message.textContent = sessionData?.session
            ? "Request submitted. Your account is awaiting approval. Dashboard access will be enabled only after an administrator approves it."
            : "Request created. Confirm your email, then sign in. Your artist name has been saved and access will remain pending until an administrator approves it.";
        ["artist-register-name","artist-register-email","artist-register-password"].forEach(id => {
            const field = document.getElementById(id); if (field) field.value = "";
        });
    } catch (error) {
        console.error("Artist registration request error:", error);
        if (message) message.textContent = error.message || "Could not submit the registration request.";
    } finally {
        if (button) { button.disabled = false; button.textContent = "Submit Request"; }
    }
}
window.registerArtistAccount = registerArtistAccount;

async function sendArtistPasswordReset() {
    const client=supabase;
    const email=document.getElementById("artist-forgot-email")?.value.trim();
    const message=document.getElementById("artist-forgot-message"),button=document.getElementById("artist-reset-button");
    if(!email){if(message)message.textContent="Please enter your email address.";return}
    if(button){button.disabled=true;button.textContent="Sending..."}
    try{
        const redirectTo=window.location.origin+window.location.pathname+"?account=artist";
        const {error}=await client.auth.resetPasswordForEmail(email,{redirectTo});
        if(error)throw error;
        if(client===supabase&&message)message.textContent="If an account exists for that email, a password-reset link has been sent.";
    }catch(error){if(client===supabase&&message)message.textContent=error.message||"Could not send the reset link."}
    finally{if(button){button.disabled=false;button.textContent="Send Reset Link"}}
}
window.sendArtistPasswordReset = sendArtistPasswordReset;

let artistPasswordRecoveryActive = false;
async function saveArtistNewPassword() {
    const client=supabase;
    const password=document.getElementById("artist-new-password")?.value||"";
    const confirmation=document.getElementById("artist-confirm-new-password")?.value||"";
    const message=document.getElementById("artist-password-recovery-message"),button=document.getElementById("artist-save-password-button");
    if(!artistPasswordRecoveryActive){if(message)message.textContent="This reset session is no longer active. Request a new reset link.";return}
    if(password.length<8){if(message)message.textContent="Your new password must be at least 8 characters.";return}
    if(password!==confirmation){if(message)message.textContent="The passwords do not match.";return}
    if(button){button.disabled=true;button.textContent="Saving..."}
    try{
        const {data:{session},error:sessionError}=await client.auth.getSession();
        if(sessionError||!session)throw sessionError||new Error("Your reset link has expired. Request a new one.");
        const {error}=await client.auth.updateUser({password});if(error)throw error;
        if(client!==supabase)throw new Error("The active account changed. Please retry the password reset.");
        artistPasswordRecoveryActive=false;
        document.getElementById("artist-new-password").value="";
        document.getElementById("artist-confirm-new-password").value="";
        if(message)message.textContent="Password updated successfully. You can now sign in with your new password.";
        if(button)button.textContent="Password Updated";
        await refreshActiveAccountUI();
    }catch(error){if(message)message.textContent=error.message||"Could not update your password."}
    finally{if(button){button.disabled=false;if(artistPasswordRecoveryActive)button.textContent="Save New Password"}}
}
window.saveArtistNewPassword = saveArtistNewPassword;

async function developerLogin() {
    const pendingClient = getPendingEdenAccountLoginClient();
    const client = pendingClient || supabase;
    const emailInput = document.getElementById("developer-email");
    const passwordInput = document.getElementById("developer-password");
    const message = document.getElementById("developer-login-message");
    const button = document.getElementById("developer-login-button");
    const email = emailInput?.value.trim(), password = passwordInput?.value;
    if (!email || !password) { if (message) message.textContent = "Enter your email and password."; return; }
    if (button) { button.disabled = true; button.textContent = "Signing in..."; }
    try {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        const user = data?.user;
        if (!user) throw new Error("Sign in did not return an account.");
        let { data: profile, error: profileError } = await client.from("profiles")
            .select("user_id, role, display_name, avatar_url").eq("user_id", user.id).maybeSingle();
        if (profileError) throw profileError;
        if (!profile) {
            const suggestedName = user.user_metadata?.display_name || user.email?.split("@")[0] || "Fan";
            const { data: newProfile, error: createError } = await client.from("profiles")
                .insert({ user_id: user.id, display_name: suggestedName, bio: "", avatar_url: "", role: "fan" })
                .select("user_id, role, display_name, avatar_url").single();
            if (createError) throw createError;
            profile = newProfile;
        }
        if (!["artist", "developer"].includes(profile.role)) {
            if (pendingClient) await cancelEdenAccountLogin(client);
            if (message) message.textContent = "This is a Fan Account. Use Add Fan Account to add it to the Account Centre.";
            return;
        }
        let access = { has_artist_access: profile.role === "developer" };
        if (profile.role === "artist") {
            const { data: accessData, error: accessError } = await client.functions.invoke("check-artist-subscription");
            if (accessError) throw accessError;
            access = accessData || { has_artist_access: false };
        }
        if (pendingClient) {
            const activation = await completeEdenAccountLogin(client, user.id);
            if (activation?.error) throw activation.error;
        } else if (client !== supabase) return;
        if (client !== supabase) return;
        developerUserId = user.id;
        await window.saveEdenAccount?.(user, profile, client);
        if (client !== supabase) return;
        if (passwordInput) passwordInput.value = "";
        await refreshActiveAccountUI();
        if (message) message.textContent = access.has_artist_access ? "" :
            "Artist account added. Its subscription has expired; renew it from the Account screen to restore Artist features.";
    } catch (error) {
        console.error("Artist sign-in error:", error);
        if (message) message.textContent = error.message || "Sign in failed. Check your details and try again.";
    } finally {
        if (button) { button.disabled = false; button.textContent = "Sign In"; }
    }
}
window.developerLogin = developerLogin;

window.developerLogin = developerLogin;

async function loadDeveloperReleases(client = supabase, userId = developerUserId) {
    const list = document.getElementById("developer-release-list");
    if (!list || !client || !userId) return;
    list.innerHTML = '<p class="dashboard-empty">Loading releases...</p>';
    try {
        const { data, error } = await client.from("song").select("*").order("title");
        if (client !== supabase || userId !== developerUserId) return;
        if (error) throw error;
        if (!data?.length) { list.innerHTML = '<p class="dashboard-empty">No songs published yet.</p>'; return; }
        list.innerHTML = data.map(song => `
            <div class="developer-release-card">
                <img src="${escapeHtmlAttribute(song.cover_url || "")}" alt="${escapeHtmlAttribute(song.title)} cover">
                <div class="developer-release-info">
                    <h4>${escapeHtml(song.title)}</h4><p>${escapeHtml(song.artist || "Eden")}</p>
                    <div class="developer-release-actions">
                        <button class="secondary-btn" onclick="editSong('${song.id}')">Edit Song</button>
                        <button class="secondary-btn" onclick="editSongLyrics('${song.id}')">Edit Lyrics</button>
                        <button class="danger-btn" onclick="deleteSong('${song.id}')">Delete</button>
                    </div>
                </div>
            </div>`).join("");
    } catch (error) {
        if (client !== supabase || userId !== developerUserId) return;
        console.error("Developer releases error:", error);
        list.innerHTML = '<p class="dashboard-empty">Could not load releases.</p>';
    }
}
async function saveSongToSupabase() {
    const client = supabase, userId = developerUserId;
    const titleInput = document.getElementById("song-title-input");
    const artistInput = document.getElementById("song-artist-input");
    const audioInput = document.getElementById("song-audio-input");
    const coverInput = document.getElementById("song-cover-input");
    const videoInput = document.getElementById("song-video-input");
    const lyricsInput = document.getElementById("song-lyrics-input");
    const saveButton = document.getElementById("save-song-button");
    const title = titleInput?.value.trim(), artist = artistInput?.value.trim() || "Eden";
    const audioFile = audioInput?.files?.[0], coverFile = coverInput?.files?.[0], videoFile = videoInput?.files?.[0];
    const lyrics = lyricsInput?.value.trim() || "";
    if (!userId) { alert("Artist access is required."); return; }
    if (!title || !audioFile || !coverFile) { alert("Enter a song title and select both audio and cover artwork."); return; }
    if (saveButton) { saveButton.disabled = true; saveButton.textContent = "Uploading..."; }
    const uploadedPaths = [];
    try {
        const { data: { user }, error: authError } = await client.auth.getUser();
        if (authError) throw authError;
        if (client !== supabase || user?.id !== userId) throw new Error("The active account changed. Please retry.");
        const { data: profile, error: profileError } = await client.from("profiles").select("role").eq("user_id", userId).single();
        if (profileError) throw profileError;
        const access = await getArtistAccessState(client);
        if (!access.has_artist_access) throw new Error("An active Artist subscription is required to publish songs.");
        const safeTitle = title.replace(/[^a-zA-Z0-9-_]/g, "_").replace(/_+/g, "_");
        const timestamp = Date.now();
        const ext = file => file.name.substring(file.name.lastIndexOf("."));
        const audioPath = `${userId}/${timestamp}_${safeTitle}${ext(audioFile)}`;
        const coverPath = `${userId}/${timestamp}_${safeTitle}_cover${ext(coverFile)}`;
        for (const [path,file] of [[audioPath,audioFile],[coverPath,coverFile]]) {
            const { error } = await client.storage.from("songs").upload(path,file,{cacheControl:"3600",upsert:false});
            if (error) throw error;
            uploadedPaths.push(path);
            if (client !== supabase || userId !== developerUserId) throw new Error("The active account changed. Upload cancelled.");
        }
        let videoUrl = "";
        if (videoFile) {
            const videoPath = `${userId}/${timestamp}_${safeTitle}_video${ext(videoFile)}`;
            const { error } = await client.storage.from("songs").upload(videoPath,videoFile,{cacheControl:"3600",upsert:false});
            if (error) throw error;
            uploadedPaths.push(videoPath);
            videoUrl = client.storage.from("songs").getPublicUrl(videoPath).data?.publicUrl || "";
        }
        const audioUrl = client.storage.from("songs").getPublicUrl(audioPath).data?.publicUrl;
        const coverUrl = client.storage.from("songs").getPublicUrl(coverPath).data?.publicUrl;
        if (!audioUrl || !coverUrl) throw new Error("Could not create public URLs for the uploaded files.");
        const audio = new Audio(); audio.src = audioUrl;
        const duration = await new Promise(resolve => {
            const finish = value => { audio.removeEventListener("loadedmetadata", onLoaded); audio.removeEventListener("error", onError); resolve(value); };
            const onLoaded = () => finish(Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0);
            const onError = () => finish(0);
            audio.addEventListener("loadedmetadata",onLoaded,{once:true}); audio.addEventListener("error",onError,{once:true});
            audio.load();
        });
        if (client !== supabase || userId !== developerUserId) throw new Error("The active account changed. Please retry.");
        const { error: insertError } = await client.from("song").insert({title,artist,duration,audio_url:audioUrl,cover_url:coverUrl,video_url:videoUrl,lyrics});
        if (insertError) throw insertError;
        uploadedPaths.length = 0;
        alert("Song saved successfully!");
        titleInput.value=""; if(artistInput)artistInput.value="Eden"; audioInput.value=""; coverInput.value="";
        if(videoInput)videoInput.value=""; if(lyricsInput)lyricsInput.value="";
        await loadSongsFromSupabase();
        await loadDeveloperReleases(client,userId);
    } catch (error) {
        console.error("Save song error:",error);
        if (client === supabase) alert(error.message || "Could not save the song. Check the browser console for details.");
        if (uploadedPaths.length) {
            const { error: cleanupError } = await client.storage.from("songs").remove(uploadedPaths);
            if (cleanupError) console.warn("Song upload cleanup error:",cleanupError);
        }
    } finally {
        if(saveButton){saveButton.disabled=false;saveButton.textContent="Save Song";}
    }
}

function handleFileUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    const audioUrl = URL.createObjectURL(file);
    const cleanTitle = file.name.replace(/\.[^/.]+$/, "");
    const trackId = "track_" + Date.now();
    
    // Scrape running data cache context fields from manual layout text fields
    const typedLyrics = document.getElementById('manual-lyrics-input').value.trim();

    // Map properties structural dataset mapping configurations directly
    dynamicTrackDatabase[trackId] = {
        id: trackId,
        title: cleanTitle,
        audioUrl: audioUrl,
        lyrics: typedLyrics || ""
    };

    const noSongsMsg = document.getElementById('no-songs-msg');
    if (noSongsMsg) { noSongsMsg.remove(); }

    const songListContainer = document.getElementById('dynamic-song-list');
    const newButton = document.createElement('button');
    newButton.className = 'song-btn';
    newButton.id = `btn_${trackId}`;
    newButton.innerHTML = `🎵 ${cleanTitle}`;
    
    newButton.onclick = function() {
        playSong(trackId);
    };

    songListContainer.appendChild(newButton);
    playSong(trackId);
}
// 4. Custom Manual Lyrics Update Implementation Engine
function saveManualLyrics() {
    const lyricsText = document.getElementById('manual-lyrics-input').value.trim();
    
    if (!activelyPlayingTrackId) {
        alert("Please load or play a track first using Step 1 before assigning manual lyrics to it!");
        return;
    }

    // Write directly into internal variable memory configuration cache layer
    dynamicTrackDatabase[activelyPlayingTrackId].lyrics = lyricsText;
    
    // Command instant refresh layout cycles
    renderLyricsDisplay(activelyPlayingTrackId);
    alert("Lyrics updated successfully for the current track!");
}

// Layout Presentation Transform Engine Layer
function renderLyricsDisplay(trackId) {
    const track = dynamicTrackDatabase[trackId];

    const lyricsBox = document.getElementById('active-lyrics-display');
    const lyricsTextElement = document.getElementById('active-lyrics-text');
    const manualLyricsInput = document.getElementById('manual-lyrics-input');

    // The current Music screen does not have the old lyrics elements.
    // Don't let that stop the player from opening.
    if (!lyricsBox || !lyricsTextElement) {
        return;
    }

    if (track && track.lyrics) {
        lyricsBox.classList.remove('hidden');
        lyricsTextElement.innerHTML = track.lyrics.replace(/\n/g, '<br>');

        if (manualLyricsInput) {
            manualLyricsInput.value = track.lyrics;
        }
    } else {
        lyricsBox.classList.add('hidden');
        lyricsTextElement.innerHTML = '';
    }
}

// 5. Active Newsletter Ingest Hook
function subscribeFan() {
    const emailInput = document.getElementById('fan-email');
    const emailValue = emailInput.value.trim();

    if (emailValue === "") {
        alert("Please enter a valid email address!");
    } else {
        alert(`Awesome! ${emailValue} has been added to the Inner Circle. Stay tuned for updates!`);
        emailInput.value = ""; 
    }
}

// 6. Interactive Multi-Functional Fan Vault Engine Manager
function triggerVaultAction(type, itemName = '') {
    if (type === 'video') {
        alert("🎬 Loading Behind-the-Scenes Trailer... (Exclusive video feature drops fully in Phase 2!)");
    } else if (type === 'merch') {
        alert(`🛍️ "${itemName}" Pre-order option selected! Merch vault purchase functionality arriving next update.`);
    } else if (type === 'concert') {
        alert("🎫 Scanning tour database... No local shows scheduled yet. You'll get an alert here instantly when tour dates drop!");
    } else if (type === 'release') {
        alert("📅 'No Signal Days' is currently in post-production. The exclusive dynamic countdown timer activates in Phase 2!");
    }
}


// ================= MUSIC SCREEN =================

function openMusicScreen() {
    document.querySelectorAll(".profile-screen").forEach(section => {
        section.classList.remove("active");
        section.style.display = "none";
    });

    const screen = document.getElementById("music-screen");

    if (screen) {
        screen.classList.add("active");
        document.body.classList.add("music-open");
    }
}

function closeMusicScreen() {
    const screen = document.getElementById("music-screen");

    if (screen) {
        screen.classList.remove("active");
        document.body.classList.remove("music-open");
    }
}

function searchSongs() {
    const searchInput = document.getElementById("song-search");
    const songs = document.querySelectorAll(".song-row");

    if (!searchInput) return;

    const searchTerm = searchInput.value.toLowerCase().trim();

    let visibleSongs = 0;

    songs.forEach(song => {
        const title = song.dataset.title.toLowerCase();

        if (title.includes(searchTerm)) {
            song.style.display = "flex";
            visibleSongs++;
        } else {
            song.style.display = "none";
        }
    });

    const count = document.getElementById("song-count");

    if (count) {
        count.textContent =
            `${visibleSongs} song${visibleSongs === 1 ? "" : "s"}`;
    }
}
function closeSongPlayer() {
    const player = document.getElementById("song-player");

    if (player) {
        player.classList.remove("active");
    }

    document.body.classList.remove("player-open");
}


function previousSong() {
    if (!loadedTracks.length) return;

    const currentIndex = loadedTracks.findIndex(track => track.id === activelyPlayingTrackId);
    if (currentIndex === -1) return;

    const previousIndex = (currentIndex - 1 + loadedTracks.length) % loadedTracks.length;
    playSong(loadedTracks[previousIndex].id);
}

function nextSong() {
    if (!loadedTracks.length) return;

    const currentIndex = loadedTracks.findIndex(track => track.id === activelyPlayingTrackId);
    if (currentIndex === -1) return;

    const nextIndex = (currentIndex + 1) % loadedTracks.length;
    playSong(loadedTracks[nextIndex].id);
}

function togglePlayer() {
    const audio = document.getElementById("audio-player");
    const playButton = document.getElementById("main-play-button");

    if (!audio || !audio.src) return;

    if (audio.paused) {
        audio.play().catch(error => {
            console.error("Audio playback error:", error);
        });
        if (playButton) playButton.textContent = "❚❚";
    } else {
        audio.pause();
        if (playButton) playButton.textContent = "▶";
    }
}

window.openMusicScreen = openMusicScreen;
window.closeMusicScreen = closeMusicScreen;
window.searchSongs = searchSongs;
window.playSong = playSong;
window.closeSongPlayer = closeSongPlayer;
window.togglePlayer = togglePlayer;
window.previousSong = previousSong;
window.nextSong = nextSong;
window.saveSongToSupabase = saveSongToSupabase;


console.log("EDEN DEBUG - player classes on startup:", document.getElementById("song-player")?.className);


async function editSongLyrics(songId) {
    const editor = document.getElementById("lyrics-editor");
    const titleElement = document.getElementById("lyrics-editor-title");
    const lyricsInput = document.getElementById("lyrics-editor-input");
    const message = document.getElementById("lyrics-editor-message");

    if (!editor || !titleElement || !lyricsInput) return;

    const { data: song, error } = await supabase
        .from("song")
        .select("id, title, lyrics")
        .eq("id", songId)
        .single();

    if (error) {
        console.error("Load lyrics error:", error);
        alert("Could not load the song lyrics.");
        return;
    }

    editor.dataset.songId = song.id;
    titleElement.textContent = "Edit Lyrics — " + song.title;
    lyricsInput.value = song.lyrics || "";

    if (message) message.textContent = "";

    editor.style.display = "block";
    editor.scrollIntoView({ behavior: "smooth", block: "start" });
}

window.editSongLyrics = editSongLyrics;


async function deleteSong(songId) {
    if (!confirm("Are you sure you want to delete this song?")) return;
    const client = supabase;
    const userId = developerUserId;
    if (!userId) { alert("Artist access is required."); return; }
    try {
        const { data: { user }, error: authError } = await client.auth.getUser();
        if (authError) throw authError;
        if (client !== supabase || user?.id !== userId) throw new Error("The active account changed. Please retry.");
        const { data: song, error: songError } = await client.from("song").select("id, title").eq("id", songId).single();
        if (songError) throw songError;
        const { error: deleteError } = await client.from("song").delete().eq("id", songId);
        if (deleteError) throw deleteError;
        if (client !== supabase || userId !== developerUserId) return;
        alert(`"${song.title}" was deleted successfully.`);
        await loadDeveloperReleases(client, userId);
        await loadSongsFromSupabase();
    } catch (error) { console.error("Delete song error:", error); alert(error.message || "Could not delete the song."); }
}

window.deleteSong = deleteSong;


async function loadFunVaultVideos(client = supabase, userId = developerUserId) {
    const list = document.getElementById("fun-vault-list");
    if (!list || !client || !userId) return;
    try {
        const { data: videos, error } = await client.from("fun_vault_videos")
            .select("id, title, description, video_url, thumbnail_url, created_at, is_published");
        if (client !== supabase || userId !== developerUserId) return;
        if (error) throw error;
        if (!videos?.length) { list.innerHTML = '<p class="dashboard-empty">No Fun Vault videos yet.</p>'; return; }
        list.innerHTML = videos.map(video => `
            <article class="developer-release-card">
                <video class="dashboard-vault-video" controls playsinline preload="metadata" src="${escapeHtmlAttribute(video.video_url)}"></video>
                <div><span class="eyebrow">${video.is_published ? "PUBLISHED" : "DRAFT"}</span>
                    <h3>${escapeHtml(video.title)}</h3><p>${escapeHtml(video.description || "")}</p></div>
                <div class="live-control-actions">
                    <button type="button" class="secondary-btn" onclick="editFunVaultVideo('${video.id}')">✏️ Edit</button>
                    <button type="button" class="secondary-btn" onclick="deleteFunVaultVideo('${video.id}')">🗑️ Delete</button>
                </div>
            </article>`).join("");
    } catch (error) {
        if (client !== supabase || userId !== developerUserId) return;
        console.error("Load Fun Vault videos error:", error);
        list.innerHTML = '<p class="dashboard-empty">Could not load Fun Vault videos.</p>';
    }
}

async function editFunVaultVideo(videoId) {
    const client=supabase,userId=developerUserId;if(!videoId||!userId)return;
    try{
        const {data:{user},error:authError}=await client.auth.getUser();if(authError)throw authError;
        if(client!==supabase||user?.id!==userId)throw new Error("The active account changed.");
        const {data:video,error}=await client.from("fun_vault_videos").select("id,title,description,is_published").eq("id",videoId).single();
        if(error)throw error;if(client!==supabase||userId!==developerUserId)return;
        const titleInput=document.getElementById("fun-vault-title"),descriptionInput=document.getElementById("fun-vault-description");
        const publishedInput=document.getElementById("fun-vault-published"),message=document.getElementById("fun-vault-save-message");
        if(titleInput)titleInput.value=video.title||"";if(descriptionInput)descriptionInput.value=video.description||"";
        if(publishedInput)publishedInput.checked=!!video.is_published;
        const button=document.getElementById("save-fun-vault-button");
        if(button){button.textContent="💾 Update Fun Vault Video";button.onclick=()=>updateFunVaultVideo(videoId);}
        if(message)message.textContent="Editing this Fun Vault video.";
        document.getElementById("fun-vault-controls")?.scrollIntoView({behavior:"smooth"});
    }catch(error){console.error("Load Fun Vault video error:",error);showMessage(error.message||"Could not load video.");}
}

async function updateFunVaultVideo(videoId) {
    const client=supabase,userId=developerUserId;
    if(!videoId||!userId)return;
    const title=document.getElementById("fun-vault-title")?.value.trim();
    const description=document.getElementById("fun-vault-description")?.value.trim()||"";
    const isPublished=document.getElementById("fun-vault-published")?.checked??true;
    const message=document.getElementById("fun-vault-save-message"),videoFile=document.getElementById("fun-vault-video-input")?.files?.[0];
    if(!title){if(message)message.textContent="Please enter a video title.";return}
    let newPath=null,oldVideoUrl="";
    try{
        const {data:{user},error:authError}=await client.auth.getUser();if(authError)throw authError;
        if(client!==supabase||user?.id!==userId)throw new Error("The active account changed.");
        const {data:oldVideo,error:fetchError}=await client.from("fun_vault_videos").select("video_url").eq("id",videoId).single();
        if(fetchError)throw fetchError;oldVideoUrl=oldVideo?.video_url||"";
        let videoUrl;
        if(videoFile){
            const ext=videoFile.name.split(".").pop()?.toLowerCase()||"mp4";
            newPath=`${userId}/${crypto.randomUUID()}.${ext}`;
            const {error:uploadError}=await client.storage.from("fun-vault-videos").upload(newPath,videoFile,{upsert:false,contentType:videoFile.type});
            if(uploadError)throw uploadError;
            videoUrl=client.storage.from("fun-vault-videos").getPublicUrl(newPath).data?.publicUrl;
            if(!videoUrl)throw new Error("Could not create the replacement video URL.");
        }
        if(client!==supabase||userId!==developerUserId)throw new Error("The active account changed. Update cancelled.");
        const updateData={title,description,is_published:isPublished};if(videoUrl)updateData.video_url=videoUrl;
        const {error}=await client.from("fun_vault_videos").update(updateData).eq("id",videoId);
        if(error)throw error;
        newPath=null;
        if(videoFile&&oldVideoUrl){
            const marker="/storage/v1/object/public/fun-vault-videos/";
            if(oldVideoUrl.includes(marker)){const oldPath=decodeURIComponent(oldVideoUrl.split(marker)[1]);const {error:removeError}=await client.storage.from("fun-vault-videos").remove([oldPath]);if(removeError)console.warn("Old Fun Vault video cleanup error:",removeError);}
        }
        if(message)message.textContent="Fun Vault video updated successfully!";
        document.getElementById("fun-vault-title").value="";document.getElementById("fun-vault-description").value="";
        document.getElementById("fun-vault-video-input").value="";
        const publishedInput=document.getElementById("fun-vault-published");if(publishedInput)publishedInput.checked=true;
        const button=document.getElementById("save-fun-vault-button");if(button){button.textContent="Upload Fun Vault Video";button.onclick=saveFunVaultVideo;}
        await loadFunVaultVideos(client,userId);
    }catch(error){
        console.error("Update Fun Vault video error:",error);
        if(message&&client===supabase)message.textContent=error.message||"Could not update video.";
        if(newPath){const {error:cleanupError}=await client.storage.from("fun-vault-videos").remove([newPath]);if(cleanupError)console.warn("Replacement video cleanup error:",cleanupError);}
    }
}

window.editFunVaultVideo = editFunVaultVideo;
window.updateFunVaultVideo = updateFunVaultVideo;

async function saveFunVaultVideo() {
    const client=supabase,userId=developerUserId;
    const titleInput=document.getElementById("fun-vault-title"),descriptionInput=document.getElementById("fun-vault-description");
    const videoInput=document.getElementById("fun-vault-video-input"),publishedInput=document.getElementById("fun-vault-published");
    const message=document.getElementById("fun-vault-save-message"),button=document.getElementById("save-fun-vault-button");
    const title=titleInput?.value.trim(),description=descriptionInput?.value.trim()||"",videoFile=videoInput?.files?.[0];
    const isPublished=publishedInput?.checked??true;
    if(!title||!videoFile){if(message)message.textContent="Enter a video title and choose a video file.";return}
    if(!userId){if(message)message.textContent="Artist access is required.";return}
    if(button){button.disabled=true;button.textContent="Uploading..."}
    let uploadedPath=null;
    try{
        const {data:{user},error:authError}=await client.auth.getUser();if(authError)throw authError;
        if(client!==supabase||user?.id!==userId)throw new Error("The active account changed.");
        const {data:profile,error:profileError}=await client.from("profiles").select("role").eq("user_id",userId).single();
        if(profileError)throw profileError;
        const access = await getArtistAccessState(client);
        if(!access.has_artist_access)throw new Error("An active Artist subscription is required.");
        const ext=videoFile.name.split(".").pop()?.toLowerCase()||"mp4";
        uploadedPath=`${userId}/${crypto.randomUUID()}.${ext}`;
        const {error:uploadError}=await client.storage.from("fun-vault-videos").upload(uploadedPath,videoFile,{upsert:false,contentType:videoFile.type});
        if(uploadError)throw uploadError;
        if(client!==supabase||userId!==developerUserId)throw new Error("The active account changed. Upload cancelled.");
        const videoUrl=client.storage.from("fun-vault-videos").getPublicUrl(uploadedPath).data?.publicUrl;
        if(!videoUrl)throw new Error("Video uploaded, but its URL could not be created.");
        const {error:insertError}=await client.from("fun_vault_videos").insert({title,description,video_url:videoUrl,thumbnail_url:"",is_published:isPublished});
        if(insertError)throw insertError;
        uploadedPath=null;
        if(message)message.textContent="Fun Vault video uploaded successfully!";
        if(titleInput)titleInput.value="";if(descriptionInput)descriptionInput.value="";if(videoInput)videoInput.value="";
        await loadFunVaultVideos(client,userId);
    }catch(error){
        console.error("Fun Vault upload error:",error);
        if(message&&client===supabase)message.textContent=error.message||"Could not upload the video.";
        if(uploadedPath){const {error:cleanupError}=await client.storage.from("fun-vault-videos").remove([uploadedPath]);if(cleanupError)console.warn("Fun Vault upload cleanup error:",cleanupError);}
    }finally{if(button){button.disabled=false;button.textContent="Upload Fun Vault Video";}}
}

async function deleteFunVaultVideo(videoId) {
    if(!videoId||!developerUserId||!confirm("Delete this Fun Vault video?"))return;
    const client=supabase,userId=developerUserId;
    try{
        const {data:{user},error:authError}=await client.auth.getUser();if(authError)throw authError;
        if(client!==supabase||user?.id!==userId)throw new Error("The active account changed.");
        const {data:video,error:videoError}=await client.from("fun_vault_videos").select("video_url").eq("id",videoId).single();
        if(videoError)throw videoError;
        const {error:deleteError}=await client.from("fun_vault_videos").delete().eq("id",videoId);
        if(deleteError)throw deleteError;
        if(client!==supabase||userId!==developerUserId)return;
        const marker="/storage/v1/object/public/fun-vault-videos/",url=video?.video_url||"";
        if(url.includes(marker)){const path=decodeURIComponent(url.split(marker)[1]);const {error:storageError}=await client.storage.from("fun-vault-videos").remove([path]);if(storageError)console.warn("Deleted video record but could not remove storage file:",storageError);}
        await loadFunVaultVideos(client,userId);
    }catch(error){console.error("Delete Fun Vault video error:",error);showMessage(error.message||"Could not delete the video.");}
}

window.loadFunVaultVideos = loadFunVaultVideos;
window.saveFunVaultVideo = saveFunVaultVideo;
window.deleteFunVaultVideo = deleteFunVaultVideo;


async function loadDeveloperProfile(client = supabase, userId = developerUserId) {
    const displayNameInput = document.getElementById("profile-display-name");
    const bioInput = document.getElementById("profile-bio");
    if (!displayNameInput || !bioInput || !client || !userId) return;
    try {
        const { data: profile, error } = await client.from("profiles")
            .select("display_name, bio, avatar_url, role").eq("user_id", userId).single();
        if (client !== supabase || userId !== developerUserId) return;
        if (error) throw error;
        if (!["artist", "developer"].includes(profile.role)) return;
        displayNameInput.value = profile.display_name || "";
        bioInput.value = profile.bio || "";
        updateDeveloperAvatar(profile.avatar_url || "");
        await loadSocialLinksEditor(userId, client);
    } catch (error) { if (client === supabase && userId === developerUserId) console.error("Load developer profile error:", error); }
}

function updateDeveloperAvatar(url) {
    const image = document.getElementById("developer-profile-avatar");
    const placeholder = document.getElementById("developer-profile-avatar-placeholder");

    if (!image || !placeholder) return;

    if (url) {
        image.src = url;
        image.style.display = "block";
        placeholder.style.display = "none";
    } else {
        image.removeAttribute("src");
        image.style.display = "none";
        placeholder.style.display = "flex";
    }
}

function addSocialLinkField(platform = "", url = "") {
    const container = document.getElementById("social-links-editor");

    if (!container) return;

    const row = document.createElement("div");
    row.className = "social-link-editor-row";

    const platformInput = document.createElement("input");
    platformInput.type = "text";
    platformInput.className = "social-platform-input";
    platformInput.placeholder = "Platform name";
    platformInput.value = platform;

    const urlInput = document.createElement("input");
    urlInput.type = "url";
    urlInput.className = "social-url-input";
    urlInput.placeholder = "https://...";
    urlInput.value = url;

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "secondary-btn remove-social-link-button";
    removeButton.textContent = "Remove";

    removeButton.addEventListener("click", () => {
        row.remove();
    });

    row.appendChild(platformInput);
    row.appendChild(urlInput);
    row.appendChild(removeButton);

    container.appendChild(row);
}

let socialLinksEditorLoadedForUser = null;
async function loadSocialLinksEditor(userId, client = supabase) {
    const container = document.getElementById("social-links-editor");
    if (!container || !client || !userId) return false;
    socialLinksEditorLoadedForUser = null;
    try {
        const { data: links, error } = await client.from("profile_social_links")
            .select("id, platform_name, profile_url").eq("profile_user_id", userId)
            .order("created_at", { ascending: true });
        if (client !== supabase || userId !== developerUserId) return false;
        if (error) throw error;
        container.innerHTML = "";
        if (!links?.length) addSocialLinkField();
        else links.forEach(link => addSocialLinkField(link.platform_name, link.profile_url));
        socialLinksEditorLoadedForUser = userId;
        return true;
    } catch (error) {
        if (client === supabase && userId === developerUserId) console.error("Load social links error:", error);
        return false;
    }
}

async function saveDeveloperProfile() {
    const client = supabase;
    const displayNameInput = document.getElementById("profile-display-name");
    const bioInput = document.getElementById("profile-bio");
    const avatarFileInput = document.getElementById("profile-avatar-file");
    const message = document.getElementById("profile-save-message");
    const button = document.getElementById("save-profile-button");
    const displayName = displayNameInput?.value.trim();
    const bio = bioInput?.value.trim() || "";
    if (!displayName) { if (message) message.textContent = "Please enter a display name."; return; }
    if (button) { button.disabled = true; button.textContent = "Saving..."; }
    const stillActive = () => client === supabase && !!developerUserId;
    try {
        const { data: { user }, error: userError } = await client.auth.getUser();
        if (userError) throw userError;
        const userId = user?.id;
        if (!userId || userId !== developerUserId) throw new Error("Artist session not found. Please sign in again.");
        const { data: currentProfile, error: currentError } = await client.from("profiles")
            .select("avatar_url, role").eq("user_id", userId).single();
        if (currentError) throw currentError;
        if (!["artist", "developer"].includes(currentProfile?.role)) throw new Error("Artist access is required to edit this profile.");
        const access = await getArtistAccessState(client);
        if (!access.has_artist_access) throw new Error("An active Artist subscription is required to edit this profile.");
        let avatarUrl = currentProfile.avatar_url || "";
        const avatarFile = avatarFileInput?.files?.[0];
        if (avatarFile) {
            const fileExtension = avatarFile.name.split(".").pop()?.toLowerCase() || "jpg";
            const filePath = userId + "/avatar." + fileExtension;
            const { error: uploadError } = await client.storage.from("profiles-avatars")
                .upload(filePath, avatarFile, { upsert: true, contentType: avatarFile.type });
            if (uploadError) throw uploadError;
            const { data: publicUrlData } = client.storage.from("profiles-avatars").getPublicUrl(filePath);
            avatarUrl = publicUrlData?.publicUrl || avatarUrl;
        }
        if (!stillActive()) throw new Error("The active account changed. Please retry.");
        const { error: profileError } = await client.from("profiles").update({
            display_name: displayName, bio, avatar_url: avatarUrl
        }).eq("user_id", userId);
        if (profileError) throw profileError;
        if (!stillActive()) return;
        if (socialLinksEditorLoadedForUser !== userId) {
            updateDeveloperAvatar(avatarUrl);
            if (message) message.textContent = "Profile details saved. Social links were left unchanged because they could not be loaded safely.";
            if (avatarFileInput) avatarFileInput.value = "";
            return;
        }
        const rows = Array.from(document.querySelectorAll(".social-link-editor-row")).map(row => ({
            platform_name: row.querySelector(".social-platform-input")?.value.trim(),
            profile_url: row.querySelector(".social-url-input")?.value.trim()
        })).filter(link => link.platform_name && link.profile_url);
        const { data: oldLinks, error: oldLinksError } = await client.from("profile_social_links")
            .select("id").eq("profile_user_id", userId);
        if (oldLinksError) throw new Error("Profile saved, but existing social links could not be checked. They were left unchanged.");
        if (!stillActive()) return;
        let insertedIds = [];
        if (rows.length) {
            const { data: inserted, error: insertError } = await client.from("profile_social_links")
                .insert(rows.map(link => ({ profile_user_id: userId, ...link }))).select("id");
            if (insertError) throw new Error("Profile saved, but new social links could not be saved. Existing links were preserved.");
            insertedIds = (inserted || []).map(link => link.id);
        }
        if (!stillActive()) return;
        const oldIds = (oldLinks || []).map(link => link.id).filter(id => !insertedIds.includes(id));
        if (oldIds.length) {
            const { error: deleteError } = await client.from("profile_social_links").delete()
                .eq("profile_user_id", userId).in("id", oldIds);
            if (deleteError) throw new Error("Profile saved and new links added, but some previous links could not be replaced.");
        }
        if (!stillActive()) return;
        updateDeveloperAvatar(avatarUrl);
        if (message) message.textContent = "Profile saved successfully!";
        if (avatarFileInput) avatarFileInput.value = "";
    } catch (error) {
        console.error("Save developer profile error:", error);
        if (message && client === supabase) message.textContent = error.message || "Could not save the profile.";
    } finally {
        if (button) { button.disabled = false; button.textContent = "Save Profile"; }
    }
}


function selectProfileContentTab(tab) {
    const allowedTabs = {
        posts: ["No posts yet", "Published profile posts will appear here."],
        reels: ["No reels yet", "Published profile videos will appear here."],
        tagged: ["No tagged content", "Content featuring this account will appear here."]
    };
    const selected = allowedTabs[tab] ? tab : "posts";
    document.querySelectorAll(".profile-content-tab").forEach(button => {
        const active = button.dataset.profileTab === selected;
        button.classList.toggle("active", active);
        button.setAttribute("aria-selected", String(active));
    });
    const grid = document.getElementById("profile-content-grid");
    if (grid) {
        const [heading, description] = allowedTabs[selected];
        grid.innerHTML = '<div class="profile-content-empty"><strong>' + heading + '</strong><span>' + description + '</span></div>';
    }
}
window.selectProfileContentTab = selectProfileContentTab;

let profileMoreOptionsRequestId = 0;

function toggleProfileMoreOptions(forceOpen) {
    const menu = document.getElementById("profile-more-options-menu");
    const button = document.getElementById("profile-more-options-button");
    if (!menu || !button) return;
    const isOpen = button.getAttribute("aria-expanded") === "true";
    const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : !isOpen;
    menu.style.display = shouldOpen ? "block" : "none";
    button.setAttribute("aria-expanded", String(shouldOpen));
    if (!shouldOpen) return;

    // Rebuild the account controls when opening the menu. This avoids relying
    // on a previous profile-screen load having completed after artist login.
    const client = supabase;
    const requestId = ++profileMoreOptionsRequestId;
    (async () => {
        try {
            const { data: { session }, error: sessionError } = await client.auth.getSession();
            if (sessionError) throw sessionError;
            if (client !== supabase || requestId !== profileMoreOptionsRequestId) return;
            if (!session?.user) {
                await renderEdenAccountCentre(null);
                return;
            }
            const { data: profile, error: profileError } = await client.from("profiles")
                .select("user_id, role, display_name, avatar_url")
                .eq("user_id", session.user.id).maybeSingle();
            if (client !== supabase || requestId !== profileMoreOptionsRequestId) return;
            if (profileError) console.error("More Options account load error:", profileError);
            if (profile) await window.saveEdenAccount?.(session.user, profile, client);
            if (client !== supabase || requestId !== profileMoreOptionsRequestId) return;
            await renderEdenAccountCentre(session.user.id, profile?.role || null);
        } catch (error) {
            if (client === supabase && requestId === profileMoreOptionsRequestId) {
                console.error("More Options menu refresh error:", error);
                const section = document.getElementById("account-centre-section");
                if (section) section.style.display = "block";
            }
        }
    })();
}

function closeProfileMoreOptionsOnOutsideClick(event) {
    const wrapper = document.querySelector(".profile-more-options");
    if (wrapper && !wrapper.contains(event.target)) toggleProfileMoreOptions(false);
}
document.addEventListener("click", closeProfileMoreOptionsOnOutsideClick);
document.addEventListener("keydown", event => {
    if (event.key === "Escape") toggleProfileMoreOptions(false);
});

window.toggleProfileMoreOptions = toggleProfileMoreOptions;

async function renderEdenAccountCentre(activeUserId = null, activeRole = null) {
    const section = document.getElementById("account-centre-section");
    const list = document.getElementById("account-centre-list");
    if (!section || !list) return;
    // The Account Centre must remain available even while a new login is pending
    // or the active session is temporarily unavailable.
    section.style.display = "block";
    list.replaceChildren();
    const fanLogoutButton = document.getElementById("profile-fan-logout-button");
    const artistLogoutButton = document.getElementById("profile-artist-logout-button");
    const artistDashboardButton = document.getElementById("profile-artist-dashboard-button");
    if (artistDashboardButton) artistDashboardButton.style.display = "none";
    if (fanLogoutButton) fanLogoutButton.style.display = "none";
    if (artistLogoutButton) artistLogoutButton.style.display = "none";
    const activeAccount = (window.getSavedEdenAccounts?.() || []).find(account => account.user_id === activeUserId);
    const role = activeRole || activeAccount?.role || null;
    if (activeUserId && role === "fan" && fanLogoutButton) fanLogoutButton.style.display = "block";
    if (activeUserId && (role === "artist" || role === "developer")) {
        if (artistLogoutButton) artistLogoutButton.style.display = "block";
    }
    if (activeUserId && (role === "artist" || role === "developer") && artistDashboardButton) {
        const { data: access } = await supabase.functions.invoke("check-artist-subscription");
        if (access?.has_artist_access) artistDashboardButton.style.display = "block";
    }

    const accounts = (window.getSavedEdenAccounts?.() || []).slice(0, 7);
    for (const account of accounts) {
        const row = document.createElement("div");
        row.className = "account-centre-row";
        const details = document.createElement("div");
        details.className = "account-centre-details";
        const name = document.createElement("strong");
        name.textContent = account.display_name || account.email || "Eden Music Account";
        const meta = document.createElement("small");
        const roleLabel = account.role === "developer" ? "Developer account" : account.role === "artist" ? "Artist account" : account.role === "fan" ? "Fan account" : "Eden Music account";
        meta.textContent = (account.email || "") + " · " + roleLabel;
        details.append(name, meta);
        row.appendChild(details);

        if (account.user_id === activeUserId) {
            const active = document.createElement("span");
            active.className = "account-centre-active";
            active.textContent = "Active";
            row.appendChild(active);
        } else {
            const actions = document.createElement("div");
            actions.className = "account-centre-actions";
            const switchButton = document.createElement("button");
            switchButton.type = "button";
            switchButton.className = "secondary-btn";
            switchButton.textContent = "Switch";
            switchButton.addEventListener("click", async () => {
                switchButton.disabled = true;
                switchButton.textContent = "Switching...";
                const result = await window.switchSavedEdenAccount(account.user_id);
                if (result?.error) {
                    const message = document.getElementById("account-centre-message");
                    if (message) message.textContent = result.error.message;
                    switchButton.disabled = false;
                    switchButton.textContent = "Switch";
                    return;
                }
                await refreshActiveAccountUI();
            });
            const removeButton = document.createElement("button");
            removeButton.type = "button";
            removeButton.className = "text-btn";
            removeButton.textContent = "Remove";
            removeButton.addEventListener("click", () => {
                const result = window.removeSavedEdenAccount(account.user_id);
                const message = document.getElementById("account-centre-message");
                if (message) message.textContent = result?.error?.message || "Account removed from this device.";
                renderEdenAccountCentre(activeUserId);
            });
            actions.append(switchButton, removeButton);
            row.appendChild(actions);
        }
        list.appendChild(row);
    }
}

async function addAnotherAccount(role) {
    const savedAccounts = window.getSavedEdenAccounts?.() || [];
    if (savedAccounts.length >= 7) {
        const message = document.getElementById("account-centre-message");
        if (message) message.textContent = "You can have a maximum of 7 accounts in the Account Centre.";
        return;
    }
    const { data: { session } } = await supabase.auth.getSession();

    // Preserve the current account and give the new login its own persistent auth client.
    if (session?.user) await window.saveEdenAccount?.(session.user);
    // Keep the current account active for both account types until the new
    // credentials are verified and the account role is accepted.
    beginEdenAccountLogin();

    closeProfileScreen();

    if (role === "fan") {
        const screen = document.getElementById("fan-account-screen");
        if (!screen) {
            console.error("Fan account screen not found.");
            return;
        }
        screen.classList.add("active");
        screen.style.display = "block";
        showFanLogin();
        return;
    }

    const dashboard = document.getElementById("artist-dashboard");
    if (dashboard) {
        dashboard.classList.add("login-required");
        dashboard.style.display = "block";
    }
    showArtistLogin();
}

window.addAnotherAccount = addAnotherAccount;

let activeViewedProfileId = null;
let activeOwnProfileId = null;
let accountSearchTimer = null;

let publicProfileLoadId = 0;
async function loadPublicProfile(targetUserId = null) {
    const loadId = ++publicProfileLoadId;
    const client = supabase;
    const { data: { session } } = await client.auth.getSession();
    if (client !== supabase || loadId !== publicProfileLoadId) return;
    const fanAccessSection = document.querySelector(".fan-access-section");
    const artistHeader = document.getElementById("artist-public-profile-header");
    const socialSection = document.getElementById("artist-public-social-section");
    const editToggle = document.getElementById("profile-edit-toggle");
    const editPanel = document.getElementById("profile-edit-panel");
    const followButton = document.getElementById("profile-follow-button");
    const backButton = document.getElementById("profile-back-to-own-button");
    const profileName = document.getElementById("public-profile-name");
    const profileUsername = document.getElementById("public-profile-username");
    const profileBio = document.getElementById("public-profile-bio");
    const profileRole = document.getElementById("public-profile-role");
    const profileAvatar = document.getElementById("public-profile-avatar");
    const profileAvatarPlaceholder = document.getElementById("public-profile-avatar-placeholder");
    const followersCount = document.getElementById("profile-followers-count");
    const followingCount = document.getElementById("profile-following-count");
    const socialContainer = document.getElementById("public-social-links");

    // Clear the previous account immediately so a failed/new request cannot
    // leave another person's details visible while this profile loads.
    if (profileName) profileName.textContent = "Loading profile...";
    if (profileUsername) profileUsername.textContent = "";
    if (profileBio) profileBio.textContent = "";
    if (profileRole) profileRole.textContent = "";
    if (profileAvatar) { profileAvatar.removeAttribute("src"); profileAvatar.style.display = "none"; }
    if (profileAvatarPlaceholder) profileAvatarPlaceholder.style.display = "flex";
    if (followersCount) followersCount.textContent = "—";
    if (followingCount) followingCount.textContent = "—";
    if (socialContainer) socialContainer.replaceChildren();
    if (socialSection) socialSection.style.display = "none";
    if (editToggle) editToggle.style.display = "none";
    if (editPanel) editPanel.style.display = "none";

    activeViewedProfileId = null;
    if (followButton) {
        followButton.style.setProperty("display", "none", "important");
        followButton.disabled = false;
        followButton.classList.remove("is-following");
        followButton.textContent = "Follow";
    }
    if (backButton) backButton.style.display = "none";

    if (artistHeader) artistHeader.style.display = "block";
    if (fanAccessSection) fanAccessSection.style.display = session?.user ? "none" : "block";

    let ownProfile = null;
    if (session?.user) {
        const { data, error } = await client.from("profiles")
            .select("user_id, username, display_name, bio, avatar_url, role")
            .eq("user_id", session.user.id).maybeSingle();
        if (client !== supabase || loadId !== publicProfileLoadId) return;
        if (error) console.error("Account profile load error:", error);
        ownProfile = data || null;
        activeOwnProfileId = session.user.id;
        await window.saveEdenAccount?.(session.user, ownProfile, client);
        if (client !== supabase || loadId !== publicProfileLoadId) return;
        await renderEdenAccountCentre(session.user.id, ownProfile?.role || null);
    } else {
        activeOwnProfileId = null;
        await renderEdenAccountCentre(null);
    }

    let profile = null;
    if (targetUserId) {
        const { data, error } = await client.from("profiles")
            .select("user_id, username, display_name, bio, avatar_url, role")
            .eq("user_id", targetUserId).maybeSingle();
        if (client !== supabase || loadId !== publicProfileLoadId) return;
        if (error) console.error("Selected profile load error:", error);
        profile = data || null;
    } else if (session?.user && ownProfile) {
        profile = ownProfile;
    } else {
        const { data, error } = await client.from("profiles")
            .select("user_id, username, display_name, bio, avatar_url, role")
            .eq("role", "developer").limit(1).maybeSingle();
        if (client !== supabase || loadId !== publicProfileLoadId) return;
        if (error) console.error("Public artist profile error:", error);
        profile = data || null;
    }

    if (!profile) {
        activeViewedProfileId = null;
        if (profileName) profileName.textContent = "Profile unavailable";
        if (profileBio) profileBio.textContent = "This account could not be loaded.";
        if (followersCount) followersCount.textContent = "—";
        if (followingCount) followingCount.textContent = "—";
        if (socialContainer) socialContainer.replaceChildren();
        if (socialSection) socialSection.style.display = "none";
        return;
    }

    activeViewedProfileId = profile.user_id;
    const isOwnProfile = !!session?.user && profile.user_id === session.user.id;
    const canFollowViewedProfile = !!session?.user && !!targetUserId && !isOwnProfile;
    const name = document.getElementById("public-profile-name");
    const username = document.getElementById("public-profile-username");
    const bio = document.getElementById("public-profile-bio");
    const avatar = document.getElementById("public-profile-avatar");
    const placeholder = document.getElementById("public-profile-avatar-placeholder");
    const roleLabel = document.getElementById("public-profile-role");

    if (name) name.textContent = profile.display_name || (profile.role === "developer" ? "Eden" : "Eden Music Member");
    if (username) username.textContent = profile.username ? "@" + profile.username : "";
    if (bio) bio.textContent = profile.bio || "";
    if (roleLabel) roleLabel.textContent = profile.role === "developer" ? "Artist" : profile.role === "fan" ? "Fan" : "Member";

    if (avatar && placeholder) {
        if (profile.avatar_url) {
            avatar.src = profile.avatar_url;
            avatar.style.display = "block";
            placeholder.style.display = "none";
        } else {
            avatar.removeAttribute("src");
            avatar.style.display = "none";
            placeholder.style.display = "flex";
        }
    }

    if (editToggle) editToggle.style.display = isOwnProfile ? "inline-flex" : "none";
    if (editPanel) editPanel.style.display = "none";
    if (editToggle) editToggle.setAttribute("aria-expanded", "false");
    if (followButton) followButton.style.setProperty("display", canFollowViewedProfile ? "inline-flex" : "none", "important");
    if (backButton) backButton.style.display = targetUserId && !isOwnProfile ? "inline-flex" : "none";

    if (isOwnProfile) {
        const usernameInput = document.getElementById("profile-edit-username");
        const displayInput = document.getElementById("profile-edit-display-name");
        const bioInput = document.getElementById("profile-edit-bio");
        const fileInput = document.getElementById("profile-edit-avatar");
        if (usernameInput) usernameInput.value = profile.username || "";
        if (displayInput) displayInput.value = profile.display_name || "";
        if (bioInput) bioInput.value = profile.bio || "";
        if (fileInput) fileInput.value = "";
        const msg = document.getElementById("profile-edit-message");
        if (msg) msg.textContent = "";
    }

    const [followers, following] = await Promise.all([
        client.from("account_follows").select("id", { count: "exact", head: true }).eq("following_id", profile.user_id),
        client.from("account_follows").select("id", { count: "exact", head: true }).eq("follower_id", profile.user_id)
    ]);
    if (client !== supabase || loadId !== publicProfileLoadId) return;
    if (followersCount) followersCount.textContent = followers.error ? "—" : String(followers.count ?? 0);
    if (followingCount) followingCount.textContent = following.error ? "—" : String(following.count ?? 0);
    if (followers.error) console.error("Profile followers count error:", followers.error);
    if (following.error) console.error("Profile following count error:", following.error);

    if (followButton && canFollowViewedProfile) {
        const { data: existingFollow, error: followLookupError } = await client.from("account_follows")
            .select("id").eq("follower_id", session.user.id).eq("following_id", profile.user_id).maybeSingle();
        if (client !== supabase || loadId !== publicProfileLoadId) return;
        if (followLookupError) {
            console.error("Profile follow state error:", followLookupError);
            followButton.textContent = "Follow";
            followButton.classList.remove("is-following");
        } else {
            followButton.textContent = existingFollow ? "Unfollow" : "Follow";
            followButton.classList.toggle("is-following", !!existingFollow);
        }
    }

    if (socialSection) socialSection.style.display = profile.role === "developer" ? "block" : "none";

    if (socialContainer) {
        socialContainer.innerHTML = "";
        if (profile.role === "developer") {
            const { data: links, error: linksError } = await client.from("profile_social_links")
                .select("platform_name, profile_url").eq("profile_user_id", profile.user_id)
                .order("created_at", { ascending: true });
            if (client !== supabase || loadId !== publicProfileLoadId) return;
            if (linksError) console.error("Public social links error:", linksError);
            if (!links?.length) {
                const empty = document.createElement("p");
                empty.textContent = "No social links added yet.";
                socialContainer.appendChild(empty);
            } else {
                links.forEach(link => {
                    const anchor = document.createElement("a");
                    let safeUrl;
                    try {
                        safeUrl = new URL(link.profile_url);
                    } catch {
                        return;
                    }
                    if (!["https:", "http:"].includes(safeUrl.protocol)) return;
                    anchor.href = safeUrl.href;
                    anchor.target = "_blank";
                    anchor.rel = "noopener noreferrer";
                    anchor.textContent = link.platform_name || "Social profile";
                    socialContainer.appendChild(anchor);
                });
            }
        }
    }
}

function toggleProfileEditor(forceOpen) {
    const panel = document.getElementById("profile-edit-panel");
    const button = document.getElementById("profile-edit-toggle");
    if (!panel || !button) return;
    const open = typeof forceOpen === "boolean" ? forceOpen : panel.style.display === "none";
    panel.style.display = open ? "block" : "none";
    button.setAttribute("aria-expanded", String(open));
    button.textContent = open ? "Close Editor" : "Edit Profile";
}
window.toggleProfileEditor = toggleProfileEditor;

async function saveAccountProfile() {
    const client = supabase;
    const viewedProfileId = activeViewedProfileId;
    const ownProfileId = activeOwnProfileId;
    const { data: { session }, error: sessionError } = await client.auth.getSession();
    if (sessionError) {
        const message = document.getElementById("profile-edit-message");
        if (message) message.textContent = sessionError.message || "Could not verify the active account.";
        return;
    }
    if (client !== supabase || !session?.user || session.user.id !== ownProfileId ||
        viewedProfileId !== session.user.id || viewedProfileId !== activeViewedProfileId) return;
    const stillActive = () => client === supabase &&
        activeOwnProfileId === session.user.id && activeViewedProfileId === session.user.id;

    const usernameInput = document.getElementById("profile-edit-username");
    const displayInput = document.getElementById("profile-edit-display-name");
    const bioInput = document.getElementById("profile-edit-bio");
    const fileInput = document.getElementById("profile-edit-avatar");
    const button = document.getElementById("profile-edit-save");
    const message = document.getElementById("profile-edit-message");
    const username = (usernameInput?.value || "").trim().replace(/^@+/, "").toLowerCase();
    const displayName = (displayInput?.value || "").trim();
    const bio = (bioInput?.value || "").trim();
    const file = fileInput?.files?.[0] || null;

    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
        if (message) message.textContent = "Username must be 3–24 characters using letters, numbers or underscores.";
        return;
    }
    if (!displayName) {
        if (message) message.textContent = "Please enter a display name.";
        return;
    }
    if (file && (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024)) {
        if (message) message.textContent = "Choose an image under 5 MB.";
        return;
    }

    if (button) { button.disabled = true; button.textContent = "Saving..."; }
    if (message) message.textContent = "Saving your profile...";
    try {
        const updates = { username, display_name: displayName, bio };
        if (file) {
            const extension = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
            const path = session.user.id + "/avatar." + extension;
            const { error: uploadError } = await client.storage.from("profiles-avatars")
                .upload(path, file, { upsert: true, contentType: file.type });
            if (uploadError) throw uploadError;
            if (!stillActive()) throw new Error("The active account changed. Please retry.");
            const { data } = client.storage.from("profiles-avatars").getPublicUrl(path);
            updates.avatar_url = data.publicUrl + "?v=" + Date.now();
        }

        if (!stillActive()) throw new Error("The active account changed. Please retry.");
        const { error } = await client.from("profiles").update(updates).eq("user_id", session.user.id);
        if (error) throw error;
        if (!stillActive()) return;
        if (message) message.textContent = "Profile updated successfully.";
        if (!stillActive()) return;
        await loadPublicProfile();
        toggleProfileEditor(false);
    } catch (error) {
        console.error("Profile update error:", error);
        if (message && client === supabase) message.textContent = error?.code === "23505" ? "That username is already taken." : (error.message || "Could not update your profile.");
    } finally {
        if (button && client === supabase && stillActive()) {
            button.disabled = false;
            button.textContent = "Save Changes";
        }
    }
}
window.saveAccountProfile = saveAccountProfile;

async function toggleAccountFollow() {
    const client = supabase;
    const viewedProfileId = activeViewedProfileId;
    const button = document.getElementById("profile-follow-button");
    if (!viewedProfileId) return;
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try {
        const { data: { session }, error: sessionError } = await client.auth.getSession();
        if (sessionError) throw sessionError;
        if (client !== supabase || viewedProfileId !== activeViewedProfileId) return;
        if (!session?.user || viewedProfileId === session.user.id) return;

        const { data: existing, error: lookupError } = await client.from("account_follows")
            .select("id").eq("follower_id", session.user.id).eq("following_id", viewedProfileId).maybeSingle();
        if (lookupError) throw lookupError;
        if (client !== supabase || viewedProfileId !== activeViewedProfileId) return;

        if (existing) {
            const { error } = await client.from("account_follows").delete()
                .eq("id", existing.id).eq("follower_id", session.user.id);
            if (error) throw error;
        } else {
            const { error } = await client.from("account_follows").insert({
                follower_id: session.user.id, following_id: viewedProfileId
            });
            if (error) throw error;
        }
        if (client !== supabase || viewedProfileId !== activeViewedProfileId) return;
        await loadPublicProfile(viewedProfileId);
    } catch (error) {
        if (client === supabase && viewedProfileId === activeViewedProfileId) {
            console.error("Account follow error:", error);
            if (button) button.textContent = "Try Again";
        }
    } finally {
        if (button && client === supabase && viewedProfileId === activeViewedProfileId) button.disabled = false;
    }
}
window.toggleAccountFollow = toggleAccountFollow;

let globalSearchTimer = null;
let globalSearchRequest = 0;

function openGlobalSearch() {
    const screen = document.getElementById("global-search-screen");
    const input = document.getElementById("global-search-input");
    if (!screen || !input) return;
    screen.classList.add("active");
    screen.setAttribute("aria-hidden", "false");
    document.body.classList.add("global-search-open");
    setTimeout(() => input.focus(), 30);
}

function closeGlobalSearch() {
    const screen = document.getElementById("global-search-screen");
    if (!screen) return;
    screen.classList.remove("active");
    screen.setAttribute("aria-hidden", "true");
    document.body.classList.remove("global-search-open");
}

function clearGlobalSearch() {
    const input = document.getElementById("global-search-input");
    if (input) {
        input.value = "";
        input.focus();
    }
    const results = document.getElementById("global-search-results");
    if (results) results.innerHTML = '<p class="global-search-hint">Search for people, videos or songs.</p>';
}

function appendGlobalSearchResult(container, { type, title, subtitle, image, action }) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "global-search-result";
    if (image) {
        const img = document.createElement("img");
        img.alt = "";
        img.src = image;
        row.appendChild(img);
    } else {
        const icon = document.createElement("span");
        icon.className = "global-search-result-icon";
        icon.textContent = type === "Account" ? "👤" : type === "Song" ? "♫" : "▶";
        row.appendChild(icon);
    }
    const details = document.createElement("span");
    details.className = "global-search-result-details";
    const name = document.createElement("strong");
    name.textContent = title || "Untitled";
    const meta = document.createElement("small");
    meta.textContent = type + " · " + (subtitle || "");
    details.append(name, meta);
    row.appendChild(details);
    row.addEventListener("click", action);
    container.appendChild(row);
}

async function searchAccounts() {
    const input = document.getElementById("global-search-input");
    const results = document.getElementById("global-search-results");
    if (!input || !results) return;
    const query = input.value.trim().replace(/[%,_]/g, "");
    const requestId = ++globalSearchRequest;
    if (query.length < 2) {
        results.innerHTML = query
            ? '<p class="global-search-hint">Enter at least 2 characters.</p>'
            : '<p class="global-search-hint">Search for people, videos or songs.</p>';
        return;
    }

    results.innerHTML = '<p class="global-search-hint">Searching Eden Music...</p>';
    const pattern = "%" + query + "%";
    const [profiles, vaultVideos, linkedVideos, songs] = await Promise.all([
        supabase.from("profiles").select("user_id, username, display_name, avatar_url, role")
            .or("username.ilike." + pattern + ",display_name.ilike." + pattern).limit(10),
        supabase.from("fun_vault_videos").select("id, title, description, video_url, thumbnail_url, created_at")
            .eq("is_published", true).or("title.ilike." + pattern + ",description.ilike." + pattern).limit(10),
        supabase.from("linked_account_content").select("id, title, description, video_url, thumbnail_url, created_at, destination")
            .eq("status", "approved").in("destination", ["home", "both"])
            .or("title.ilike." + pattern + ",description.ilike." + pattern).limit(10),
        supabase.from("song").select("id, title, artist, cover_url")
            .or("title.ilike." + pattern + ",artist.ilike." + pattern).limit(10)
    ]);
    if (requestId !== globalSearchRequest) return;

    const failed = [profiles, vaultVideos, linkedVideos, songs].find(result => result.error);
    if (failed) {
        console.error("Global search error:", failed.error);
        results.innerHTML = '<p class="global-search-hint">Search is temporarily unavailable. Please try again.</p>';
        return;
    }

    const matches = [];
    (profiles.data || []).forEach(item => matches.push({
        type: "Account",
        title: item.display_name || "Eden Music Member",
        subtitle: (item.username ? "@" + item.username : "No username") + " · " +
            (item.role === "developer" ? "Artist" : item.role === "fan" ? "Fan" : "Member"),
        image: item.avatar_url,
        action: async () => {
            closeGlobalSearch();
            try {
                await openProfileScreen(item.user_id);
            } catch (error) {
                console.error("Open searched account error:", error);
                const profileName = document.getElementById("public-profile-name");
                if (profileName) profileName.textContent = "Could not load this profile";
            }
        }
    }));

    const videos = [
        ...(vaultVideos.data || []).map(item => ({ ...item, sourceLabel: "Fan Vault" })),
        ...(linkedVideos.data || []).map(item => ({ ...item, sourceLabel: "Video" }))
    ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    videos.forEach(item => matches.push({
        type: item.sourceLabel,
        title: item.title || "Untitled video",
        subtitle: item.description || "Watch video",
        image: item.thumbnail_url,
        action: () => {
            const card = document.createElement("article");
            card.className = "reel-card";
            card.id = "fun-vault-video-" + item.id;
            const video = document.createElement("video");
            video.className = "public-reel-video";
            video.playsInline = true;
            video.preload = "auto";
            video.src = item.video_url;
            if (item.thumbnail_url) video.poster = item.thumbnail_url;
            const overlay = document.createElement("div");
            overlay.className = "reel-overlay";
            const label = document.createElement("span");
            label.textContent = item.sourceLabel.toUpperCase();
            const heading = document.createElement("h3");
            heading.textContent = item.title || "Untitled video";
            const description = document.createElement("p");
            description.textContent = item.description || "";
            overlay.append(label, heading, description);
            card.append(video, overlay);
            document.body.appendChild(card);
            closeGlobalSearch();
            openTikTokReel(video);
            const viewer = document.getElementById("tiktok-reel-viewer");
            if (viewer) viewer.dataset.searchTemporaryCard = card.id;
        }
    }));

    (songs.data || []).forEach(item => matches.push({
        type: "Song",
        title: item.title || "Untitled song",
        subtitle: item.artist || "Eden",
        image: item.cover_url,
        action: () => {
            closeGlobalSearch();
            playSong(item.id);
        }
    }));

    results.innerHTML = "";
    if (!matches.length) {
        results.innerHTML = '<p class="global-search-hint">No matching accounts, videos or songs found.</p>';
        return;
    }
    matches.slice(0, 30).forEach(match => appendGlobalSearchResult(results, match));
}

function setupAccountSearch() {
    const trigger = document.getElementById("account-search-input");
    const input = document.getElementById("global-search-input");
    if (!trigger || !input || input.dataset.bound === "true") return;
    input.dataset.bound = "true";
    input.addEventListener("input", () => {
        clearTimeout(globalSearchTimer);
        globalSearchTimer = setTimeout(searchAccounts, 250);
    });
    input.addEventListener("keydown", event => {
        if (event.key === "Escape") closeGlobalSearch();
    });
}
setupAccountSearch();
window.openGlobalSearch = openGlobalSearch;
window.closeGlobalSearch = closeGlobalSearch;
window.clearGlobalSearch = clearGlobalSearch;


window.loadDeveloperProfile = loadDeveloperProfile;
window.saveDeveloperProfile = saveDeveloperProfile;
window.addSocialLinkField = addSocialLinkField;

window.loadDeveloperProfile = loadDeveloperProfile;
window.saveDeveloperProfile = saveDeveloperProfile;
window.addSocialLinkField = addSocialLinkField;


async function openProfileScreen(targetUserId = null) {
    const profileScreen = document.getElementById("profile-screen");
    if (!profileScreen) return;

    profileScreen.style.display = "";
    profileScreen.classList.add("active");
    await loadPublicProfile(targetUserId);
}

window.openProfileScreen = openProfileScreen;
window.loadPublicProfile = loadPublicProfile;

function closeProfileScreen() {
    const profileScreen = document.getElementById("profile-screen");

    if (!profileScreen) return;

    profileScreen.classList.remove("active");
    profileScreen.style.display = "";
}

window.closeProfileScreen = closeProfileScreen;

async function openDeveloperDashboard() {
    const dashboard = document.getElementById("artist-dashboard");
    if (!dashboard) return;

    const authorized = await restoreDeveloperDashboard();

    if (!authorized) {
        showMessage("An active Artist subscription or Developer access is required.");
        return;
    }

    const profileScreen = document.getElementById("profile-screen");
    if (profileScreen) {
        profileScreen.classList.remove("active");
        profileScreen.style.display = "none";
    }

    dashboard.style.display = "block";

    if (typeof loadFanVaultDashboardEvents === "function") {
        loadFanVaultDashboardEvents();
    }
}

window.openDeveloperDashboard = openDeveloperDashboard;

function closeDeveloperDashboard() {
    const dashboard = document.getElementById("artist-dashboard");
    if (dashboard) {
        dashboard.style.display = "none";
    }

    const profileScreen = document.getElementById("profile-screen");
    if (profileScreen) {
        profileScreen.style.display = "";
        profileScreen.classList.add("active");
        loadPublicProfile();
    }
}

window.closeDeveloperDashboard = closeDeveloperDashboard;

async function developerLogout() {
    const client = supabase;
    try {
        const { error } = await client.auth.signOut();
        if (error) throw error;
        if (client !== supabase) return;
        developerUserId = null;
        toggleProfileMoreOptions(false);
        await refreshActiveAccountUI();
    } catch (error) { console.error("Developer logout error:", error); showMessage("Could not sign out of this account."); }
}
window.developerLogout = developerLogout;

async function saveEditedLyrics() {
    const editor = document.getElementById("lyrics-editor");
    const lyricsInput = document.getElementById("lyrics-editor-input");
    const message = document.getElementById("lyrics-editor-message");
    const button = document.getElementById("save-lyrics-button");
    if (!editor || !lyricsInput) return;
    const client = supabase;
    const userId = developerUserId;
    const songId = editor.dataset.songId;
    if (!songId || !userId) { if (message) message.textContent = "No authorised artist session or song selected."; return; }
    if (button) { button.disabled = true; button.textContent = "Saving..."; }
    try {
        const { data: { user }, error: authError } = await client.auth.getUser();
        if (authError) throw authError;
        if (client !== supabase || user?.id !== userId) throw new Error("The active account changed. Please retry.");
        const { error } = await client.from("song").update({ lyrics: lyricsInput.value }).eq("id", songId);
        if (error) throw error;
        if (client !== supabase || userId !== developerUserId) return;
        if (message) message.textContent = "Lyrics saved successfully!";
        await loadDeveloperReleases(client, userId);
        await loadSongsFromSupabase();
    } catch (error) {
        console.error("Save edited lyrics error:", error);
        if (message && client === supabase) message.textContent = error.message || "Could not save the lyrics.";
    } finally {
        if (button) { button.disabled = false; button.textContent = "Save Lyrics"; }
    }
}

function cancelLyricsEdit() {
    const editor = document.getElementById("lyrics-editor");

    if (!editor) return;

    editor.style.display = "none";
    editor.dataset.songId = "";

    const lyricsInput = document.getElementById("lyrics-editor-input");
    const message = document.getElementById("lyrics-editor-message");

    if (lyricsInput) lyricsInput.value = "";
    if (message) message.textContent = "";
}

window.saveEditedLyrics = saveEditedLyrics;
window.cancelLyricsEdit = cancelLyricsEdit;

async function editSong(songId) {
    const client=supabase,userId=developerUserId;
    const editor=document.getElementById("song-editor"),titleElement=document.getElementById("song-editor-title");
    const titleInput=document.getElementById("edit-song-title"),artistInput=document.getElementById("edit-song-artist");
    const audioInput=document.getElementById("edit-song-audio"),coverInput=document.getElementById("edit-song-cover");
    const videoInput=document.getElementById("edit-song-video"),lyricsInput=document.getElementById("edit-song-lyrics");
    const message=document.getElementById("song-editor-message");
    if(!editor||!titleInput||!artistInput||!lyricsInput||!userId)return;
    try{
        const {data:{user},error:authError}=await client.auth.getUser();
        if(authError)throw authError;
        if(client!==supabase||user?.id!==userId)throw new Error("The active account changed.");
        const {data:song,error}=await client.from("song").select("id,title,artist,lyrics").eq("id",songId).single();
        if(error)throw error;
        if(client!==supabase||userId!==developerUserId)return;
        editor.dataset.songId=song.id;
        if(titleElement)titleElement.textContent="Edit Song — "+song.title;
        titleInput.value=song.title||"";artistInput.value=song.artist||"Eden";lyricsInput.value=song.lyrics||"";
        if(audioInput)audioInput.value="";if(coverInput)coverInput.value="";if(videoInput)videoInput.value="";
        if(message)message.textContent="";
        editor.style.display="block";editor.scrollIntoView({behavior:"smooth",block:"start"});
    }catch(error){console.error("Load song for editing error:",error);alert(error.message||"Could not load the song.");}
}

window.editSong = editSong;

async function saveEditedSong() {
    const editor = document.getElementById("song-editor");
    const titleInput = document.getElementById("edit-song-title");
    const artistInput = document.getElementById("edit-song-artist");
    const audioInput = document.getElementById("edit-song-audio");
    const coverInput = document.getElementById("edit-song-cover");
    const videoInput = document.getElementById("edit-song-video");
    const lyricsInput = document.getElementById("edit-song-lyrics");
    const message = document.getElementById("song-editor-message");
    const button = document.getElementById("save-song-edit-button");

    if (!editor || !titleInput || !artistInput || !lyricsInput) return;

    const songId = editor.dataset.songId;
    const title = titleInput.value.trim();
    const artist = artistInput.value.trim() || "Eden";
    const lyrics = lyricsInput.value;

    const audioFile = audioInput?.files[0];
    const coverFile = coverInput?.files[0];
    const videoFile = videoInput?.files[0];

    if (!songId) {
        if (message) message.textContent = "No song selected.";
        return;
    }

    if (!title) {
        if (message) message.textContent = "Song title is required.";
        return;
    }

    try {
        if (button) {
            button.disabled = true;
            button.textContent = "Saving...";
        }

        if (message) {
            message.textContent = "Saving song changes...";
        }

        const updateData = {
            title: title,
            artist: artist,
            lyrics: lyrics
        };

        if (audioFile) {
            const safeTitle = title
                .replace(/[^a-zA-Z0-9-_]/g, "_")
                .replace(/_+/g, "_");

            const timestamp = Date.now();

            const audioExtension =
                audioFile.name.substring(audioFile.name.lastIndexOf("."));

            const audioPath =
                `${timestamp}_${safeTitle}_audio${audioExtension}`;

            const { error: audioUploadError } = await supabase
                .storage
                .from("song")
                .upload(audioPath, audioFile, {
                    cacheControl: "3600",
                    upsert: false
                });

            if (audioUploadError) {
                throw audioUploadError;
            }

        let videoUrl = "";

        if (videoFile) {
            const videoExtension = videoFile.name.substring(videoFile.name.lastIndexOf("."));
            const videoPath = `${timestamp}_${safeTitle}_video${videoExtension}`;

            const { error: videoUploadError } = await supabase
                .storage
                .from("song")
                .upload(videoPath, videoFile, {
                    cacheControl: "3600",
                    upsert: false
                });

            if (videoUploadError) {
                throw videoUploadError;
            }

            const { data: videoPublicData } = supabase
                .storage
            .from("songs")
            .getPublicUrl(videoPath);

            videoUrl = videoPublicData.publicUrl;
        }

            const { data: audioPublicData } = supabase
                .storage
            .from("songs")
            .getPublicUrl(audioPath);

            updateData.audio_url = audioPublicData.publicUrl;

            const audio = new Audio();
            audio.src = audioPublicData.publicUrl;

            updateData.duration = await new Promise(resolve => {
                audio.addEventListener("loadedmetadata", () => {
                    resolve(Math.round(audio.duration));
                });

                audio.addEventListener("error", () => {
                    resolve(0);
                });
            });
        }

        if (coverFile) {
            const safeTitle = title
                .replace(/[^a-zA-Z0-9-_]/g, "_")
                .replace(/_+/g, "_");

            const timestamp = Date.now();

            const coverExtension =
                coverFile.name.substring(coverFile.name.lastIndexOf("."));

            const coverPath =
                `${timestamp}_${safeTitle}_cover${coverExtension}`;

            const { error: coverUploadError } = await supabase
                .storage
                .from("song")
                .upload(coverPath, coverFile, {
                    cacheControl: "3600",
                    upsert: false
                });

            if (coverUploadError) {
                throw coverUploadError;
            }

            const { data: coverPublicData } = supabase
                .storage
            .from("songs")
            .getPublicUrl(coverPath);

            updateData.cover_url = coverPublicData.publicUrl;
        }

        if (videoFile) {
            const safeTitle = title
                .replace(/[^a-zA-Z0-9-_]/g, "_")
                .replace(/_+/g, "_");

            const timestamp = Date.now();

            const videoExtension =
                videoFile.name.substring(videoFile.name.lastIndexOf("."));

            const videoPath =
                `${timestamp}_${safeTitle}_video${videoExtension}`;

            const { error: videoUploadError } = await supabase
                .storage
                .from("song")
                .upload(videoPath, videoFile, {
                    cacheControl: "3600",
                    upsert: false
                });

            if (videoUploadError) {
                throw videoUploadError;
            }

            const { data: videoPublicData } = supabase
                .storage
            .from("songs")
            .getPublicUrl(videoPath);

            updateData.video_url = videoPublicData.publicUrl;
        }

        const { error: updateError } = await supabase
            .from("song")
            .update(updateData)
            .eq("id", songId);

        if (updateError) {
            throw updateError;
        }

        if (message) {
            message.textContent = "Song changes saved successfully!";
        }

        if (audioInput) audioInput.value = "";
        if (coverInput) coverInput.value = "";
    if (videoInput) videoInput.value = "";

        await loadDeveloperReleases();
        await loadSongsFromSupabase();

    } catch (error) {
        console.error("Save edited song error:", error);

        if (message) {
            message.textContent = "Could not save the song changes.";
        }
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = "Save Song Changes";
        }
    }
}

function cancelSongEdit() {
    const editor = document.getElementById("song-editor");

    if (!editor) return;

    editor.style.display = "none";
    editor.dataset.songId = "";

    const titleInput = document.getElementById("edit-song-title");
    const artistInput = document.getElementById("edit-song-artist");
    const audioInput = document.getElementById("edit-song-audio");
    const coverInput = document.getElementById("edit-song-cover");
    const videoInput = document.getElementById("edit-song-video");
    const lyricsInput = document.getElementById("edit-song-lyrics");
    const message = document.getElementById("song-editor-message");

    if (titleInput) titleInput.value = "";
    if (artistInput) artistInput.value = "Eden";
    if (audioInput) audioInput.value = "";
    if (coverInput) coverInput.value = "";
    if (videoInput) videoInput.value = "";
    if (lyricsInput) lyricsInput.value = "";
    if (message) message.textContent = "";
}

window.saveEditedSong = saveEditedSong;
window.cancelSongEdit = cancelSongEdit;
function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function escapeHtmlAttribute(value) {
    return escapeHtml(value);
}


function getEdenGuestVideoCount() {
    return Number(sessionStorage.getItem("eden_guest_video_count") || "0");
}

function incrementEdenGuestVideoCount() {
    const count = getEdenGuestVideoCount() + 1;
    sessionStorage.setItem("eden_guest_video_count", String(count));
    return count;
}

function canEdenGuestWatchVideo() {
    const { data } = supabase.auth.getSession ? {} : {};
    return getEdenGuestVideoCount() < 5;
}

window.getEdenGuestVideoCount = getEdenGuestVideoCount;
window.incrementEdenGuestVideoCount = incrementEdenGuestVideoCount;
window.canEdenGuestWatchVideo = canEdenGuestWatchVideo;

async function loadPublicReels() {
    const container = document.getElementById("public-reels-container");
    const fanVaultContainer = document.getElementById("fan-vault-videos");
    if (!container) return;

    const { data: vaultVideos, error: vaultError } = await supabase
        .from("fun_vault_videos")
        .select("id, title, description, video_url, thumbnail_url, created_at")
        .eq("is_published", true);

    const { data: linkedVideos, error: linkedError } = await supabase
        .from("linked_account_content")
        .select("id, title, description, video_url, thumbnail_url, created_at, destination")
        .eq("status", "approved")
        .in("destination", ["home", "both"])

    if (vaultError || linkedError) {
        console.error("Public video load error:", vaultError || linkedError);
        container.innerHTML =
            '<p class="dashboard-empty">Could not load reels.</p>';
        return;
    }

    const videos = [
        ...(vaultVideos || []).map(video => ({ ...video, sourceLabel: "FUN VAULT" })),
        ...(linkedVideos || []).map(video => ({ ...video, sourceLabel: "LINKED ACCOUNT" }))
    ]
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 5);

    if (!videos.length) {
        container.innerHTML =
            '<p class="dashboard-empty">No reels available yet.</p>';
        return;
    }

    container.innerHTML = videos.map(video => `
        <article class="reel-card" id="fun-vault-video-${video.id}">
            <video
                class="public-reel-video"
                controls
                playsinline
                preload="metadata"
                ${video.thumbnail_url ? `poster="${escapeHtmlAttribute(video.thumbnail_url)}"` : ""}
                src="${escapeHtmlAttribute(video.video_url)}"
            >
                Your browser does not support video playback.
            </video>
            <div class="reel-overlay">
                <span>${escapeHtml(video.sourceLabel)}</span>
                <h3>${escapeHtml(video.title || "Untitled video")}</h3>
                ${video.description ? `<p>${escapeHtml(video.description)}</p>` : ""}
            </div>
        </article>
    `).join("");

    console.log("Public reels loaded:", videos);
}
window.loadPublicReels = loadPublicReels;
setupHomeTikTokReelViewer();


function hideFanAuthPanels() {
    ["fan-login-panel", "fan-register-panel", "fan-forgot-panel", "fan-password-recovery-panel", "fan-account-panel"]
        .forEach(id => {
            const panel = document.getElementById(id);
            if (panel) panel.style.display = "none";
        });
}

function showFanRegister() {
    hideFanAuthPanels();
    document.getElementById("fan-register-panel").style.display = "block";
}

function showFanLogin() {
    hideFanAuthPanels();
    document.getElementById("fan-login-panel").style.display = "block";
}

function showFanForgotPassword() {
    hideFanAuthPanels();
    document.getElementById("fan-forgot-panel").style.display = "block";
}

async function sendFanPasswordReset() {
    const email = document.getElementById("fan-forgot-email")?.value.trim();
    const message = document.getElementById("fan-forgot-message");
    const button = document.getElementById("fan-reset-button");

    if (!email) {
        if (message) message.textContent = "Please enter your email address.";
        return;
    }

    if (button) {
        button.disabled = true;
        button.textContent = "Sending...";
    }

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + window.location.pathname
    });

    if (message) {
        message.textContent = error
            ? error.message
            : "If an account exists for that email, a password-reset link has been sent.";
    }

    if (button) {
        button.disabled = false;
        button.textContent = "Send Reset Link";
    }
}

window.showFanRegister = showFanRegister;
window.showFanLogin = showFanLogin;
window.showFanForgotPassword = showFanForgotPassword;
window.sendFanPasswordReset = sendFanPasswordReset;

let fanPasswordRecoveryActive = false;

function showFanPasswordRecovery() {
    const screen = document.getElementById("fan-account-screen");
    if (!screen) return;

    closeProfileScreen();
    screen.classList.add("active");
    screen.style.display = "block";

    hideFanAuthPanels();
    const panel = document.getElementById("fan-password-recovery-panel");
    if (panel) panel.style.display = "block";

    const message = document.getElementById("fan-password-recovery-message");
    if (message) message.textContent = "Your reset link is valid. Enter and confirm your new password.";

    document.getElementById("fan-new-password")?.focus();
}

onEdenAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") {
        const isArtistRecovery = new URLSearchParams(window.location.search).get("account") === "artist";
        if (isArtistRecovery) {
            artistPasswordRecoveryActive = true;
            const dashboard = document.getElementById("artist-dashboard");
            if (dashboard) dashboard.style.display = "block";
            showArtistAuthPanel("artist-password-recovery-panel");
            const message = document.getElementById("artist-password-recovery-message");
            if (message) message.textContent = "Your reset link is valid. Enter and confirm your new password.";
        } else {
            fanPasswordRecoveryActive = true;
            showFanPasswordRecovery();
        }
    }
});

async function saveFanNewPassword() {
    const passwordInput = document.getElementById("fan-new-password");
    const confirmInput = document.getElementById("fan-confirm-new-password");
    const message = document.getElementById("fan-password-recovery-message");
    const button = document.getElementById("fan-save-password-button");
    const password = passwordInput?.value || "";
    const confirmation = confirmInput?.value || "";

    if (!fanPasswordRecoveryActive) {
        if (message) message.textContent = "This reset session is no longer active. Request a new password-reset link.";
        return;
    }

    if (password.length < 8) {
        if (message) message.textContent = "Your new password must be at least 8 characters.";
        passwordInput?.focus();
        return;
    }

    if (password !== confirmation) {
        if (message) message.textContent = "The passwords do not match.";
        confirmInput?.focus();
        return;
    }

    if (button) {
        button.disabled = true;
        button.textContent = "Saving...";
    }

    try {
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError || !session) {
            throw sessionError || new Error("Your reset link has expired. Request a new one.");
        }

        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;

        fanPasswordRecoveryActive = false;
        if (passwordInput) passwordInput.value = "";
        if (confirmInput) confirmInput.value = "";
        if (message) message.textContent = "Your password has been updated successfully. You are signed in.";
        if (button) {
            button.textContent = "Password Updated";
            button.disabled = true;
        }
    } catch (error) {
        console.error("Fan password update error:", error);
        if (message) message.textContent = error.message || "We couldn't update your password. Request a new reset link and try again.";
        if (button) {
            button.disabled = false;
            button.textContent = "Save New Password";
        }
    }
}

window.saveFanNewPassword = saveFanNewPassword;

async function registerFanAccount() {
    const nameInput = document.getElementById("fan-register-name");
    const emailInput = document.getElementById("fan-register-email");
    const passwordInput = document.getElementById("fan-register-password");
    const message = document.getElementById("fan-register-message");
    const button = document.getElementById("fan-register-button");

    const displayName = nameInput?.value.trim();
    const email = emailInput?.value.trim();
    const password = passwordInput?.value;

    if (!displayName) {
        if (message) message.textContent = "Please enter your display name.";
        return;
    }

    if (!email) {
        if (message) message.textContent = "Please enter your email.";
        return;
    }

    if (!password || password.length < 6) {
        if (message) message.textContent = "Password must be at least 6 characters.";
        return;
    }

    if (button) {
        button.disabled = true;
        button.textContent = "Creating account...";
    }

    const { data, error } = await supabase.auth.signUp({
        email,
        password
    });

    if (error) {
        console.error("Fan registration error:", error);
        if (message) message.textContent = error.message;
        if (button) {
            button.disabled = false;
            button.textContent = "Create Account";
        }
        return;
    }

    const user = data?.user;

    if (!user) {
        if (message) message.textContent = "Account could not be created.";
        if (button) {
            button.disabled = false;
            button.textContent = "Create Account";
        }
        return;
    }

    const { data: sessionData } = await supabase.auth.getSession();

    if (!sessionData?.session) {
        if (message) {
            message.textContent = "Account created. Please confirm your email, then sign in to finish setting up your fan profile.";
        }

        if (nameInput) nameInput.value = "";
        if (emailInput) emailInput.value = "";
        if (passwordInput) passwordInput.value = "";

        if (button) {
            button.disabled = false;
            button.textContent = "Create Account";
        }

        return;
    }

    const { error: profileError } = await supabase
        .from("profiles")
        .insert({
            user_id: user.id,
            display_name: displayName,
            bio: "",
            avatar_url: "",
            role: "fan"
        });

    if (profileError) {
        console.error("Fan profile creation error:", profileError);
        if (message) message.textContent = "Account created, but the fan profile could not be saved.";
        if (button) {
            button.disabled = false;
            button.textContent = "Create Account";
        }
        return;
    }

    if (message) message.textContent = "Account created successfully! You can now enter the Fan Vault.";

    if (nameInput) nameInput.value = "";
    if (emailInput) emailInput.value = "";
    if (passwordInput) passwordInput.value = "";

    if (button) {
        button.disabled = false;
        button.textContent = "Create Account";
    }

    await loadFanAccount();
}

async function loginFanAccount() {
    const pendingClient = getPendingEdenAccountLoginClient();
    const client = pendingClient || supabase;
    const emailInput = document.getElementById("fan-login-email");
    const passwordInput = document.getElementById("fan-login-password");
    const message = document.getElementById("fan-login-message");
    const button = document.getElementById("fan-login-button");
    const email = emailInput?.value.trim();
    const password = passwordInput?.value;

    if (!email || !password) {
        if (message) message.textContent = "Enter your email and password.";
        return;
    }
    if (button) { button.disabled = true; button.textContent = "Signing in..."; }

    try {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        const user = data?.user;
        if (!user) throw new Error("Login failed.");

        let { data: profile, error: profileError } = await client
            .from("profiles")
            .select("user_id, display_name, avatar_url, role")
            .eq("user_id", user.id)
            .maybeSingle();
        if (profileError) throw profileError;

        if (!profile) {
            const displayName = user.email?.split("@")[0] || "Fan";
            const { data: newProfile, error: createProfileError } = await client
                .from("profiles")
                .insert({
                    user_id: user.id,
                    display_name: displayName,
                    bio: "",
                    avatar_url: "",
                    role: "fan"
                })
                .select("user_id, display_name, avatar_url, role")
                .single();
            if (createProfileError) throw createProfileError;
            profile = newProfile;
        }

        if (!["fan", "artist", "developer"].includes(profile.role)) {
            if (pendingClient) await cancelEdenAccountLogin(client);
            if (message) message.textContent = "This account is not registered as a fan account.";
            return;
        }

        if (pendingClient) {
            const activation = await completeEdenAccountLogin(client, user.id);
            if (activation?.error) throw activation.error;
        }
        if (client !== supabase) return;

        if (passwordInput) passwordInput.value = "";
        await refreshActiveAccountUI();
        if (message) message.textContent = "";
    } catch (error) {
        console.error("Fan sign-in error:", error);
        if (message) message.textContent = error.message || "Sign in failed. Check your details and try again.";
    } finally {
        if (button) { button.disabled = false; button.textContent = "Sign In"; }
    }
}

async function loadFanAccount(sessionOverride = undefined) {
    const client = supabase;
    const welcomeCard = document.getElementById("welcome-card");

    if (welcomeCard) welcomeCard.style.display = "block";

    const sessionResult = sessionOverride === undefined ? await client.auth.getSession() : { data: { session: sessionOverride } };
    const session = sessionResult.data?.session || null;
    if (client !== supabase) return;
    if (!session?.user) {
        showFanLogin();
        return;
    }

    const { data: profile, error } = await client
        .from("profiles")
        .select("user_id, display_name, avatar_url, role")
        .eq("user_id", session.user.id)
        .single();

    if (error) {
        console.error("Fan profile load error:", error);
        return;
    }

    if (!profile || !["fan", "artist", "developer"].includes(profile.role)) {
        showFanLogin();
        return;
    }

    if (welcomeCard) welcomeCard.style.display = "none";

    // Keep fan logins in the same multi-account centre as artist logins.
    await window.saveEdenAccount?.(session.user, profile, client);
    if (client !== supabase) return;
    await renderEdenAccountCentre(session.user.id, profile.role);

    const registerPanel = document.getElementById("fan-register-panel");
    const loginPanel = document.getElementById("fan-login-panel");
    const accountPanel = document.getElementById("fan-account-panel");
    const nameElement = document.getElementById("fan-account-name");
    const emailElement = document.getElementById("fan-account-email");
    const avatarElement = document.getElementById("fan-account-avatar");
    const avatarPlaceholder = document.getElementById("fan-account-avatar-placeholder");

    if (registerPanel) registerPanel.style.display = "none";
    if (loginPanel) loginPanel.style.display = "none";
    if (accountPanel) accountPanel.style.display = "block";

    if (nameElement) {
        nameElement.textContent =
            `Welcome, ${profile.display_name || "Fan"}`;
    }

    if (emailElement) {
        emailElement.textContent =
            session.user.email || "";
    }

    if (avatarElement && profile.avatar_url) {
        avatarElement.src = profile.avatar_url;
        avatarElement.style.display = "block";
        if (avatarPlaceholder) avatarPlaceholder.style.display = "none";
    } else if (avatarElement) {
        avatarElement.style.display = "none";
        if (avatarPlaceholder) avatarPlaceholder.style.display = "flex";
    }

    setupFanAvatarUpload();
    await loadArtistSubscriptionPanel(profile, client);
}

async function uploadFanAvatar(file) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user || !file) return;

    const message = document.getElementById("fan-account-message");
    if (message) message.textContent = "Uploading profile picture...";

    const extension = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const filePath = session.user.id + "/avatar." + extension;

    const { error: uploadError } = await supabase.storage
        .from("profiles-avatars")
        .upload(filePath, file, { upsert: true });

    if (uploadError) {
        console.error("Fan avatar upload error:", uploadError);
        if (message) message.textContent = "Could not upload profile picture.";
        return;
    }

    const { data: publicUrlData } = supabase.storage
        .from("profiles-avatars")
        .getPublicUrl(filePath);

    const avatarUrl = publicUrlData.publicUrl;

    const { error: profileError } = await supabase
        .from("profiles")
        .update({ avatar_url: avatarUrl })
        .eq("user_id", session.user.id);

    if (profileError) {
        console.error("Fan avatar profile update error:", profileError);
        if (message) message.textContent = "Picture uploaded, but profile update failed.";
        return;
    }

    const avatar = document.getElementById("fan-account-avatar");
    const placeholder = document.getElementById("fan-account-avatar-placeholder");

    if (avatar) {
        avatar.src = avatarUrl;
        avatar.style.display = "block";
    }

    if (placeholder) placeholder.style.display = "none";
    if (message) message.textContent = "Profile picture updated.";
}

function setupFanAvatarUpload() {
    const input = document.getElementById("fan-avatar-file");
    if (!input || input.dataset.bound === "true") return;

    input.dataset.bound = "true";
    input.addEventListener("change", () => {
        const file = input.files?.[0];
        if (file) uploadFanAvatar(file);
    });
}

async function fanLogout() {
    const { error } = await supabase.auth.signOut();
    if (error) {
        console.error("Fan logout error:", error);
        return;
    }
    closeProfileMoreOptions?.(false);
    const fanScreen = document.getElementById("fan-account-screen");
    if (fanScreen) {
        fanScreen.classList.remove("active");
        fanScreen.style.display = "none";
    }
    await loadPublicProfile();
}


function closeFanAccountScreen() {
    const screen = document.getElementById("fan-account-screen");

    if (screen) {
        screen.classList.remove("active");
        screen.style.display = "none";
    }
}

async function openFanVault() {
    const { data: { session } } = await supabase.auth.getSession();

    if (!session?.user) {
        openFanAccountScreen();
        return;
    }

    const { data: profile, error } = await supabase
        .from("profiles")
        .select("user_id, role")
        .eq("user_id", session.user.id)
        .maybeSingle();

    if (error || !profile || !["fan", "developer"].includes(profile.role)) {
        openFanAccountScreen();
        return;
    }

    const screen = document.getElementById("fan-vault-screen");

    if (!screen) {
        console.error("Fan Vault screen not found.");
        return;
    }

    const profileScreen = document.getElementById("profile-screen");
    if (profileScreen) {
        profileScreen.classList.remove("active");
        profileScreen.style.display = "none";
    }

    const fanAccountScreen = document.getElementById("fan-account-screen");
    if (fanAccountScreen) {
        fanAccountScreen.classList.remove("active");
        fanAccountScreen.style.display = "none";
    }

    screen.classList.add("active");
    screen.style.display = "block";

    await loadFanVaultVideos();
    await loadFanVaultUpcomingEvents();
}

window.showFanRegister = showFanRegister;
window.showFanLogin = showFanLogin;
window.registerFanAccount = registerFanAccount;
window.loginFanAccount = loginFanAccount;
window.loadFanAccount = loadFanAccount;
window.fanLogout = fanLogout;
window.openFanVault = openFanVault;


async function openFanAccountScreen() {
    const { data: { session } } = await supabase.auth.getSession();

    if (session?.user) {
        const { data: profile } = await supabase
            .from("profiles")
            .select("user_id, role")
            .eq("user_id", session.user.id)
            .maybeSingle();

        if (profile?.role === "fan" || profile?.role === "artist" || profile?.role === "developer") {
            await openFanVault();
            return;
        }
    }

    const screen = document.getElementById("fan-account-screen");

    if (!screen) {
        console.error("Fan account screen not found.");
        return;
    }

    closeProfileScreen();

    screen.classList.add("active");
    screen.style.display = "block";

    showFanLogin();
    await loadFanAccount();
}

window.openFanAccountScreen = openFanAccountScreen;



function closeFanVault() {
    const screen = document.getElementById("fan-vault-screen");

    if (screen) {
        screen.classList.remove("active");
        screen.style.display = "none";
    }

    const home = document.getElementById("home-screen");

    if (home) {
        home.classList.add("active");
        home.style.display = "block";
    }

    window.scrollTo(0, 0);
}

window.closeFanVault = closeFanVault;


/* ================= FAN VAULT ENGAGEMENT ================= */

async function getFanVaultEngagement(videoId) {
    if (!videoId) {
        return { likes: 0, comments: 0, saves: 0, liked: false, saved: false };
    }

    const { data: { user } } = await supabase.auth.getUser();

    const [
        { count: likeCount, error: likeError },
        { count: commentCount, error: commentError },
        { count: saveCount, error: saveError }
    ] = await Promise.all([
        supabase
            .from("fun_vault_likes")
            .select("*", { count: "exact", head: true })
            .eq("video_id", videoId),

        supabase
            .from("fun_vault_comments")
            .select("*", { count: "exact", head: true })
            .eq("video_id", videoId),

        supabase
            .from("fun_vault_saves")
            .select("*", { count: "exact", head: true })
            .eq("video_id", videoId)
    ]);

    if (likeError) console.error("Like count error:", likeError);
    if (commentError) console.error("Comment count error:", commentError);
    if (saveError) console.error("Save count error:", saveError);

    let liked = false;
    let saved = false;

    if (user) {
        const [
            { data: userLike, error: userLikeError },
            { data: userSave, error: userSaveError }
        ] = await Promise.all([
            supabase
                .from("fun_vault_likes")
                .select("id")
                .eq("video_id", videoId)
                .eq("user_id", user.id)
                .maybeSingle(),

            supabase
                .from("fun_vault_saves")
                .select("id")
                .eq("video_id", videoId)
                .eq("user_id", user.id)
                .maybeSingle()
        ]);

        if (userLikeError) console.error("User like state error:", userLikeError);
        if (userSaveError) console.error("User save state error:", userSaveError);

        liked = !!userLike;
        saved = !!userSave;
    }

    return {
        likes: likeCount || 0,
        comments: commentCount || 0,
        saves: saveCount || 0,
        liked,
        saved
    };
}


async function toggleFunVaultLike(videoId) {
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        openFanAccountScreen();
        return;
    }

    const { data: existingLike } = await supabase
        .from("fun_vault_likes")
        .select("id")
        .eq("video_id", videoId)
        .eq("user_id", user.id)
        .maybeSingle();

    if (existingLike) {
        const { error } = await supabase
            .from("fun_vault_likes")
            .delete()
            .eq("id", existingLike.id);

        if (error) {
            console.error("Unlike error:", error);
            return;
        }
    } else {
        const { error } = await supabase
            .from("fun_vault_likes")
            .insert({
                video_id: videoId,
                user_id: user.id
            });

        if (error) {
            console.error("Like error:", error); alert("LIKE ERROR: " + JSON.stringify(error));
            return;
        }
    }

    await loadFanVaultVideos();
    await loadFanVaultUpcomingEvents();
}


async function toggleFunVaultSave(videoId) {
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        openFanAccountScreen();
        return;
    }

    const { data: existingSave } = await supabase
        .from("fun_vault_saves")
        .select("id")
        .eq("video_id", videoId)
        .eq("user_id", user.id)
        .maybeSingle();

    if (existingSave) {
        const { error } = await supabase
            .from("fun_vault_saves")
            .delete()
            .eq("id", existingSave.id);

        if (error) {
            console.error("Unsave error:", error);
            return;
        }
    } else {
        const { error } = await supabase
            .from("fun_vault_saves")
            .insert({
                video_id: videoId,
                user_id: user.id
            });

        if (error) {
            console.error("Save error:", error);
            return;
        }
    }

    await loadFanVaultVideos();
    await loadFanVaultLiveEvent();
    await loadFanVaultUpcomingEvents();
}


async function showFunVaultComments(videoId) {
    const { data: comments, error } = await supabase
        .from("fun_vault_comments")
        .select("id, user_id, comment, created_at")
        .eq("video_id", videoId)

    if (error) {
        console.error("Load comments error:", error);
        alert("Could not load comments: " + (error?.message || "Unknown error"));
        return;
    }

    let panel = document.getElementById("fan-vault-comments-panel");

    if (!panel) {
        panel = document.createElement("div");
        panel.id = "fan-vault-comments-panel";
        panel.innerHTML = `
            <div class="fan-vault-comments-overlay" onclick="closeFanVaultComments()"></div>
            <div class="fan-vault-comments-sheet">
                <div class="fan-vault-comments-header">
                    <strong>Comments</strong>
                    <button type="button" onclick="closeFanVaultComments()">✕</button>
                </div>
                <div id="fan-vault-comments-list"></div><div class="fan-vault-comment-compose"><input id="fan-vault-comment-input" type="text" placeholder="Write a comment..." maxlength="500"><button type="button" onclick="submitFanVaultComment()">Post</button></div>
            </div>
        `;
        document.body.appendChild(panel);
    }

    const list = document.getElementById("fan-vault-comments-list");

    list.innerHTML = comments?.length
        ? comments.map(item => `
            <div class="fan-vault-comment-item">
                <p>${item.comment}</p>
            </div>
        `).join("")
        : `<div class="fan-vault-no-comments">No comments yet.</div>`;

    panel.dataset.videoId = videoId;
panel.classList.add("active");
}

function closeFanVaultComments() {
    const panel = document.getElementById("fan-vault-comments-panel");
    if (panel) panel.classList.remove("active");
}

window.closeFanVaultComments = closeFanVaultComments;


async function submitFanVaultComment() {
    const panel = document.getElementById("fan-vault-comments-panel");
    const videoId = panel?.dataset.videoId;
    if (!videoId) return;
    await addFunVaultComment(videoId);
const input = document.getElementById("fan-vault-comment-input");
if (input) input.value = "";
}

async function addFunVaultComment(videoId) {
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        openFanAccountScreen();
        return;
    }

    const panel = document.getElementById("fan-vault-comments-panel");
    const input = document.getElementById("fan-vault-comment-input");
    const comment = input?.value || "";
    if (!panel?.dataset.videoId || !comment.trim()) return;

    const { error } = await supabase
        .from("fun_vault_comments")
        .insert({
            video_id: videoId,
            user_id: user.id,
            comment: comment.trim()
        });

    if (error) {
        console.error("Add comment error:", error);
        alert("Could not post your comment.");
        return;
    }

    await loadFanVaultVideos();
    await loadFanVaultLiveEvent();
    await loadFanVaultUpcomingEvents();
}


window.toggleFunVaultLike = toggleFunVaultLike;
window.toggleFunVaultSave = toggleFunVaultSave;
window.showFunVaultComments = showFunVaultComments;
window.addFunVaultComment = addFunVaultComment;
window.submitFanVaultComment = submitFanVaultComment;


/* ================= FAN VAULT REELS WITH ENGAGEMENT ================= */

async function loadFanVaultVideos() {
    const container = document.getElementById("fan-vault-videos");

    if (!container) return;

    const { data: videos, error } = await supabase
        .from("fun_vault_videos")
        .select("id, title, description, video_url, thumbnail_url, created_at")
        .eq("is_published", true)

    if (error) {
        console.error("Fan Vault videos error:", error);
        container.innerHTML =
            '<p class="dashboard-empty">Could not load Fan Vault videos.</p>';
        return;
    }

    if (!videos?.length) {
        container.innerHTML =
            '<p class="dashboard-empty">No exclusive videos yet.</p>';
        return;
    }

    const cards = await Promise.all(
        videos.map(async video => {
            const engagement = await getFanVaultEngagement(video.id);

            return `
                <article class="reel-card">

                    <video
                        class="public-reel-video"
                        controls
                        playsinline
                        preload="metadata"
                        ${video.thumbnail_url ? `poster="${escapeHtmlAttribute(video.thumbnail_url)}"` : ""}
                        src="${escapeHtmlAttribute(video.video_url)}"
                    ></video>

                    <div class="reel-info">
                        <h3>${escapeHtml(video.title)}</h3>

                        <p>
                            ${escapeHtml(video.description || "")}
                        </p>

                        <div class="reel-engagement">

                            <button
                                type="button"
                                onclick="toggleFunVaultLike('${video.id}')"
                            >
                                ${engagement.liked ? "❤️" : "🤍"}
                                ${engagement.likes}
                            </button>

                            <button
                                type="button"
                                onclick="showFunVaultComments('${video.id}')"
                            >
                                💬 ${engagement.comments}
                            </button>

                            <button
                                type="button"
                                onclick="toggleFunVaultSave('${video.id}')"
                            >
                                ${engagement.saved ? "🔖" : "📑"}
                                ${engagement.saves}
                            </button>

                            <button
                                type="button"
                                onclick="shareFunVaultVideo('${video.id}')"
                            >
                                ↗️ Share
                            </button>
                        </div>
                    </div>

                </article>
            `;
        })
    );

    container.innerHTML = cards.join("");
    setupFanVaultReelAutoplay();
    setupFanVaultReelTap();
    setupFanVaultDoubleTapLike();
}

window.loadFanVaultVideos = loadFanVaultVideos;
loadFanVaultMerchandise();



/* ================= FAN VAULT REEL AUTO PLAY ================= */

function setupFanVaultReelAutoplay() {
    const container = document.querySelector("#fan-vault-screen .reels-container");

    if (!container) return;

    const videos = container.querySelectorAll(".reel-video");

    if (!videos.length) return;

    const observer = new IntersectionObserver(
        entries => {
            entries.forEach(entry => {
                const video = entry.target;

                if (entry.isIntersecting && entry.intersectionRatio >= 0.7) {
                    videos.forEach(otherVideo => {
                        if (otherVideo !== video) {
                            otherVideo.pause();
                        }
                    });

                    video.play().catch(() => {});
                } else {
                    video.pause();
                }
            });
        },
        {
            root: container,
            threshold: [0.7]
        }
    );

    videos.forEach(video => {
        observer.observe(video);
    });
}

window.setupFanVaultReelAutoplay = setupFanVaultReelAutoplay;


/* ================= FAN VAULT REEL TAP TO PLAY ================= */

function setupFanVaultReelTap() {
    const container = document.querySelector("#fan-vault-screen .reels-container");

    if (!container) return;

    const videos = container.querySelectorAll(".reel-video");

    videos.forEach(video => {
        video.addEventListener("click", event => {
            if (event.target !== video) return;

            if (video.paused) {
                video.play().catch(() => {});
            } else {
                video.pause();
            }
        });
    });
}

window.setupFanVaultReelTap = setupFanVaultReelTap;


/* ================= FAN VAULT DOUBLE TAP LIKE ================= */

function setupFanVaultDoubleTapLike() {
    const container = document.querySelector("#fan-vault-screen .reels-container");

    if (!container) return;

    const videos = container.querySelectorAll(".reel-video");

    videos.forEach(video => {
        let lastTap = 0;

        video.addEventListener("touchend", () => {
            const now = Date.now();

            if (now - lastTap < 300) {
                const card = video.closest(".reel-card");
                const likeButton = card?.querySelector(
                    '.reel-engagement button[onclick^="toggleFunVaultLike"]'
                );

                if (likeButton) {
                    likeButton.click();
                }
            }

            lastTap = now;
        });
    });
}

window.setupFanVaultDoubleTapLike = setupFanVaultDoubleTapLike;


/* ================= FAN VAULT SHARE ================= */

async function shareFunVaultVideo(videoId) {
    if (!videoId) return;

    const shareUrl = `${window.location.origin}${window.location.pathname}?fun_vault=${encodeURIComponent(videoId)}`;

    const shareData = {
        title: "Eden Music — Fan Vault",
        text: "Check out this exclusive Fan Vault video on Eden Music.",
        url: shareUrl
    };

    try {
        if (navigator.share) {
            await navigator.share(shareData);
            return;
        }

        await navigator.clipboard.writeText(shareUrl);
        alert("Fan Vault video link copied!");
    } catch (error) {
        if (error?.name !== "AbortError") {
            console.error("Share error:", error);
        }
    }
}

window.shareFunVaultVideo = shareFunVaultVideo;


/* ================= FAN VAULT MERCHANDISE ================= */

async function loadFanVaultMerchandise() {
    const container = document.getElementById("fan-vault-merch-grid");

    if (!container) return;

    const { data: merch, error } = await supabase
        .from("merchandise")
        .select("id, name, description, price, currency, image_url, stock, is_preorder")
        .eq("is_available", true)

    if (error) {
        console.error("Load merchandise error:", error);
        container.innerHTML = `
            <p class="dashboard-empty">
                Merchandise is currently unavailable.
            </p>
        `;
        return;
    }

    if (!merch?.length) {
        container.innerHTML = `
            <p class="dashboard-empty">
                No merchandise available yet.
            </p>
        `;
        return;
    }

    container.innerHTML = merch.map(item => `
        <article class="fan-vault-merch-card">

            <div class="fan-vault-merch-image">
                ${
                    item.image_url
                    ? `<img src="${item.image_url}" alt="${item.name}">`
                    : `<span>🛍️</span>`
                }
            </div>

            <div class="fan-vault-merch-info">
                <h4>${item.name}</h4>

                <p>${item.description || ""}</p>

                <strong>
                    ${item.currency} ${Number(item.price).toLocaleString()}
                </strong>

                ${
                    item.is_preorder
                    ? `<span class="fan-vault-preorder-badge">PRE-ORDER</span>`
                    : ""
                }

                <button
                    type="button"
                    class="primary-btn"
                    onclick="startMerchPreorder('${item.id}')"
                >
                    ${item.is_preorder ? "Pre-order" : "Buy Now"}
                </button>
            </div>

        </article>
    `).join("");
}


async function startMerchPreorder(merchId) {
    if (!merchId) return;

    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        openFanAccountScreen();
        return;
    }

    const { data: item, error } = await supabase
        .from("merchandise")
        .select("id, name, price, currency, stock")
        .eq("id", merchId)
        .single();

    if (error || !item) {
        console.error("Load merch item error:", error);
        showMessage("Could not load this merchandise item.");
        return;
    }

    let panel = document.getElementById("merch-checkout-panel");

    if (!panel) {
        panel = document.createElement("div");
        panel.id = "merch-checkout-panel";
        document.body.appendChild(panel);
    }

    panel.innerHTML = `
        <div class="merch-checkout-overlay" onclick="closeMerchCheckout()"></div>
        <div class="merch-checkout-sheet">
            <div class="merch-checkout-header">
                <div>
                    <span class="eyebrow">EDEN MUSIC</span>
                    <h3>Pre-order</h3>
                </div>
                <button type="button" onclick="closeMerchCheckout()">✕</button>
            </div>

            <div class="merch-checkout-product">
                <h4>${item.name}</h4>
                <p>${item.currency} ${Number(item.price).toLocaleString()} each</p>
            </div>

            <form id="merch-checkout-form">
                <label>Quantity
                    <input id="merch-quantity" type="number" min="1" value="1" required>
                </label>

                <label>Full name
                    <input id="merch-customer-name" type="text" required>
                </label>

                <label>Phone number
                    <input id="merch-phone" type="tel" required>
                </label>

                <label>Delivery address
                    <textarea id="merch-address" rows="3" required></textarea>
                </label>

                <div class="merch-payment-methods">
                    <strong>Payment method</strong>
                    <label class="merch-payment-option">
                        <input type="radio" name="merch-payment-method" value="mpesa" required>
                        <span>📱 M-Pesa</span>
                    </label>
                    <label class="merch-payment-option">
                        <input type="radio" name="merch-payment-method" value="airtel_money">
                        <span>📱 Airtel Money</span>
                    </label>
                    <label class="merch-payment-option">
                        <input type="radio" name="merch-payment-method" value="card">
                        <span>💳 Card</span>
                    </label>
                </div>

                <div class="merch-checkout-total">
                    <span>Total</span>
                    <strong id="merch-checkout-total">${item.currency} ${Number(item.price).toLocaleString()}</strong>
                </div>

                <button type="submit" class="primary-btn">
                    Continue to Payment
                </button>
            </form>
        </div>
    `;

    panel.classList.add("active");

    document.getElementById("merch-checkout-form").addEventListener("submit", async event => {
        event.preventDefault();

        const quantity = Number(document.getElementById("merch-quantity").value);
        const customerName = document.getElementById("merch-customer-name").value.trim();
        const phone = document.getElementById("merch-phone").value.trim();
        const deliveryAddress = document.getElementById("merch-address").value.trim();
        const paymentMethod = document.querySelector('input[name="merch-payment-method"]:checked')?.value;

        if (!quantity || !customerName || !phone || !deliveryAddress || !paymentMethod) {
            showMessage("Please complete all fields.");
            return;
        }

        const totalAmount = Number(item.price) * quantity;

        const { data: order, error: orderError } = await supabase
            .from("merch_orders")
            .insert({
                user_id: user.id,
                merchandise_id: item.id,
                quantity,
                customer_name: customerName,
                phone,
                delivery_address: deliveryAddress,
                total_amount: totalAmount,
                currency: item.currency,
                payment_status: "pending",
                payment_method: paymentMethod,
                order_status: "pending"
            })
            .select("id")
            .single();

        if (orderError) {
            console.error("Create merch order error:", orderError);
            showMessage("Could not create your order.");
            return;
        }
        const paymentReference = `EDEN-${order.id}`;

        const { error: referenceError } = await supabase
            .from("merch_orders")
            .update({ payment_reference: paymentReference })
            .eq("id", order.id);

        if (referenceError) {
            console.error("Save payment reference error:", referenceError);
            showMessage("Could not prepare payment.");
            return;
        }

        const paymentResponse = await supabase.functions.invoke("create-payment", {
            body: {
                email: user.email,
                amount: Math.round(totalAmount * 100),
                reference: paymentReference,
                callback_url: `${window.location.origin}/`
            }
        });

        if (paymentResponse.error || !paymentResponse.data?.status || !paymentResponse.data?.data?.authorization_url) {
            console.error("Paystack initialization error:", paymentResponse.error || paymentResponse.data);
            showMessage("Could not start payment. Your order remains pending.");
            return;
        }

        console.log("Paystack payment initialized:", paymentResponse.data.data.reference);
        window.location.href = paymentResponse.data.data.authorization_url;
    });
}

async function verifyMerchPayment(reference) {
    try {
        const { data, error } = await supabase.functions.invoke("verify-payment", {
            body: { reference }
        });

        if (error) {
            console.error("Payment verification request failed:", error);
            showMessage("Payment verification failed. Please check your order status.");
            return false;
        }

        if (!data?.success || data?.data?.status !== "success") {
            console.error("Payment verification failed:", data);
            showMessage("Payment could not be verified.");
            return false;
        }

        console.log("Payment verified successfully:", reference);
        return true;
    } catch (error) {
        console.error("Payment verification error:", error);
        showMessage("Payment verification failed. Please try again.");
        return false;
    }
}

function closeMerchCheckout() {
    const panel = document.getElementById("merch-checkout-panel");
    if (panel) panel.classList.remove("active");
}

function showMerchOrderConfirmation(order, item, quantity, paymentMethod, totalAmount) {
    let panel = document.getElementById("merch-order-confirmation");

    if (!panel) {
        panel = document.createElement("div");
        panel.id = "merch-order-confirmation";
        document.body.appendChild(panel);
    }

    panel.innerHTML = `
        <div class="merch-confirmation-overlay"></div>
        <div class="merch-confirmation-sheet">
            <div class="merch-confirmation-icon">✓</div>
            <span class="eyebrow">EDEN MUSIC</span>
            <h3>Pre-order received</h3>
            <p>Your merchandise order has been created successfully.</p>

            <div class="merch-confirmation-details">
                <div><span>Order ID</span><strong>${order.id}</strong></div>
                <div><span>Item</span><strong>${item.name}</strong></div>
                <div><span>Quantity</span><strong>${quantity}</strong></div>
                <div><span>Payment</span><strong>${paymentMethod}</strong></div>
                <div><span>Total</span><strong>${item.currency} ${totalAmount.toLocaleString()}</strong></div>
                <div><span>Status</span><strong>Pending payment</strong></div>
            </div>

            <button type="button" class="primary-btn" onclick="closeMerchOrderConfirmation()">
                Continue
            </button>
        </div>
    `;

    panel.classList.add("active");
}

function closeMerchOrderConfirmation() {
    const panel = document.getElementById("merch-order-confirmation");
    if (panel) panel.classList.remove("active");
}

window.closeMerchOrderConfirmation = closeMerchOrderConfirmation;

window.closeMerchCheckout = closeMerchCheckout;
window.loadFanVaultMerchandise = loadFanVaultMerchandise;
window.loadFanVaultMerchandise = loadFanVaultMerchandise;
window.loadFanVaultMerchandise = loadFanVaultMerchandise;
window.loadFanVaultMerchandise = loadFanVaultMerchandise;
window.loadFanVaultMerchandise = loadFanVaultMerchandise;
window.startMerchPreorder = startMerchPreorder;


/* ================= STAGE 4 — MERCHANDISE MANAGEMENT ================= */

async function loadDeveloperMerchandise() {
    const container = document.getElementById("developer-merch-list");
    if (!container) return;

    const { data: merch, error } = await supabase
        .from("merchandise")
        .select("id, name, description, price, currency, image_url, stock, is_preorder, is_available")

    if (error) {
        console.error("Load dashboard merchandise error:", error);
        container.innerHTML = `<p class="dashboard-empty">Could not load merchandise.</p>`;
        return;
    }

    if (!merch?.length) {
        container.innerHTML = `<p class="dashboard-empty">No merchandise created yet.</p>`;
        return;
    }

    container.innerHTML = merch.map(item => `
        <article class="developer-release-card">
            <div>
                <span class="eyebrow">${item.is_available ? "AVAILABLE" : "HIDDEN"}</span>
                <h4>${item.name}</h4>
                <p>${item.description || ""}</p>
                <small>${item.currency} ${Number(item.price).toLocaleString()} • Stock: ${item.stock ?? 0}</small>
            </div>

            <div class="live-control-actions">
                <button type="button" class="secondary-btn" onclick="editMerchandise('${item.id}')">
                    ✏️ Edit
                </button>

                <button type="button" class="secondary-btn" onclick="deleteMerchandise('${item.id}')">
                    🗑️ Delete
                </button>
            </div>
        </article>
    `).join("");
}

async function createMerchandise() {
    const name = document.getElementById("merch-name")?.value.trim();
    const description = document.getElementById("merch-description")?.value.trim();
    const price = Number(document.getElementById("merch-price")?.value);
    const currency = document.getElementById("merch-currency")?.value.trim() || "KES";
    const imageFile = document.getElementById("merch-image-file")?.files[0];
    const stock = Number(document.getElementById("merch-stock")?.value || 0);
    const isPreorder = document.getElementById("merch-is-preorder")?.checked || false;
    const isAvailable = document.getElementById("merch-is-available")?.checked ?? true;
    const message = document.getElementById("merch-save-message");

    if (!name || Number.isNaN(price) || !imageFile) {
        if (message) message.textContent = "Name, price, and image are required.";
        return;
    }

    const safeName = imageFile.name.replace(/[^a-zA-Z0-9.-]/g, "_");
    const imagePath = "merchandise/" + Date.now() + "_" + safeName;

    const { error: imageUploadError } = await supabase
        .storage
        .from("merchandise")
        .upload(imagePath, imageFile, {
            cacheControl: "3600",
            upsert: false
        });

    if (imageUploadError) {
        console.error("Merchandise image upload error:", imageUploadError);
        if (message) message.textContent = "Could not upload merchandise image.";
        return;
    }

    const { data: imagePublicData } = supabase
        .storage
        .from("merchandise")
        .getPublicUrl(imagePath);

    const imageUrl = imagePublicData.publicUrl;

    const { error } = await supabase
        .from("merchandise")
        .insert({
            name,
            description: description || null,
            price,
            currency,
            image_url: imageUrl || null,
            stock,
            is_preorder: isPreorder,
            is_available: isAvailable
        });

    if (error) {
        console.error("Create merchandise error:", error);
        if (message) message.textContent = "Could not create merchandise.";
        return;
    }

    if (message) message.textContent = "Merchandise added successfully.";

    clearMerchandiseForm();

    await loadDeveloperMerchandise();
    await loadFanVaultMerchandise();
}

function clearMerchandiseForm() {
    document.getElementById("merch-name").value = "";
    document.getElementById("merch-description").value = "";
    document.getElementById("merch-price").value = "";
    document.getElementById("merch-currency").value = "KES";
    const imageUrlField = document.getElementById("merch-image-url");
if (imageUrlField) imageUrlField.value = "";
    document.getElementById("merch-stock").value = "";
    document.getElementById("merch-is-preorder").checked = false;
    document.getElementById("merch-is-available").checked = true;
}

async function editMerchandise(merchId) {
    const { data: item, error } = await supabase
        .from("merchandise")
        .select("id, name, description, price, currency, image_url, stock, is_preorder, is_available")
        .eq("id", merchId)
        .single();

    if (error || !item) {
        showMessage("Could not load merchandise.");
        return;
    }

    document.getElementById("merch-name").value = item.name || "";
    document.getElementById("merch-description").value = item.description || "";
    document.getElementById("merch-price").value = item.price ?? "";
    document.getElementById("merch-currency").value = item.currency || "KES";
    const imageUrlField = document.getElementById("merch-image-url");
if (imageUrlField) imageUrlField.value = item.image_url || "";
    document.getElementById("merch-stock").value = item.stock ?? 0;
    document.getElementById("merch-is-preorder").checked = !!item.is_preorder;
    document.getElementById("merch-is-available").checked = !!item.is_available;
const merchImageFile = document.getElementById("merch-image-file");
if (merchImageFile) merchImageFile.value = "";

    const button = document.querySelector(
        '#developer-merch-controls button[onclick="createMerchandise()"]'
    );

    if (button) {
        button.textContent = "💾 Update Merchandise";
        button.onclick = () => updateMerchandise(merchId);
    }

    document.getElementById("developer-merch-controls")
        ?.scrollIntoView({ behavior: "smooth" });
}

async function updateMerchandise(merchId) {
    if (!merchId) return;

    const name = document.getElementById("merch-name")?.value.trim();
    const description = document.getElementById("merch-description")?.value.trim();
    const price = Number(document.getElementById("merch-price")?.value);
    const currency =
        document.getElementById("merch-currency")?.value.trim() || "KES";
    const imageFile =
        document.getElementById("merch-image-file")?.files[0];
    const stock =
        Number(document.getElementById("merch-stock")?.value || 0);
    const isPreorder =
        document.getElementById("merch-is-preorder")?.checked || false;
    const isAvailable =
        document.getElementById("merch-is-available")?.checked ?? true;
    const message =
        document.getElementById("merch-save-message");

    if (!name || Number.isNaN(price)) {
        if (message) {
            message.textContent = "Name and price are required.";
        }
        return;
    }

    const { data: existingItem, error: loadError } = await supabase
        .from("merchandise")
        .select("image_url")
        .eq("id", merchId)
        .single();

    if (loadError || !existingItem) {
        console.error("Load merchandise for update error:", loadError);
        if (message) {
            message.textContent = "Could not load existing merchandise.";
        }
        return;
    }

    let imageUrl = existingItem.image_url || null;

    if (imageFile) {
        const safeName =
            imageFile.name.replace(/[^a-zA-Z0-9.-]/g, "_");
        const imagePath =
            "merchandise/" + Date.now() + "_" + safeName;

        const { error: imageUploadError } = await supabase
            .storage
            .from("merchandise")
            .upload(imagePath, imageFile, {
                cacheControl: "3600",
                upsert: false
            });

        if (imageUploadError) {
            console.error(
                "Merchandise image update upload error:",
                imageUploadError
            );

            if (message) {
                message.textContent =
                    "Could not upload new merchandise image.";
            }

            return;
        }

        const { data: imagePublicData } = supabase
            .storage
            .from("merchandise")
            .getPublicUrl(imagePath);

        imageUrl = imagePublicData?.publicUrl || imageUrl;
    }

    const { error } = await supabase
        .from("merchandise")
        .update({
            name,
            description: description || null,
            price,
            currency,
            image_url: imageUrl,
            stock,
            is_preorder: isPreorder,
            is_available: isAvailable
        })
        .eq("id", merchId);

    if (error) {
        console.error("Update merchandise error:", error);

        if (message) {
            message.textContent =
                "Could not update merchandise.";
        }

        return;
    }

    if (message) {
        message.textContent =
            "Merchandise updated successfully.";
    }

    clearMerchandiseForm();

    const button = document.querySelector(
        "#developer-merch-controls button"
    );

    if (button) {
        button.textContent = "🛍️ Add Merchandise";
        button.onclick = createMerchandise;
    }

    await loadDeveloperMerchandise();
    await loadFanVaultMerchandise();
}
async function deleteMerchandise(merchId) {
    if (!merchId) return;

    const message = document.getElementById("merch-save-message");

    const { count, error: orderCheckError } = await supabase
        .from("merch_orders")
        .select("id", { count: "exact", head: true })
        .eq("merchandise_id", merchId);

    if (orderCheckError) {
        console.error("Check merchandise orders error:", orderCheckError);
        if (message) {
            message.textContent = "Could not check merchandise orders.";
        }
        return;
    }

    if ((count || 0) > 0) {
        const { error } = await supabase
            .from("merchandise")
            .update({ is_available: false })
            .eq("id", merchId);

        if (error) {
            console.error("Hide merchandise error:", error);
            if (message) {
                message.textContent = "Could not hide merchandise.";
            }
            return;
        }

        if (message) {
            message.textContent =
                "Merchandise has existing orders, so it was hidden instead.";
        }

        await loadDeveloperMerchandise();
        await loadFanVaultMerchandise();
        return;
    }

    const { error } = await supabase
        .from("merchandise")
        .delete()
        .eq("id", merchId);

    if (error) {
        console.error("Delete merchandise error:", error);
        if (message) {
            message.textContent = "Could not delete merchandise.";
        }
        return;
    }

    if (message) {
        message.textContent = "Merchandise deleted.";
    }

    await loadDeveloperMerchandise();
    await loadFanVaultMerchandise();
}
window.loadDeveloperMerchandise = loadDeveloperMerchandise;
window.createMerchandise = createMerchandise;
window.editMerchandise = editMerchandise;
window.updateMerchandise = updateMerchandise;
window.deleteMerchandise = deleteMerchandise;

loadDeveloperMerchandise();

/* ================= STAGE 4 — LINKED ACCOUNT CONTENT ================= */

async function loadLinkedAccountContent() {
    const container = document.getElementById("linked-content-list");
    const status = document.getElementById("linked-content-status");

    if (!container) return;

    if (status) status.textContent = "Checking for new content...";

    const { data, error } = await supabase
        .from("linked_account_content")
        .select("*")

    if (error) {
        console.error("Linked content load error:", error);
        if (status) status.textContent = "Could not load linked content.";
        return;
    }

    if (!data?.length) {
        if (status) status.textContent = "No new linked content.";
        container.innerHTML =
            '<p class="dashboard-empty">No new linked content yet.</p>';
        return;
    }

    if (status) status.textContent = `${data.length} linked video(s) found.`;

    container.innerHTML = data.map(item => `
        <article class="developer-release-card">
            <div>
                <span class="eyebrow">${item.platform.toUpperCase()} • ${item.status.toUpperCase()}</span>
                <h4>${item.title || "Untitled video"}</h4>
                <p>${item.description || ""}</p>
            </div>
            <div class="live-control-actions">
                <button type="button" class="secondary-btn" onclick="approveLinkedContent('${item.id}')">✅ Approve</button>
                <button type="button" class="secondary-btn" onclick="rejectLinkedContent('${item.id}')">❌ Reject</button>
            </div>
        </article>
    `).join("");
}

async function rejectLinkedContent(contentId) {
    if (!contentId) return;

    const { error } = await supabase
        .from("linked_account_content")
        .update({ status: "rejected" })
        .eq("id", contentId);

    if (error) {
        console.error("Reject linked content error:", error);
        showMessage("Could not reject video.");
        return;
    }

    showMessage("Video rejected.");
    await loadLinkedAccountContent();
}

window.rejectLinkedContent = rejectLinkedContent;

async function approveLinkedContent(contentId) {
    if (!contentId) return;

    const destination = document.getElementById("linked-content-destination")?.value || "home";

    const { error } = await supabase
        .from("linked_account_content")
        .update({
            status: "approved",
            destination,
            reviewed_at: new Date().toISOString()
        })
        .eq("id", contentId);

    if (error) {
        console.error("Approve linked content error:", error);
        showMessage("Could not approve video.");
        return;
    }

    showMessage(`Video approved for ${destination.replace("_", " ")}.`);
    await loadLinkedAccountContent();
}

window.approveLinkedContent = approveLinkedContent;


async function checkLinkedAccountContent() {
    await loadLinkedAccountContent();
}

window.loadLinkedAccountContent = loadLinkedAccountContent;
window.checkLinkedAccountContent = checkLinkedAccountContent;

loadLinkedAccountContent();


let appLiveStream = null;

async function startAppLivePreview() {
    const video = document.getElementById("app-live-preview");
    const message = document.getElementById("app-live-preview-message");

    if (!video) return;

    try {
        appLiveStream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });

        video.srcObject = appLiveStream;

        if (message) {
            message.textContent = "Camera and microphone are ready.";
        }

    } catch (error) {
        console.error("EDEN LIVE CAMERA ERROR:", error);

        if (message) {
            message.textContent =
                "Camera/microphone access was denied or is unavailable.";
        }
    }
}

function stopAppLivePreview() {
    const video = document.getElementById("app-live-preview");

    if (appLiveStream) {
        appLiveStream.getTracks().forEach(track => track.stop());
        appLiveStream = null;
    }

    if (video) {
        video.srcObject = null;
    }

    const message = document.getElementById("app-live-preview-message");

    if (message) {
        message.textContent = "Camera and microphone stopped.";
    }
}

window.startAppLivePreview = startAppLivePreview;
window.stopAppLivePreview = stopAppLivePreview;


async function startFanVaultLiveEvent() {
    const title = document.getElementById("fan-vault-live-title")?.value.trim();
    const description = document.getElementById("fan-vault-live-description-input")?.value.trim();
    const message = document.getElementById("fan-vault-live-save-message");

    const roomId = "eden-" + Date.now();

    if (message) {
        message.textContent = "Starting live camera...";
    }

    const liveState = await launchEdenLive(roomId);

    if (!liveState) {
        if (message) {
            message.textContent = "Unable to start the live broadcast.";
        }
        return;
    }

    liveState.title = title || "Eden Music Live";
    liveState.description = description || "";

    edenLiveState = liveState;

    await publishEdenLivePresence();

    if (message) {
        message.textContent = "🔴 Eden Music is LIVE.";
    }

    console.log("EDEN LIVE PUBLISHED:", edenLiveState);
}

window.startFanVaultLiveEvent = startFanVaultLiveEvent;

async function stopFanVaultLiveEvent() {
    if (!window.edenLiveIsArtist) {
        stopAppLivePreview();
        return;
    }

    await endEdenLive();
}

window.stopFanVaultLiveEvent = stopFanVaultLiveEvent;


let edenLiveState = {
    active: false,
    title: "",
    description: "",
    startedAt: null
};

function getEdenLiveState() {
    return edenLiveState;
}

window.getEdenLiveState = getEdenLiveState;


async function publishEdenLiveState() {
    if (!appLiveStream) return;

    const title =
        document.getElementById("fan-vault-live-title")?.value.trim() ||
        "Eden Music Live";

    const description =
        document.getElementById("fan-vault-live-description-input")?.value.trim() ||
        "";

    edenLiveState = {
        active: true,
        title,
        description,
        startedAt: new Date().toISOString()
    };

    console.log("EDEN LIVE STATE PUBLISHED:", edenLiveState);

    return edenLiveState;
}

window.publishEdenLiveState = publishEdenLiveState;


let edenLivePeerConnection = null;

function createEdenLivePeerConnection() {
    if (edenLivePeerConnection) {
        edenLivePeerConnection.close();
    }

    edenLivePeerConnection = new RTCPeerConnection({
        iceServers: [
            {
                urls: "stun:stun.l.google.com:19302"
            }
        ]
    });

    if (appLiveStream) {
        appLiveStream.getTracks().forEach(track => {
            edenLivePeerConnection.addTrack(track, appLiveStream);
        });
    }

    edenLivePeerConnection.onicecandidate = event => {
        if (event.candidate) {
            console.log("EDEN LIVE ICE CANDIDATE:", event.candidate);
        }
    };

    edenLivePeerConnection.onconnectionstatechange = () => {
        console.log(
            "EDEN LIVE CONNECTION STATE:",
            edenLivePeerConnection.connectionState
        );
    };

    console.log("EDEN LIVE PEER CONNECTION READY");
    console.log("EDEN LIVE SENDERS:", edenLivePeerConnection.getSenders().map(sender => ({kind: sender.track?.kind, enabled: sender.track?.enabled, muted: sender.track?.muted, readyState: sender.track?.readyState})));

    return edenLivePeerConnection;
}

window.createEdenLivePeerConnection = createEdenLivePeerConnection;
window.getEdenLivePeerConnection = () => edenLivePeerConnection;

async function createEdenLiveOffer() {
    if (!edenLivePeerConnection) {
        createEdenLivePeerConnection();
    }

    const offer = await edenLivePeerConnection.createOffer();
    await edenLivePeerConnection.setLocalDescription(offer);

    console.log("EDEN LIVE OFFER CREATED:", offer);

    return offer;
}

window.createEdenLiveOffer = createEdenLiveOffer;

async function sendEdenLiveSignal(roomId, messageType, payload) {
    const { data, error } = await supabase
        .from("live_signaling")
        .insert({
            room_id: roomId,
            message_type: messageType,
            payload
        })
        .select()
        .single();

    if (error) {
        console.error("EDEN LIVE SIGNAL ERROR:", error);
        return null;
    }

    console.log("EDEN LIVE SIGNAL SENT:", data);
    return data;
}

window.sendEdenLiveSignal = sendEdenLiveSignal;

let edenLiveRoomId = null;
let edenLiveSignalingChannel = null;

async function startEdenLiveSignaling(roomId) {
    edenLiveRoomId = roomId;

    if (edenLiveSignalingChannel) {
        await supabase.removeChannel(edenLiveSignalingChannel);
    }

    edenLiveSignalingChannel = supabase
        .channel("eden-live-" + roomId + "-" + Date.now())
        .on(
            "postgres_changes",
            {
                event: "INSERT",
                schema: "public",
                table: "live_signaling",
                filter: `room_id=eq.${roomId}`
            },
            payload => {
                console.log("EDEN LIVE SIGNAL RECEIVED:", payload.new);
            }
        )
        .subscribe(status => {
            console.log("EDEN LIVE SIGNALING STATUS:", status);
        });

    return edenLiveSignalingChannel;
}

window.startEdenLiveSignaling = startEdenLiveSignaling;

async function launchEdenLive(roomId) {
    if (!appLiveStream) {
        await startAppLivePreview();
    }

    if (!appLiveStream) {
        console.error("EDEN LIVE: Camera/microphone unavailable.");
        return null;
    }

    createEdenLivePeerConnection();

    await startEdenLiveSignaling(roomId);
    await connectEdenLiveIceSignaling(edenLivePeerConnection, roomId);
    await connectEdenLiveBroadcasterIce(roomId);

    await listenForEdenLiveAnswer(roomId);

    const offer = await createEdenLiveOffer();

    await sendEdenLiveSignal(
        roomId,
        "offer",
        {
            type: offer.type,
            sdp: offer.sdp
        }
    );

    startEdenLiveAnswerWatcher(roomId);


    window.edenLiveCurrentRoomId = roomId;
    window.edenLiveIsArtist = true;
    document.body.classList.add("eden-live-artist");
    document.body.classList.remove("eden-live-fan");

    subscribeEdenLiveComments(roomId);

    edenLiveState = {
        ...edenLiveState,
        active: true,
        roomId,
        startedAt: new Date().toISOString()
    };

    document.body.classList.add("eden-live-active");

    setEdenLiveFullscreen(true);

    console.log("EDEN LIVE BROADCAST STARTED:", edenLiveState);

    return edenLiveState;
}

window.launchEdenLive = launchEdenLive;

async function joinEdenLive(roomId, videoElementId = "fan-vault-live-video") {
    window.edenLiveIsArtist = false;
    document.body.classList.add("eden-live-fan");
    document.body.classList.remove("eden-live-artist");
    const video = document.getElementById(videoElementId);

    if (!video) {
        console.error("EDEN LIVE: Fan video element not found.");
        return null;
    }

    video.style.display = "block";
            video.removeAttribute("controls");
            video.muted = false;
            video.autoplay = true;
            video.playsInline = true;

    const peerConnection = new RTCPeerConnection({
        iceServers: [
            {
                urls: "stun:stun.l.google.com:19302"
            }
        ]
    });

    await connectEdenLiveIceSignaling(peerConnection, roomId);
    peerConnection.onconnectionstatechange = () => {
        console.log("EDEN FAN PEER CONNECTION STATE:", peerConnection.connectionState);
    };

    peerConnection.oniceconnectionstatechange = () => {
        console.log("EDEN FAN ICE CONNECTION STATE:", peerConnection.iceConnectionState);
    };

    peerConnection.ontrack = event => {
        console.log("EDEN FAN ONTRACK FIRED:", event.streams); console.log("EDEN VIDEO readyState:", video.readyState); console.log("EDEN VIDEO paused:", video.paused); console.log("EDEN VIDEO muted:", video.muted); console.log("EDEN VIDEO display:", video.style.display); console.log("EDEN VIDEO srcObject:", !!video.srcObject); if (video.srcObject) { console.log("EDEN RECEIVED TRACKS:", video.srcObject.getTracks().map(track => ({kind: track.kind, readyState: track.readyState, enabled: track.enabled, muted: track.muted}))); console.log("EDEN VIDEO DIMENSIONS:", video.videoWidth, video.videoHeight); }
        if (event.streams && event.streams[0]) {
            video.srcObject = event.streams[0];
            video.style.display = "block";
            video.removeAttribute("controls");
            video.muted = false;
            video.autoplay = true;
            video.playsInline = true;
            const placeholder = document.querySelector("#fan-vault-live-player .fan-vault-live-placeholder");
            if (placeholder) placeholder.style.display = "none";
            video.onloadedmetadata = () => {
                video.play().catch(error => {
                    console.error("EDEN FAN LIVE PLAY ERROR:", error);
                });
            };
        }
    };

    const channel = supabase
        .channel("eden-live-" + roomId + "-" + Date.now())
        .on(
            "postgres_changes",
            {
                event: "INSERT",
                schema: "public",
                table: "live_signaling",
                filter: `room_id=eq.${roomId}`
            },
            async payload => {
                const signal = payload.new;

                console.log("EDEN FAN SIGNAL:", signal);

                if (signal.message_type === "live-ended") {
                    console.log("EDEN FAN LIVE ENDED BY ARTIST");
                    await exitEdenLive();
                    return;
                }

                if (signal.message_type === "offer") {
                    await peerConnection.setRemoteDescription(
                        new RTCSessionDescription(signal.payload)
                    );

                    const answer = await peerConnection.createAnswer();

                    await peerConnection.setLocalDescription(answer);

                    await sendEdenLiveSignal(
                        roomId,
                        "answer",
                        {
                            type: answer.type,
                            sdp: answer.sdp
                        }
                    );
                }
            }
        )
        .subscribe(status => {
            console.log("EDEN FAN LIVE STATUS:", status);
        });

    await processExistingEdenLiveOffer(roomId, peerConnection);
    document.body.classList.add("eden-live-active");

    window.edenFanLivePeerConnection = peerConnection;
    window.edenFanLiveSignalingChannel = channel;

    return peerConnection;
}

window.joinEdenLive = joinEdenLive;

async function sendEdenLiveIceCandidate(roomId, candidate) {
    return await sendEdenLiveSignal(
        roomId,
        "ice-candidate",
        {
            candidate: candidate.candidate,
            sdpMid: candidate.sdpMid,
            sdpMLineIndex: candidate.sdpMLineIndex
        }
    );
}

function setupEdenLiveIceSignaling(peerConnection, roomId) {
    peerConnection.onicecandidate = async event => {
        if (!event.candidate) return;

        console.log("EDEN LIVE ICE CANDIDATE:", event.candidate);

        await sendEdenLiveIceCandidate(
            roomId,
            event.candidate
        );
    };
}

window.sendEdenLiveIceCandidate = sendEdenLiveIceCandidate;
window.setupEdenLiveIceSignaling = setupEdenLiveIceSignaling;

async function connectEdenLiveIceSignaling(peerConnection, roomId) {
    setupEdenLiveIceSignaling(peerConnection, roomId);

    const channel = supabase
        .channel(`eden-live-ice-${roomId}-${Date.now()}`)
        .on(
            "postgres_changes",
            {
                event: "INSERT",
                schema: "public",
                table: "live_signaling",
                filter: `room_id=eq.${roomId}`
            },
            async payload => {
                const signal = payload.new;

                if (
                    signal.message_type === "ice-candidate" &&
                    signal.payload
                ) {
                    try {
                        await peerConnection.addIceCandidate(
                            new RTCIceCandidate(signal.payload)
                        );

                        console.log(
                            "EDEN LIVE ICE CANDIDATE ADDED"
                        );
                    } catch (error) {
                        console.error(
                            "EDEN LIVE ICE ERROR:",
                            error
                        );
                    }
                }
            }
        )
        .subscribe(status => {
            console.log(
                "EDEN LIVE ICE SIGNALING STATUS:",
                status
            );
        });

    window.edenFanLiveIceChannel = channel;

    return channel;
}

window.connectEdenLiveIceSignaling =
    connectEdenLiveIceSignaling;

async function listenForEdenLiveAnswer(roomId) {
    const channel = supabase
        .channel(`eden-live-answer-${roomId}`)
        .on(
            "postgres_changes",
            {
                event: "INSERT",
                schema: "public",
                table: "live_signaling",
                filter: `room_id=eq.${roomId}`
            },
            async payload => {
                const signal = payload.new;

                if (
                    signal.message_type === "answer" &&
                    edenLivePeerConnection
                ) {
                    try {
                        await edenLivePeerConnection.setRemoteDescription(
                            new RTCSessionDescription(signal.payload)
                        );

                        console.log(
                            "EDEN LIVE ANSWER APPLIED"
                        );
                    } catch (error) {
                        console.error(
                            "EDEN LIVE ANSWER ERROR:",
                            error
                        );
                    }
                }
            }
        )
        .subscribe(status => {
            console.log(
                "EDEN LIVE ANSWER STATUS:",
                status
            );
        });

    window.edenLiveAnswerChannel = channel;

    return channel;
}

window.listenForEdenLiveAnswer = listenForEdenLiveAnswer;

async function getExistingEdenLiveOffer(roomId) {
    const { data, error } = await supabase
        .from("live_signaling")
        .select("*")
        .eq("room_id", roomId)
        .eq("message_type", "offer")
        .limit(1)
        .maybeSingle();

    if (error) {
        console.error(
            "EDEN LIVE OFFER LOOKUP ERROR:",
            error
        );
        return null;
    }

    return data;
}

window.getExistingEdenLiveOffer = getExistingEdenLiveOffer;

async function processExistingEdenLiveOffer(roomId, peerConnection) {
    const offerRow = await getExistingEdenLiveOffer(roomId);

    if (!offerRow || !offerRow.payload) {
        console.log("EDEN LIVE: No existing offer found.");
        return false;
    }

    try {
        await peerConnection.setRemoteDescription(
            new RTCSessionDescription(offerRow.payload)
        );

        const answer = await peerConnection.createAnswer();

        await peerConnection.setLocalDescription(answer);

        await sendEdenLiveSignal(
            roomId,
            "answer",
            {
                type: answer.type,
                sdp: answer.sdp
            }
        );

        console.log(
            "EDEN LIVE: Existing offer processed."
        );

        return true;
    } catch (error) {
        console.error(
            "EDEN LIVE EXISTING OFFER ERROR:",
            error
        );

        return false;
    }
}

window.processExistingEdenLiveOffer =
    processExistingEdenLiveOffer;

async function connectEdenLiveBroadcasterIce(roomId) {
    const channel = supabase
        .channel(`eden-live-broadcaster-ice-${roomId}`)
        .on(
            "postgres_changes",
            {
                event: "INSERT",
                schema: "public",
                table: "live_signaling",
                filter: `room_id=eq.${roomId}`
            },
            async payload => {
                const signal = payload.new;

                if (
                    signal.message_type === "ice-candidate" &&
                    edenLivePeerConnection &&
                    signal.payload
                ) {
                    try {
                        await edenLivePeerConnection.addIceCandidate(
                            new RTCIceCandidate(signal.payload)
                        );

                        console.log(
                            "EDEN BROADCASTER ICE CANDIDATE ADDED"
                        );
                    } catch (error) {
                        console.error(
                            "EDEN BROADCASTER ICE ERROR:",
                            error
                        );
                    }
                }
            }
        )
        .subscribe(status => {
            console.log(
                "EDEN BROADCASTER ICE STATUS:",
                status
            );
        });

    window.edenLiveBroadcasterIceChannel = channel;

    return channel;
}

window.connectEdenLiveBroadcasterIce =
    connectEdenLiveBroadcasterIce;

async function getActiveEdenLiveRoom() {
    const presence = await getEdenLivePresence();

    if (!presence?.roomId || presence.active !== true) {
        console.log("EDEN LIVE: No active live session.");
        return null;
    }

    console.log("EDEN LIVE ACTIVE ROOM:", presence.roomId);
    return presence.roomId;
}

window.getActiveEdenLiveRoom = getActiveEdenLiveRoom;

async function autoJoinEdenLive() {
    console.log("EDEN LIVE: Automatic live joining is disabled.");
    return null;
}

window.autoJoinEdenLive = autoJoinEdenLive;

async function joinCurrentEdenLive() {
    if (window.edenLiveJoinInProgress) return;
    window.edenLiveJoinInProgress = true;
    console.trace("EDEN LIVE: joinCurrentEdenLive() WAS CALLED");
    const button = document.getElementById("fan-vault-join-button");
    const presence = await getEdenLivePresence();

    if (!presence?.active || !presence?.roomId) {
        console.warn("EDEN LIVE: No live session is currently active.");
        edenLiveState = {
            ...edenLiveState,
            active: false,
            roomId: null
        };
        updateEdenFanLiveStatus();
        return;
    }

    const roomId = presence.roomId;

    edenLiveState = {
        ...edenLiveState,
        active: true,
        roomId,
        title: presence.title || "Eden Music Live",
        description: presence.description || "",
        startedAt: presence.startedAt || null
    };

    updateEdenFanLiveStatus();

    if (button) {
        button.disabled = true;
        button.textContent = "Joining Live...";
    }

    try {
        const result = await joinEdenLive(roomId);

        if (!result) {
            throw new Error("Unable to connect to the live session.");
        }

        if (button) {
            button.textContent = "🔴 Live";
        }

        setEdenLiveFullscreen(true);
        window.edenLiveCurrentRoomId = roomId;

        await loadEdenLiveComments(roomId);
        subscribeEdenLiveComments(roomId);

        console.log("EDEN LIVE: Fan joined live room.");
    } catch (error) {
        console.error("EDEN LIVE JOIN ERROR:", error);

        if (button) {
            button.disabled = false;
            button.textContent = "🔴 Join Live";
        }

        await refreshEdenFanLivePresence();
    }
    finally {
        window.edenLiveJoinInProgress = false;
    }
}

window.joinCurrentEdenLive = joinCurrentEdenLive;

document.addEventListener("DOMContentLoaded", () => {
    const button = document.getElementById("fan-vault-join-button");
    if (button) {
        button.addEventListener("click", () => {
            joinCurrentEdenLive();
        });
    }
});

function updateEdenFanLiveStatus() {
    const badge = document.getElementById("fan-vault-live-badge");
    const button = document.getElementById("fan-vault-join-button");
    const description = document.getElementById("fan-vault-live-description");

    if (!badge) return;

    if (edenLiveState?.active && edenLiveState?.roomId) {
        badge.textContent = "🔴 LIVE";
        badge.classList.add("active");

        if (description) {
            description.textContent =
                edenLiveState.description || "Eden is live right now.";
        }

        if (button) {
            button.style.display = "inline-flex";
            button.disabled = false;
            button.textContent = "🔴 Join Live";
        }
    } else {
        badge.textContent = "OFFLINE";
        badge.classList.remove("active");

        if (description) {
            description.textContent = "No live event right now.";
        }

        if (button) {
            button.style.display = "none";
        }
    }
}

window.updateEdenFanLiveStatus = updateEdenFanLiveStatus;

setInterval(() => {
    updateEdenFanLiveStatus();
}, 3000);

updateEdenFanLiveStatus();

async function publishEdenLivePresence() {
    if (!edenLiveState?.roomId) {
        return null;
    }

    const { data, error } = await supabase
        .from("live_signaling")
        .insert({
            room_id: edenLiveState.roomId,
            message_type: "live-presence",
            payload: {
                active: edenLiveState.active === true,
                title: edenLiveState.title || "Eden Music Live",
                description: edenLiveState.description || "",
                startedAt: edenLiveState.startedAt || null
            }
        })
        .select()
        .single();

    if (error) {
        console.error("EDEN LIVE PRESENCE ERROR:", error);
        return null;
    }

    console.log("EDEN LIVE PRESENCE PUBLISHED:", data);
    return data;
}

window.publishEdenLivePresence = publishEdenLivePresence;

async function getEdenLivePresence() {
    const { data: presenceRows, error: presenceError } = await supabase
        .from("live_signaling")
        .select("room_id, payload, created_at")
        .eq("message_type", "live-presence")
        .order("created_at", { ascending: false })
        .limit(1);

    if (presenceError) {
        console.error("EDEN LIVE PRESENCE LOOKUP ERROR:", presenceError);
        return null;
    }

    const presence = presenceRows?.[0];

    if (!presence?.room_id || presence?.payload?.active !== true) {
        return null;
    }

    const { data: endedRows, error: endedError } = await supabase
        .from("live_signaling")
        .select("room_id, payload, created_at")
        .eq("message_type", "live-ended")
        .eq("room_id", presence.room_id)
        .order("created_at", { ascending: false })
        .limit(1);

    if (endedError) {
        console.error("EDEN LIVE END LOOKUP ERROR:", endedError);
        return null;
    }

    const latestOffer = await supabase
        .from("live_signaling")
        .select("created_at")
        .eq("room_id", presence.room_id)
        .eq("message_type", "offer")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

    if (latestOffer.error) {
        console.error("EDEN LIVE OFFER CHECK ERROR:", latestOffer.error);
        return null;
    }

    if (!latestOffer.data) {
        console.log("EDEN LIVE: No active WebRTC offer found for presence.");
        return null;
    }

    const latestEnded = endedRows?.[0];

    if (
        latestEnded &&
        new Date(latestEnded.created_at).getTime() >=
            new Date(presence.created_at).getTime()
    ) {
        console.log("EDEN LIVE: Latest live session has already ended.");
        return null;
    }

    return {
        roomId: presence.room_id,
        ...presence.payload
    };
}

window.getEdenLivePresence = getEdenLivePresence;

async function refreshEdenFanLivePresence() {
    const presence = await getEdenLivePresence();

    if (!presence) {
        edenLiveState = {
            ...edenLiveState,
            active: false,
            roomId: null
        };

        updateEdenFanLiveStatus();
        return;
    }

    edenLiveState = {
        ...edenLiveState,
        active: true,
        roomId: presence.roomId,
        title: presence.title || "Eden Music Live",
        description: presence.description || "",
        startedAt: presence.startedAt || null
    };

    updateEdenFanLiveStatus();
}

window.refreshEdenFanLivePresence =
    refreshEdenFanLivePresence;

setInterval(() => {
    refreshEdenFanLivePresence().catch(error => {
        console.error("EDEN LIVE PRESENCE REFRESH ERROR:", error);
    });
}, 5000);

refreshEdenFanLivePresence().catch(error => {
    console.error("EDEN LIVE INITIAL PRESENCE ERROR:", error);
});

function showEdenFanLiveVideo() {
    const video = document.getElementById("fan-vault-live-video");
    const placeholder = document.querySelector(
        "#fan-vault-live-player .fan-vault-live-placeholder"
    );

    if (video) {
        video.style.display = "block";
            video.removeAttribute("controls");
            video.muted = false;
            video.autoplay = true;
            video.playsInline = true;
    }

    if (placeholder) {
        placeholder.style.display = "none";
    }
}

window.showEdenFanLiveVideo = showEdenFanLiveVideo;

async function loadFanVaultUpcomingEvents() {
    console.log("EDEN FAN VAULT: Loading upcoming events...");

    const container =
        document.getElementById("fan-vault-upcoming-events-grid");

    if (!container) return;

    console.log("EDEN FAN VAULT: Querying upcoming_events...");
    
    const { data, error } = await supabase
        .from("upcoming_events")
        .select("id, title, description, event_date, broadcast_live, image_url, price, currency, is_preorder, is_available, stock")
        .gte("event_date", new Date().toISOString())
        .gte("event_date", new Date().toISOString())
        .order("event_date", { ascending: true });

    console.log("EDEN FAN VAULT: Upcoming events result:", {
        data,
        error
    });

    if (error) {
        console.error("EDEN UPCOMING EVENTS ERROR:", error);
        container.innerHTML =
            '<p class="dashboard-empty">Unable to load upcoming events.</p>';
        return;
    }

    if (!data || data.length === 0) {
        container.innerHTML =
            '<p class="dashboard-empty">No upcoming events.</p>';
        return;
    }

    container.innerHTML = data.map(event => {
        const date = new Date(event.event_date);

        const title =
            escapeHtmlAttribute(event.title || "Eden Event");

        const description =
            escapeHtmlAttribute(event.description || "Eden Music Event");

        const image =
            event.image_url
                ? '<img src="' +
                  escapeHtmlAttribute(event.image_url) +
                  '" alt="' +
                  title +
                  '">'
                : "";

        const currency =
            escapeHtmlAttribute(event.currency || "KES");

        const price =
            Number(event.price || 0).toFixed(2);

        const purchaseStatus =
            event.is_available === false
                ? "Not Available"
                : event.is_preorder
                    ? "Available for Pre-order"
                    : "Available for Purchase";

        return '<article class="concert-card fan-vault-event-card">' +
            image +
            '<div class="concert-date">' +
            '<strong>' +
            date.getDate() +
            '</strong>' +
            '<span>' +
            date.toLocaleString("en-US", {
                month: "short"
            }).toUpperCase() +
            '</span>' +
            '</div>' +
            '<div class="concert-info">' +
            '<span>' +
            (event.broadcast_live
                ? "LIVE BROADCAST"
                : "Upcoming Event") +
            '</span>' +
            '<h3>' +
            title +
            '</h3>' +
            '<p>' +
            description +
            '</p>' +
            '<p>' +
            date.toLocaleString([], {
                dateStyle: "medium",
                timeStyle: "short"
            }) +
            '</p>' +
            '<p>💰 ' +
            currency +
            ' ' +
            price +
            '</p>' +
            '<p>📦 Stock: ' +
            (event.stock ?? 0) +
            '</p>' +
            '<p>🛒 ' +
            purchaseStatus +
            '</p>' +
            '<button type="button" class="secondary-btn fan-vault-reminder-btn" data-event-id="' +
            event.id +
            '" onclick="toggleFanVaultEventReminder(\'' +
            event.id +
            '\', this)">🔔 Remind Me</button>' +
            '<button type="button" class="primary-btn fan-vault-event-purchase-btn" data-event-id="' + event.id + '" onclick="startEventPurchase(this.dataset.eventId)">🛒 Purchase</button>' +
            '</div>' +
            '</article>';
    }).join("");

    container.querySelectorAll(".fan-vault-event-purchase-btn").forEach(button => {
        button.addEventListener("click", () => {
            startEventPurchase(button.dataset.eventId);
        });
    });
}
async function startEventPurchase(eventId) {
    if (!eventId) return;

    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        openFanAccountScreen();
        return;
    }

    const { data: eventItem, error } = await supabase
        .from("upcoming_events")
        .select("id, title, price, currency, stock, is_preorder, is_available")
        .eq("id", eventId)
        .single();

    if (error || !eventItem) {
        console.error("Load event purchase item error:", error);
        showMessage("Could not load this event.");
        return;
    }

    if (eventItem.is_available === false) {
        showMessage("This event is not currently available for purchase.");
        return;
    }

    let panel = document.getElementById("event-checkout-panel");

    if (!panel) {
        panel = document.createElement("div");
        panel.id = "event-checkout-panel";
        document.body.appendChild(panel);
    }

    panel.innerHTML = `
        <div class="merch-checkout-overlay" onclick="closeEventCheckout()"></div>
        <div class="merch-checkout-sheet">
            <div class="merch-checkout-header">
                <div>
                    <span class="eyebrow">EDEN MUSIC</span>
                    <h3>${eventItem.is_preorder ? "Pre-order" : "Purchase"}</h3>
                </div>
                <button type="button" onclick="closeEventCheckout()">✕</button>
            </div>

            <div class="merch-checkout-item">
                <h3>${eventItem.title}</h3>
                <p>${eventItem.currency || "KES"} ${Number(eventItem.price || 0).toLocaleString()} each</p>
            </div>

            <form id="event-checkout-form">
                <label for="event-ticket-quantity">Quantity</label>
                <input
                    id="event-ticket-quantity"
                    type="number"
                    min="1"
                    max="${eventItem.stock ?? 1}"
                    value="1"
                    required
                >

                <label for="event-customer-name">Full name</label>
                <input
                    id="event-customer-name"
                    type="text"
                    required
                >

                <label for="event-phone">Phone number</label>
                <input
                    id="event-phone"
                    type="tel"
                    required
                >

                <div class="merch-payment-methods">
                    <span>Payment method</span>

                    <label>
                        <input type="radio" name="event-payment-method" value="mpesa" required>
                        📱 M-Pesa
                    </label>

                    <label>
                        <input type="radio" name="event-payment-method" value="airtel_money">
                        📱 Airtel Money
                    </label>

                    <label>
                        <input type="radio" name="event-payment-method" value="card">
                        💳 Card
                    </label>
                </div>

                <div class="merch-checkout-total">
                    <strong>Total</strong>
                    <strong id="event-checkout-total">
                        ${eventItem.currency || "KES"} ${Number(eventItem.price || 0).toLocaleString()}
                    </strong>
                </div>

                <button type="submit" class="primary-btn">
                    Continue to Payment
                </button>
            </form>
        </div>
    `;

    panel.classList.add("active");

    const quantityInput = document.getElementById("event-ticket-quantity");
    const totalElement = document.getElementById("event-checkout-total");

    const updateTotal = () => {
        const quantity = Math.max(1, Number(quantityInput.value || 1));
        const total = Number(eventItem.price || 0) * quantity;

        totalElement.textContent =
            `${eventItem.currency || "KES"} ${total.toLocaleString()}`;
    };

    quantityInput.addEventListener("input", updateTotal);

    document.getElementById("event-checkout-form").addEventListener("submit", async checkoutEvent => {
        checkoutEvent.preventDefault();

        const quantity = Number(quantityInput.value);
        const customerName = document.getElementById("event-customer-name").value.trim();
        const phone = document.getElementById("event-phone").value.trim();
        const paymentMethod =
            document.querySelector('input[name="event-payment-method"]:checked')?.value;

        if (!quantity || !customerName || !phone || !paymentMethod) {
            showMessage("Please complete all fields.");
            return;
        }

        if (eventItem.stock !== null && quantity > eventItem.stock) {
            showMessage("There are not enough tickets available.");
            return;
        }

        const totalAmount = Number(eventItem.price || 0) * quantity;

        const { data: order, error: orderError } = await supabase
            .from("event_orders")
            .insert({
                user_id: user.id,
                event_id: eventItem.id,
                quantity,
                customer_name: customerName,
                phone,
                total_amount: totalAmount,
                currency: eventItem.currency || "KES",
                payment_status: "pending",
                payment_method: paymentMethod,
                order_status: "pending"
            })
            .select("id")
            .single();

        if (orderError) {
            console.error("Create event order error:", orderError);
            showMessage("Could not create your event order.");
            return;
        }

        const paymentReference = `EDEN-EVENT-${order.id}`;

        const { error: referenceError } = await supabase
            .from("event_orders")
            .update({ payment_reference: paymentReference })
            .eq("id", order.id);

        if (referenceError) {
            console.error("Save event payment reference error:", referenceError);
            showMessage("Could not prepare payment.");
            return;
        }

        const paymentResponse = await supabase.functions.invoke("create-payment", {
            body: {
                email: user.email,
                amount: Math.round(totalAmount * 100),
                reference: paymentReference,
                callback_url: window.location.origin + "/"
            }
        });

        if (
            paymentResponse.error ||
            !paymentResponse.data?.status ||
            !paymentResponse.data?.data?.authorization_url
        ) {
            console.error(
                "Event Paystack initialization error:",
                paymentResponse.error || paymentResponse.data
            );
            showMessage("Could not start payment. Your order remains pending.");
            return;
        }

        window.location.href =
            paymentResponse.data.data.authorization_url;
    });
}

function closeEventCheckout() {
    const panel = document.getElementById("event-checkout-panel");

    if (panel) {
        panel.classList.remove("active");
    }
}

window.startEventPurchase = startEventPurchase;
window.closeEventCheckout = closeEventCheckout;


window.loadFanVaultUpcomingEvents = loadFanVaultUpcomingEvents;


async function toggleFanVaultEventReminder(eventId, button) {
    const { data: { session } } = await supabase.auth.getSession();

    if (!session?.user) {
        if (typeof openFanAccountScreen === "function") {
            openFanAccountScreen();
        }
        return;
    }

    const { data: existing, error: checkError } = await supabase
        .from("fan_vault_event_reminders")
        .select("id")
        .eq("event_id", eventId)
        .eq("user_id", session.user.id)
        .maybeSingle();

    if (checkError) {
        console.error("REMINDER CHECK ERROR:", checkError);
        return;
    }

    if (existing) {
        const { error } = await supabase
            .from("fan_vault_event_reminders")
            .delete()
            .eq("id", existing.id);

        if (error) {
            console.error("REMINDER DELETE ERROR:", error);
            return;
        }

        if (button) button.textContent = "🔔 Remind Me";
        return;
    }

    const { error } = await supabase
        .from("fan_vault_event_reminders")
        .insert({
            event_id: eventId,
            user_id: session.user.id
        });

    if (error) {
        console.error("REMINDER INSERT ERROR:", error);
        return;
    }

    if (button) button.textContent = "🔔 Reminder Set";
}

window.toggleFanVaultEventReminder = toggleFanVaultEventReminder;



async function getExistingEdenLiveAnswer(roomId) {
    const { data, error } = await supabase
        .from("live_signaling")
        .select("*")
        .eq("room_id", roomId)
        .eq("message_type", "answer")
        .limit(1)
        .maybeSingle();

    if (error) {
        console.error(
            "EDEN LIVE ANSWER LOOKUP ERROR:",
            error
        );
        return null;
    }

    return data;
}

async function processExistingEdenLiveAnswer(roomId) {
    const answerRow = await getExistingEdenLiveAnswer(roomId);

    if (
        !answerRow ||
        !answerRow.payload ||
        !edenLivePeerConnection
    ) {
        console.log("EDEN LIVE: No existing answer found.");
        return false;
    }

    if (
        edenLivePeerConnection.signalingState !==
        "have-local-offer"
    ) {
        console.log(
            "EDEN LIVE: Peer is not waiting for an answer."
        );
        return false;
    }

    try {
        await edenLivePeerConnection.setRemoteDescription(
            new RTCSessionDescription(answerRow.payload)
        );

        console.log(
            "EDEN LIVE: Existing answer applied."
        );

        await processExistingEdenLiveIceCandidates(roomId);

        return true;
    } catch (error) {
        console.error(
            "EDEN LIVE EXISTING ANSWER ERROR:",
            error
        );

        return false;
    }
}

window.getExistingEdenLiveAnswer =
    getExistingEdenLiveAnswer;

window.processExistingEdenLiveAnswer =
    processExistingEdenLiveAnswer;

async function waitForEdenLiveAnswer(roomId, attempts = 10) {
    for (let i = 0; i < attempts; i++) {
        const applied = await processExistingEdenLiveAnswer(roomId);

        if (applied) {
            console.log("EDEN LIVE: Answer received by polling.");
            return true;
        }

        await new Promise(resolve => setTimeout(resolve, 1000));
    }

    console.log("EDEN LIVE: Answer polling timed out.");
    return false;
}

window.waitForEdenLiveAnswer = waitForEdenLiveAnswer;

function startEdenLiveAnswerWatcher(roomId) {
    if (window.edenLiveAnswerWatcher) {
        clearInterval(window.edenLiveAnswerWatcher);
    }

    window.edenLiveAnswerWatcher = setInterval(async () => {
        if (
            edenLivePeerConnection &&
            edenLivePeerConnection.signalingState === "have-local-offer"
        ) {
            await processExistingEdenLiveAnswer(roomId);
        }
    }, 1000);

    console.log("EDEN LIVE: Answer watcher started.");
}

window.startEdenLiveAnswerWatcher = startEdenLiveAnswerWatcher;

async function processExistingEdenLiveIceCandidates(roomId) {
    if (!edenLivePeerConnection) {
        return;
    }

    if (!edenLivePeerConnection.remoteDescription) {
        console.log("EDEN LIVE: Remote description not ready for ICE.");
        return;
    }

    const { data, error } = await supabase
        .from("live_signaling")
        .select("payload")
        .eq("room_id", roomId)
        .eq("message_type", "ice-candidate")
        .order("created_at", { ascending: true });

    if (error) {
        console.error(
            "EDEN LIVE EXISTING ICE LOOKUP ERROR:",
            error
        );
        return;
    }

    if (!data?.length) {
        console.log("EDEN LIVE: No existing ICE candidates found.");
        return;
    }

    for (const row of data) {
        if (!row?.payload) {
            continue;
        }

        try {
            await edenLivePeerConnection.addIceCandidate(
                new RTCIceCandidate(row.payload)
            );

            console.log(
                "EDEN LIVE: Existing ICE candidate added."
            );
        } catch (error) {
            console.warn(
                "EDEN LIVE EXISTING ICE CANDIDATE SKIPPED:",
                error
            );
        }
    }
}

window.processExistingEdenLiveIceCandidates =
    processExistingEdenLiveIceCandidates;

function setEdenLiveFullscreen(enabled) {
    const player = document.getElementById("fan-vault-live-player");

    if (!player) {
        return;
    }

    player.classList.toggle(
        "eden-live-fullscreen",
        Boolean(enabled)
    );

    document.body.classList.toggle(
        "eden-live-body",
        Boolean(enabled)
    );
}

window.setEdenLiveFullscreen = setEdenLiveFullscreen;

/* ================= EDEN LIVE COMMENTS ================= */

let edenLiveCommentsChannel = null;

async function loadEdenLiveComments(roomId) {
    if (!roomId) return;

    const { data, error } = await supabase
        .from("live_comments")
        .select("*")
        .eq("room_id", roomId)
        .order("created_at", { ascending: true });

    if (error) {
        console.error("EDEN LIVE COMMENTS LOAD ERROR:", error);
        return;
    }

    const container = document.getElementById("eden-live-comments");

    if (container) {
        container.innerHTML = "";
    }

    (data || []).forEach(comment => {
        renderEdenLiveComment(comment);
    });
}

async function subscribeEdenLiveComments(roomId) {
    if (!roomId) return;

    if (edenLiveCommentsChannel) {
        await supabase.removeChannel(edenLiveCommentsChannel);
        edenLiveCommentsChannel = null;
    }

    edenLiveCommentsChannel = supabase
        .channel(`eden-live-comments-${roomId}`)
        .on(
            "postgres_changes",
            {
                event: "INSERT",
                schema: "public",
                table: "live_comments",
                filter: `room_id=eq.${roomId}`
            },
            payload => {
                console.log(
                    "EDEN LIVE COMMENT:",
                    payload.new
                );

                renderEdenLiveComment(payload.new);
            }
        )
        .subscribe(status => {
            console.log(
                "EDEN LIVE COMMENTS STATUS:",
                status
            );
        });

    window.edenLiveCommentsChannel =
        edenLiveCommentsChannel;
}

window.loadEdenLiveComments = loadEdenLiveComments;
window.subscribeEdenLiveComments =
    subscribeEdenLiveComments;

async function sendEdenLiveComment(event) {
    event.preventDefault();

    const input = document.getElementById(
        "eden-live-comment-input"
    );

    const text = input?.value.trim();

    if (!text) return;

    const roomId =
        window.edenLiveCurrentRoomId ||
        window.edenLiveState?.roomId;

    if (!roomId) {
        console.error("EDEN LIVE COMMENT: No room ID.");
        return;
    }

    const {
        data: { user }
    } = await supabase.auth.getUser();

    if (!user) {
        console.error(
            "EDEN LIVE COMMENT: User not authenticated."
        );
        return;
    }

    const displayName =
        user.user_metadata?.display_name ||
        user.user_metadata?.full_name ||
        user.email?.split("@")[0] ||
        "Fan";

    const { data, error } = await supabase
        .from("live_comments")
        .insert({
            room_id: roomId,
            user_id: user.id,
            display_name: displayName,
            comment_text: text
        })
        .select()
        .single();

    if (error) {
        console.error(
            "EDEN LIVE COMMENT SEND ERROR:",
            error
        );
        return;
    }

    input.value = "";

    renderEdenLiveComment(data);
}

function renderEdenLiveComment(comment) {
    const container = document.getElementById("eden-live-comments");

    if (!container || !comment) return;

    const item = document.createElement("div");
    item.className = "eden-live-comment" + (comment.parent_id ? " reply" : "");
    item.dataset.commentId = comment.id;

    const name = document.createElement("strong");
    name.textContent = comment.display_name || "User";

    const text = document.createElement("span");
    text.textContent = comment.comment_text || "";

    item.appendChild(name);
    item.appendChild(text);

    if (!comment.parent_id && window.edenLiveIsArtist) {
        const actions = document.createElement("div");
        actions.className = "eden-live-comment-actions";

        const replyButton = document.createElement("button");
        replyButton.type = "button";
        replyButton.className = "eden-live-reply-btn";
        replyButton.textContent = "Reply";
        replyButton.onclick = () => {
            const reply = prompt("Reply to this comment:");
            if (reply) {
                replyToEdenLiveComment(comment.id, reply);
            }
        };

        actions.appendChild(replyButton);
        item.appendChild(actions);
    }

    container.appendChild(item);
    container.scrollTop = container.scrollHeight;
}

window.sendEdenLiveComment =
    sendEdenLiveComment;

window.renderEdenLiveComment =
    renderEdenLiveComment;

async function replyToEdenLiveComment(parentId, text) {
    if (!parentId || !text?.trim()) return;

    const roomId =
        window.edenLiveCurrentRoomId ||
        window.edenLiveState?.roomId;

    if (!roomId) return;

    const {
        data: { user }
    } = await supabase.auth.getUser();

    if (!user) return;

    const displayName =
        user.user_metadata?.display_name ||
        user.user_metadata?.full_name ||
        user.email?.split("@")[0] ||
        "Eden";

    const { data, error } = await supabase
        .from("live_comments")
        .insert({
            room_id: roomId,
            user_id: user.id,
            parent_id: parentId,
            display_name: displayName,
            comment_text: text.trim()
        })
        .select()
        .single();

    if (error) {
        console.error(
            "EDEN LIVE REPLY ERROR:",
            error
        );
        return;
    }

    renderEdenLiveComment(data);
}

window.replyToEdenLiveComment =
    replyToEdenLiveComment;

async function endEdenLive() {
    if (!window.edenLiveIsArtist) return;

    const roomId =
        window.edenLiveCurrentRoomId ||
        edenLiveState?.roomId;

    if (!roomId) return;

    const confirmed = confirm(
        "End this live session for everyone?"
    );

    if (!confirmed) return;

    const endedAt = new Date().toISOString();

    try {
        await supabase
            .from("live_signaling")
            .insert({
                room_id: roomId,
                message_type: "live-ended",
                payload: { endedAt }
            });

        edenLiveState = {
            ...edenLiveState,
            active: false,
            roomId,
            endedAt
        };

        await publishEdenLivePresence();

        if (edenLivePeerConnection) {
            edenLivePeerConnection.close();
            edenLivePeerConnection = null;
        }

        if (window.edenLiveAnswerChannel) {
            await supabase.removeChannel(window.edenLiveAnswerChannel);
            window.edenLiveAnswerChannel = null;
        }

        if (window.edenLiveBroadcasterIceChannel) {
            await supabase.removeChannel(window.edenLiveBroadcasterIceChannel);
            window.edenLiveBroadcasterIceChannel = null;
        }

        if (edenLiveSignalingChannel) {
            await supabase.removeChannel(edenLiveSignalingChannel);
            edenLiveSignalingChannel = null;
        }

        if (edenLiveCommentsChannel) {
            await supabase.removeChannel(edenLiveCommentsChannel);
            edenLiveCommentsChannel = null;
        }

        stopAppLivePreview();
        setEdenLiveFullscreen(false);

        document.body.classList.remove(
            "eden-live-active",
            "eden-live-artist",
            "eden-live-fan"
        );

        window.edenLiveCurrentRoomId = null;
        edenLiveRoomId = null;
        window.edenLiveIsArtist = false;

        edenLiveState = {
            ...edenLiveState,
            active: false,
            roomId: null
        };

        updateEdenFanLiveStatus();

        const message = document.getElementById("fan-vault-live-save-message");
        if (message) {
            message.textContent = "Live session ended. Eden Music is now offline.";
        }

        console.log("EDEN LIVE ENDED:", roomId);
    } catch (error) {
        console.error("EDEN LIVE END ERROR:", error);

        const message = document.getElementById("fan-vault-live-save-message");
        if (message) {
            message.textContent = "Unable to end the live session completely.";
        }
    }
}

async function exitEdenLive() {
    window.edenLiveIsArtist = false;
    const peerConnection =
        window.edenFanLivePeerConnection;

    if (peerConnection) {
        peerConnection.close();
    }

    if (window.edenFanLiveSignalingChannel) {
        await supabase.removeChannel(
            window.edenFanLiveSignalingChannel
        );
    }

    if (window.edenFanLiveIceChannel) {
        await supabase.removeChannel(
            window.edenFanLiveIceChannel
        );
    }

    const video = document.getElementById(
        "fan-vault-live-video"
    );

    if (video) {
        video.pause();
        video.srcObject = null;
        video.style.display = "none";
    }

    document.body.classList.remove(
        "eden-live-active"
    );

    document.body.classList.remove(
        "eden-live-artist",
        "eden-live-fan"
    );

    if (edenLiveCommentsChannel) {
        await supabase.removeChannel(edenLiveCommentsChannel);
        edenLiveCommentsChannel = null;
    }

    
    setEdenLiveFullscreen(false);

    window.edenFanLivePeerConnection = null;
    window.edenFanLiveSignalingChannel = null;
    window.edenFanLiveIceChannel = null;
    window.edenLiveCurrentRoomId = null;
    edenLiveRoomId = null;
    edenLiveState = {
        ...edenLiveState,
        active: false,
        roomId: null
    };

    console.log("EDEN FAN EXITED LIVE");
}

window.endEdenLive = endEdenLive;
window.exitEdenLive = exitEdenLive;

async function updateFanVaultEntryButton() {
    const button = document.querySelector(
        '#fan-vault-entry-label'
    );

    if (!button) return;

    const {
        data: { session }
    } = await supabase.auth.getSession();

    if (!session?.user) {
        button.textContent = "Enter Vault";
        return;
    }

    const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("user_id", session.user.id)
        .maybeSingle();

    if (profile?.role === "fan") {
        button.textContent = "Enter Vault";
    } else {
        button.textContent = "Fan Vault";
    }
}

window.updateFanVaultEntryButton =
    updateFanVaultEntryButton;

onEdenAuthStateChange(() => {
    setTimeout(
        updateFanVaultEntryButton,
        0
    );
});

document.addEventListener(
    "DOMContentLoaded",
    () => {
        updateFanVaultEntryButton();
    }
);

async function loadHomeUpcomingShows() {
    const container =
        document.getElementById("home-upcoming-events");

    if (!container) return;

    let { data, error } = await supabase
        .from("upcoming_events")
        .select("id, title, description, event_date, broadcast_live")
        .gte("event_date", new Date().toISOString())
        .order("event_date", { ascending: true })
        .limit(3);

    if (error) {
        console.error(
            "EDEN HOME UPCOMING SHOWS ERROR:",
            error
        );

        container.innerHTML =
            '<p class="dashboard-empty">Unable to load upcoming shows.</p>';

        return;
    }

    data = (data || []).filter(event => {
        if (!event.broadcast_live) return true;

        const eventTime = new Date(event.event_date).getTime();
        const now = Date.now();

        return eventTime > now &&
            eventTime - now <= 24 * 60 * 60 * 1000;
    });

    if (!data?.length) {
        container.innerHTML =
            '<p class="dashboard-empty">No upcoming shows yet.</p>';

        return;
    }

    container.innerHTML = data.map(event => {
        const date = new Date(event.event_date);

        return `
            <div class="concert-card">
                <div class="concert-date">
                    <strong>${date.getDate()}</strong>
                    <span>${date.toLocaleString("en-US", {
                        month: "short"
                    }).toUpperCase()}</span>
                </div>

                <div class="concert-info">
                    <span>Upcoming Event</span>
                    <h3>${event.title || "Eden Live Event"}</h3>
                    <p>${event.description || "Eden Music Live"} • ${
                        date.toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit"
                        })
                    }</p>
                </div>

                <div class="concert-status">
                    Coming soon
                </div>
            </div>
        `;
    }).join("");
}

window.loadHomeUpcomingShows =
    loadHomeUpcomingShows;

document.addEventListener(
    "DOMContentLoaded",
    () => {
        loadHomeUpcomingShows();
    }
);

function openFanVaultUpcomingEvents() {
    const section =
        document.getElementById(
            "fan-vault-upcoming-events"
        );

    if (!section) {
        console.error(
            "EDEN UPCOMING EVENTS: Section not found."
        );
        return;
    }

    closeProfileScreen();
    closeFanAccountScreen();

    const fanVaultScreen =
        document.getElementById("fan-vault-screen");

    if (fanVaultScreen) {
        fanVaultScreen.classList.add("active");
        fanVaultScreen.style.display = "block";
    }

    section.scrollIntoView({
        behavior: "smooth",
        block: "start"
    });

    loadFanVaultUpcomingEvents();
}

window.openFanVaultUpcomingEvents =
    openFanVaultUpcomingEvents;


async function loadHomeEdenUpdates() {
    const container =
        document.getElementById("home-eden-updates");

    if (!container) return;

    const { data, error } = await supabase
        .from("song")
        .select("id, title, artist")
        .limit(3);

    if (error) {
        console.error(
            "EDEN HOME UPDATES ERROR:",
            error
        );

        container.innerHTML = `
            <div class="update-icon">✨</div>
            <div>
                <span class="eyebrow">EDEN UPDATES</span>
                <h3>Stay connected</h3>
                <p>Updates are temporarily unavailable.</p>
            </div>
        `;

        return;
    }

    if (!data?.length) {
        container.innerHTML = `
            <div class="update-icon">✨</div>
            <div>
                <span class="eyebrow">EDEN UPDATES</span>
                <h3>Stay connected</h3>
                <p>New music and Eden Music updates will appear here.</p>
            </div>
        `;

        return;
    }

    const latest = data[0];

    container.innerHTML = `
        <div class="update-icon">✨</div>
        <div>
            <span class="eyebrow">EDEN UPDATES</span>
            <h3>New release: ${latest.title}</h3>
            <p>
                ${latest.artist || "Eden"} has new music available.
            </p>
        </div>
    `;
}

window.loadHomeEdenUpdates =
    loadHomeEdenUpdates;

document.addEventListener(
    "DOMContentLoaded",
    () => {
        loadHomeEdenUpdates();
    }
);

async function restoreDeveloperDashboard() {
    const client = supabase;
    const { data: { session }, error } = await client.auth.getSession();
    if (error || client !== supabase || !session?.user) {
        if (client === supabase) await checkDeveloperSession(null);
        return false;
    }
    return await checkDeveloperSession(session);
}

window.restoreDeveloperDashboard = restoreDeveloperDashboard;
async function openNotifications() {
    const screen = document.getElementById("notifications-screen");
    const list = document.getElementById("notifications-list");

    if (!screen) return;

    document.querySelectorAll(".profile-screen").forEach(section => {
        section.classList.remove("active");
        section.style.display = "none";
    });

    screen.classList.add("active");
    screen.style.display = "block";

    if (list) {
        await loadNotifications();
    }

    await updateNotificationAccountLabel();

    window.scrollTo(0, 0);
}

function closeNotifications() {
    const screen = document.getElementById("notifications-screen");

    if (screen) {
        screen.classList.remove("active");
        screen.style.display = "none";
    }

    const home = document.getElementById("home-screen");

    if (home) {
        home.classList.add("active");
        home.style.display = "block";
    }

    window.scrollTo(0, 0);
}

window.openNotifications = openNotifications;
window.closeNotifications = closeNotifications;


async function loadNotifications() {
    const list = document.getElementById("notifications-list");

    if (!list) return;

    list.innerHTML =
        '<p class="dashboard-empty">Loading notifications...</p>';

    const [
        { data: songs, error: songsError },
        { data: events, error: eventsError },
        { data: videos, error: videosError }
    ] = await Promise.all([
        supabase
            .from("song")
            .select("*")
            .order("title", { ascending: true }),

        supabase
            .from("upcoming_events")
            .select("*")
            .gte("event_date", new Date().toISOString())
            .order("event_date", { ascending: true })
            .limit(10),

        supabase
            .from("fun_vault_videos")
            .select("*")
            .limit(10)
    ]);

    if (songsError || eventsError || videosError) {
        console.error(
            "Notifications error:",
            songsError || eventsError || videosError
        );

        list.innerHTML =
            '<p class="dashboard-empty">Unable to load notifications.</p>';

        return;
    }

    const notifications = [];

    (songs || []).forEach(song => {
        notifications.push({
            type: "NEW MUSIC",
            songId: song.id,
            title: song.title || "New Eden Music release",
            description: `${song.artist || "Eden"} has new music available.`,
            date: null
        });
    });

    (events || []).forEach(event => {
        notifications.push({
            type: "LIVE EVENT",
            eventId: event.id,
            title: event.title || "Upcoming Eden live event",
            description:
                event.description ||
                "Eden has an upcoming live event.",
            date: event.event_date
        });
    });

    (videos || []).forEach(video => {
        notifications.push({
            type: "FUN VAULT",
            videoId: video.id,
            title: video.title || "New Fun Vault video",
            description:
                video.description ||
                "A new exclusive video is available in the Fun Vault.",
            date: video.created_at
        });
    });

    if (!notifications.length) {
        list.innerHTML = `
            <div class="profile-section">
                <span class="eyebrow">NOTIFICATIONS</span>
                <h3>No new notifications</h3>
                <p>You're all caught up.</p>
            </div>
        `;
        return;
    }

    list.innerHTML = notifications.map(notification => {
        const dateText = notification.date
            ? new Date(notification.date).toLocaleString()
            : "";

        const notificationId =
            notification.songId ||
            notification.eventId ||
            notification.videoId ||
            "";

        return `
            <div class="profile-section notification-card"
                 onclick="openNotificationTarget('${notification.type}', '${notificationId}')">
                <span class="eyebrow">${notification.type}</span>
                <h3>${notification.title}</h3>
                <p>${notification.description}</p>
                ${dateText ? `<small>${dateText}</small>` : ""}
            </div>
        `;
    }).join("");

}


async function updateNotificationAccountLabel() {
    const label = document.getElementById("notifications-account-label");

    if (!label) return;

    const { data: { session } } = await supabase.auth.getSession();

    if (!session?.user) {
        label.textContent = "Guest";
        return;
    }

    const { data: profile } = await supabase
        .from("profiles")
        .select("display_name, role")
        .eq("user_id", session.user.id)
        .maybeSingle();

    if (!profile) {
        label.textContent = session.user.email || "Account";
        return;
    }

    if (profile.role === "fan") {
        label.textContent =
            `Signed in as ${profile.display_name || "Fan"}`;
        return;
    }

    if (profile.role === "artist" || profile.role === "developer") {
        label.textContent = "Artist account • " + (profile.display_name || "Eden");
        return;
    }

    label.textContent =
        `Signed in as ${profile.display_name || "Account"}`;
}

async function openNotificationTarget(type, id) {
    if (!type || !id) return;

    if (type === "NEW MUSIC") {
        openMusicScreen();
        requestAnimationFrame(() => playSong(id));
        return;
    }

    if (type === "LIVE EVENT") {
        closeNotifications();
        openFanVault();
        return;
    }

    if (type === "FUN VAULT") {
        closeNotifications();
        await openFanVault();

        requestAnimationFrame(() => {
            const target = document.getElementById(`fun-vault-video-`);
            if (target) {
                target.scrollIntoView({ behavior: "smooth", block: "center" });
            }
        });

        return;
    }
}

window.openNotificationTarget = openNotificationTarget;

function openHomeScreen() {
    document.querySelectorAll(".profile-screen").forEach(screen => {
        screen.classList.remove("active");
        screen.style.display = "none";
    });

    const musicScreen = document.getElementById("music-screen");
    if (musicScreen) {
        musicScreen.classList.remove("active");
    }

    document.body.classList.remove("music-open");

    window.scrollTo({
        top: 0,
        behavior: "smooth"
    });
}

window.openHomeScreen = openHomeScreen;


/* ================= GLOBAL BOTTOM NAVIGATION ================= */

function closeAllAppScreens() {
    document.querySelectorAll(".profile-screen").forEach(screen => {
        screen.classList.remove("active");
        screen.style.display = "none";
    });

    const musicScreen = document.getElementById("music-screen");

    if (musicScreen) {
        musicScreen.classList.remove("active");
        musicScreen.style.display = "";
    }

    document.body.classList.remove("music-open");
}

function setActiveBottomNav(tab) {
    document.querySelectorAll(".bottom-nav .nav-item").forEach(button => {
        button.classList.remove("active");
    });

    const buttons = document.querySelectorAll(".bottom-nav .nav-item");

    const indexMap = {
        home: 0,
        music: 1,
        vault: 2,
        profile: 3
    };

    const index = indexMap[tab];

    if (index !== undefined && buttons[index]) {
        buttons[index].classList.add("active");
    }
}

function navigateHome() {
    closeAllAppScreens();
    setActiveBottomNav("home");

    window.scrollTo({
        top: 0,
        behavior: "smooth"
    });
}

function navigateMusic() {
    closeAllAppScreens();
    setActiveBottomNav("music");

    openMusicScreen();
}

function navigateVault() {
    closeAllAppScreens();
    setActiveBottomNav("vault");

    openFanAccountScreen();
}

function navigateProfile() {
    closeAllAppScreens();
    setActiveBottomNav("profile");

    const profileScreen = document.getElementById("profile-screen");
    if (profileScreen) {
        profileScreen.style.display = "block";
    }

    openProfileScreen();
}

window.closeAllAppScreens = closeAllAppScreens;
window.setActiveBottomNav = setActiveBottomNav;
window.navigateHome = navigateHome;
window.navigateMusic = navigateMusic;
window.navigateVault = navigateVault;
window.navigateProfile = navigateProfile;

/* ================= HOME REEL TIKTOK VIEWER ================= */

function openTikTokReel(video) {
    if (!supabase.auth.getSession) return;

    supabase.auth.getSession().then(({ data }) => {
        if (!data?.session?.user) {
            const count = getEdenGuestVideoCount();

            if (count >= 5) {
                alert("Guest limit reached. Create a Fan Account to keep watching.");
                return;
            }

            incrementEdenGuestVideoCount();
        }
    });


    window.currentTikTokReelVideo = video;

    const viewer = document.getElementById("tiktok-reel-viewer");
    const viewerVideo = document.getElementById("tiktok-reel-video");
    viewer.classList.remove("tiktok-reel-changing");
    void viewer.offsetWidth;
    const title = document.getElementById("tiktok-reel-title");
    const description = document.getElementById("tiktok-reel-description");
    const card = video?.closest(".reel-card");
    const likeButton = document.getElementById("tiktok-reel-like");
    const commentButton = document.getElementById("tiktok-reel-comment");
    const shareButton = document.getElementById("tiktok-reel-share");
    const videoId = card?.id?.replace(/^fun-vault-video-/, "");

    if (!viewer || !viewerVideo || !video) return;

    if (likeButton && videoId) {
        likeButton.onclick = () => toggleFunVaultLike(videoId);
    }

    if (commentButton && videoId) {
        commentButton.onclick = () => showFunVaultComments(videoId);
    }

    if (shareButton && videoId) {
        shareButton.onclick = () => shareFunVaultVideo(videoId);
    }

    viewer.classList.add("active");
    viewer.classList.add("tiktok-reel-changing");

    const reelSource = video.currentSrc || video.src || video.querySelector("source")?.src;

    if (!reelSource) {
        console.error("EDEN HOME REEL: No video source found.");
        return;
    }

    viewerVideo.pause();
    viewerVideo.removeAttribute("src");
    viewerVideo.load();
    viewerVideo.src = reelSource;
    viewerVideo.load();
    viewerVideo.currentTime = 0;
    viewerVideo.muted = window.tiktokReelMuted || false;

    if (tiktokMuteButton) {
        tiktokMuteButton.textContent = viewerVideo.muted ? "🔇" : "🔊";
    }

    if (title) {
        title.textContent = card?.querySelector(".reel-overlay h3")?.textContent || "";
    }

    if (description) {
        description.textContent = card?.querySelector(".reel-overlay p")?.textContent || "";
    }

    viewerVideo.onended = () => {
        const videos = Array.from(document.querySelectorAll("#public-reels-container .public-reel-video"));
        const currentIndex = videos.indexOf(window.currentTikTokReelVideo);
        const nextVideo = videos[currentIndex + 1];

        if (nextVideo) {
            openTikTokReel(nextVideo);
        } else {
            closeTikTokReel();
        }
    };

    viewer.classList.remove("tiktok-reel-changing");
    viewerVideo.play().catch(() => {});
    document.body.style.overflow = "hidden";
}

function closeTikTokReel() {
    const viewer = document.getElementById("tiktok-reel-viewer");
    const video = document.getElementById("tiktok-reel-video");

    if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
        video.onended = null;
    }

    if (viewer) {
        viewer.classList.remove("active");
    }

    window.currentTikTokReelVideo = null;
    const temporaryCardId = viewer?.dataset.searchTemporaryCard;
    if (temporaryCardId) {
        document.getElementById(temporaryCardId)?.remove();
        delete viewer.dataset.searchTemporaryCard;
    }
    document.body.style.overflow = "";
}

function setupHomeTikTokReelViewer() {
    const container = document.getElementById("public-reels-container");
    const fanVaultContainer = document.getElementById("fan-vault-videos");

    if (!container || container.dataset.tiktokBound === "true") return;

    container.dataset.tiktokBound = "true";

    container.addEventListener("click", event => {
        const video = event.target.closest(".public-reel-video");
        if (!video) return;
        event.preventDefault();
        openTikTokReel(video);
    });

    if (fanVaultContainer) {
        fanVaultContainer.addEventListener("click", event => {
            const video = event.target.closest(".public-reel-video");
            if (!video) return;
            event.preventDefault();
            openTikTokReel(video);
        });
    }
}

const tiktokMuteButton = document.getElementById("tiktok-reel-mute");

if (tiktokMuteButton) {
    tiktokMuteButton.onclick = () => {
        const video = document.getElementById("tiktok-reel-video");

        if (!video) return;

        video.muted = !video.muted;
        window.tiktokReelMuted = video.muted;
        tiktokMuteButton.textContent = video.muted ? "🔇" : "🔊";
    };
}

window.openTikTokReel = openTikTokReel;
window.closeTikTokReel = closeTikTokReel;
window.setupHomeTikTokReelViewer = setupHomeTikTokReelViewer;

/* ================= TIKTOK VIEWER DOUBLE-TAP LIKE ================= */

const tiktokReelVideo = document.getElementById("tiktok-reel-video");

if (tiktokReelVideo) {
    let lastTikTokTap = 0;

    tiktokReelVideo.addEventListener("touchend", () => {
        const now = Date.now();

        if (now - lastTikTokTap < 300) {
            const likeButton = document.getElementById("tiktok-reel-like");

            if (likeButton) likeButton.click();
        }

        lastTikTokTap = now;
    });
}

/* ================= TIKTOK VIEWER SWIPE ================= */

let tiktokTouchStartY = 0;
let tiktokTouchEndY = 0;

function setupTikTokSwipe() {
    const viewer = document.getElementById("tiktok-reel-viewer");

    if (!viewer || viewer.dataset.swipeBound === "true") return;

    viewer.dataset.swipeBound = "true";

    viewer.addEventListener("touchstart", event => {
        tiktokTouchStartY = event.touches[0].clientY;
    }, { passive: true });

    viewer.addEventListener("touchend", event => {
        tiktokTouchEndY = event.changedTouches[0].clientY;

        const distance = tiktokTouchStartY - tiktokTouchEndY;

        if (Math.abs(distance) < 80) return;

        const videos = Array.from(
            document.querySelectorAll("#public-reels-container .public-reel-video")
        );

        const currentIndex = videos.indexOf(window.currentTikTokReelVideo);

        if (currentIndex === -1) return;

        if (distance > 0) {
            const nextVideo = videos[currentIndex + 1];
            if (nextVideo) openTikTokReel(nextVideo);
        } else {
            const previousVideo = videos[currentIndex - 1];
            if (previousVideo) openTikTokReel(previousVideo);
        }
    }, { passive: true });
}

window.setupTikTokSwipe = setupTikTokSwipe;
setupTikTokSwipe();


/* ================= TIKTOK VIEWER KEYBOARD CONTROLS ================= */

document.addEventListener("keydown", event => {
    const viewer = document.getElementById("tiktok-reel-viewer");
    const video = document.getElementById("tiktok-reel-video");

    if (!viewer?.classList.contains("active") || !video) return;

    const videos = Array.from(document.querySelectorAll("#public-reels-container .public-reel-video"));

    const currentVideo = window.currentTikTokReelVideo;
    const currentIndex = videos.indexOf(currentVideo);

    if (event.key === "Escape") {
        closeTikTokReel();
        return;
    }

    if (event.key === " ") {
        event.preventDefault();

        if (video.paused) {
            video.play().catch(() => {});
        } else {
            video.pause();
        }

        return;
    }

    if (event.key === "ArrowDown") {
        event.preventDefault();

        const nextVideo = videos[currentIndex + 1];

        if (nextVideo) {
            openTikTokReel(nextVideo);
        }

        return;
    }

    if (event.key === "ArrowUp") {
        event.preventDefault();

        const previousVideo = videos[currentIndex - 1];

        if (previousVideo) {
            openTikTokReel(previousVideo);
        }
    }
});


/* ================= TIKTOK VIEWER TAP TO PLAY ================= */

const tiktokTapVideo = document.getElementById("tiktok-reel-video");

if (tiktokTapVideo) {
    tiktokTapVideo.addEventListener("click", () => {
        if (tiktokTapVideo.paused) {
            tiktokTapVideo.play().catch(() => {});
        } else {
            tiktokTapVideo.pause();
        }
    });
}


async function checkEdenCloudStorage() {
    try {
        const { data, error } = await supabase.storage
            .from(EDEN_APP_ASSETS.bucket)
            .list("", {
                limit: 1,
                offset: 0
            });

        if (error) {
            console.error("EDEN CLOUD STORAGE ERROR:", error);
            return false;
        }

        console.log(
            "EDEN CLOUD STORAGE READY:",
            EDEN_APP_ASSETS.bucket
        );

        console.log(
            "EDEN CLOUD STORAGE TARGET:",
            `${EDEN_APP_ASSETS.minimumCloudStorageGB} GB`
        );

        return Array.isArray(data);
    } catch (error) {
        console.error("EDEN CLOUD STORAGE ERROR:", error);
        return false;
    }
}

window.checkEdenCloudStorage = checkEdenCloudStorage;

document.addEventListener("DOMContentLoaded", () => {
    checkEdenCloudStorage();
});

function getEdenOnlineConfig() {
    return {
        onlineOnly: EDEN_APP_ASSETS.onlineOnly,
        cloudStorageTargetGB:
            EDEN_APP_ASSETS.minimumCloudStorageGB,
        storageBucket:
            EDEN_APP_ASSETS.bucket
    };
}

window.getEdenOnlineConfig = getEdenOnlineConfig;

function getEdenLauncherAssetPath(fileName) {
    if (!fileName) return null;

    return `${EDEN_APP_ASSETS.launcherIconFolder}/${fileName}`;
}

window.getEdenLauncherAssetPath = getEdenLauncherAssetPath;

async function uploadEdenAppAsset(file) {
    if (!file) return null;

    const path = getEdenLauncherAssetPath(file.name);

    const { data, error } = await supabase.storage
        .from(EDEN_APP_ASSETS.bucket)
        .upload(path, file, {
            upsert: true,
            cacheControl: "3600"
        });

    if (error) {
        console.error("EDEN APP ASSET UPLOAD ERROR:", error);
        return null;
    }

    console.log("EDEN APP ASSET UPLOADED:", data.path);

    const { data: publicData } = supabase.storage
        .from(EDEN_APP_ASSETS.bucket)
        .getPublicUrl(data.path);

    return publicData.publicUrl;
}

window.uploadEdenAppAsset = uploadEdenAppAsset;

function getEdenAppAssetUrl(fileName) {
    if (!fileName) return null;

    const path = getEdenLauncherAssetPath(fileName);

    const { data } = supabase.storage
        .from(EDEN_APP_ASSETS.bucket)
        .getPublicUrl(path);

    return data?.publicUrl || null;
}

window.getEdenAppAssetUrl = getEdenAppAssetUrl;

const EDEN_LAUNCHER_VERSION = "1.0.0";

window.EDEN_LAUNCHER_VERSION = EDEN_LAUNCHER_VERSION;

function getEdenLauncherConfig() {
    return {
        version: EDEN_LAUNCHER_VERSION,
        bucket: EDEN_APP_ASSETS.bucket,
        folder: EDEN_APP_ASSETS.launcherIconFolder
    };
}

window.getEdenLauncherConfig = getEdenLauncherConfig;

async function loadEdenAppConfig() {
    const { data, error } = await supabase
        .from("app_config")
        .select("*")
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();

    if (error) {
        console.error("EDEN APP CONFIG ERROR:", error);
        return null;
    }

    if (!data) {
        console.warn("EDEN APP CONFIG: No configuration found.");
        return null;
    }

    window.EDEN_REMOTE_APP_CONFIG = data;

    if (data.online_only === false) {
        console.warn("EDEN APP CONFIG: Remote online-only mode is disabled.");
    } else {
        console.log("EDEN APP CONFIG: Remote online-only mode is enabled.");
    }

    console.log("EDEN APP CONFIG LOADED:", data);

    return data;
}

window.loadEdenAppConfig = loadEdenAppConfig;

document.addEventListener("DOMContentLoaded", () => {
    loadEdenAppConfig();
});

function checkEdenLauncherUpdate() {
    const remote = window.EDEN_REMOTE_APP_CONFIG;

    if (!remote) return false;

    const localVersion = EDEN_LAUNCHER_VERSION;
    const remoteVersion = remote.launcher_version;

    if (!remoteVersion || remoteVersion === localVersion) {
        return false;
    }

    console.log(
        "EDEN LAUNCHER UPDATE AVAILABLE:",
        remoteVersion
    );

    return true;
}

window.checkEdenLauncherUpdate = checkEdenLauncherUpdate;

function checkEdenCloudStorageRequirement() {
    const remote = window.EDEN_REMOTE_APP_CONFIG;

    if (!remote) return false;

    const requiredGB = Number(
        remote.minimum_cloud_storage_gb
    );

    const requirementMet =
        requiredGB >= EDEN_APP_ASSETS.minimumCloudStorageGB;

    console.log(
        "EDEN CLOUD STORAGE REQUIREMENT:",
        requirementMet
    );

    return requirementMet;
}

window.checkEdenCloudStorageRequirement =
    checkEdenCloudStorageRequirement;

async function updateEdenAppConfig(updates) {
    if (!updates || typeof updates !== "object") {
        return null;
    }

    const { data: current, error: readError } = await supabase
        .from("app_config")
        .select("id")
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();

    if (readError || !current) {
        console.error(
            "EDEN APP CONFIG READ ERROR:",
            readError
        );
        return null;
    }

    const { data, error } = await supabase
        .from("app_config")
        .update(updates)
        .eq("id", current.id)
        .select()
        .single();

    if (error) {
        console.error(
            "EDEN APP CONFIG UPDATE ERROR:",
            error
        );
        return null;
    }

    window.EDEN_REMOTE_APP_CONFIG = data;

    console.log(
        "EDEN APP CONFIG UPDATED:",
        data
    );

    return data;
}

window.updateEdenAppConfig = updateEdenAppConfig;

async function getEdenCloudStorageUsage() {
    try {
        const buckets = [
            EDEN_APP_ASSETS.bucket,
            "song",
            "fun-vault-videos",
            "profiles-avatars"
        ];

        let fileCount = 0;
        let totalBytes = 0;

        for (const bucket of buckets) {
            const { data, error } = await supabase.storage
                .from(bucket)
                .list("", { limit: 1000, offset: 0 });

            if (error) {
                console.error("EDEN CLOUD STORAGE USAGE ERROR:", bucket, error);
                continue;
            }

            const files = (data || []).filter(item => item.id);
            fileCount += files.length;

            totalBytes += files.reduce(
                (total, file) => total + Number(file.metadata?.size || 0),
                0
            );
        }

        const usage = {
            buckets,
            fileCount,
            totalBytes,
            totalMB: totalBytes / (1024 * 1024),
            totalGB: totalBytes / (1024 * 1024 * 1024),
            targetGB: EDEN_APP_ASSETS.minimumCloudStorageGB
        };

        console.log("EDEN CLOUD STORAGE USAGE:", usage);
        return usage;
    } catch (error) {
        console.error("EDEN CLOUD STORAGE USAGE ERROR:", error);
        return null;
    }
}

async function getEdenSystemStatus() {
    const storageReady =
        await checkEdenCloudStorage();

    const storageUsage =
        await getEdenCloudStorageUsage();

    const onlineConfig =
        getEdenOnlineConfig();

    const remoteConfig =
        window.EDEN_REMOTE_APP_CONFIG || null;

    const status = {
        online: navigator.onLine,
        storageReady,
        storageUsage,
        onlineConfig,
        remoteConfig
    };

    console.log(
        "EDEN SYSTEM STATUS:",
        status
    );

    return status;
}

window.getEdenSystemStatus = getEdenSystemStatus;

function updateEdenOnlineState() {
    const remoteOnlineOnly = window.EDEN_REMOTE_APP_CONFIG?.online_only !== false;
    const online = navigator.onLine;
    const appAvailable = online || !remoteOnlineOnly;

    const offlineGate = document.getElementById("eden-offline-gate");
    const app = document.querySelector(".app");

    if (offlineGate) {
        offlineGate.style.display = appAvailable ? "none" : "flex";
    }

    if (app) {
        app.style.display = appAvailable ? "" : "none";
    }

    document.body.classList.toggle(
        "eden-online",
        appAvailable
    );

    document.body.classList.toggle(
        "eden-offline",
        !appAvailable
    );

    window.edenIsOnline = online;
    window.edenOnlineOnly = remoteOnlineOnly;

    console.log(
        "EDEN ONLINE STATE:",
        appAvailable ? "ONLINE" : "OFFLINE"
    );
}

window.updateEdenOnlineState =
    updateEdenOnlineState;

window.addEventListener(
    "online",
    updateEdenOnlineState
);

window.addEventListener(
    "offline",
    updateEdenOnlineState
);

updateEdenOnlineState();

function updateEdenConnectionIndicator() {
    let indicator =
        document.getElementById("eden-connection-status");

    if (!indicator) {
        indicator = document.createElement("div");
        indicator.id = "eden-connection-status";

        document.body.appendChild(indicator);
    }

    if (navigator.onLine) {
        indicator.textContent = "Online";
        indicator.className = "eden-connection-online";
    } else {
        indicator.textContent = "Offline";
        indicator.className = "eden-connection-offline";
    }
}

window.updateEdenConnectionIndicator =
    updateEdenConnectionIndicator;

window.addEventListener(
    "online",
    updateEdenConnectionIndicator
);

window.addEventListener(
    "offline",
    updateEdenConnectionIndicator
);

document.addEventListener(
    "DOMContentLoaded",
    updateEdenConnectionIndicator
);

async function loadEdenLauncherIconConfig() {
    try {
        const response = await fetch(
            "./launcher-icon-update.json",
            {
                cache: "no-store"
            }
        );

        if (!response.ok) {
            throw new Error(
                `HTTP ${response.status}`
            );
        }

        const config = await response.json();

        window.EDEN_LAUNCHER_ICON_CONFIG =
            config;

        console.log(
            "EDEN LAUNCHER ICON CONFIG:",
            config
        );

        return config;
    } catch (error) {
        console.error(
            "EDEN LAUNCHER ICON CONFIG ERROR:",
            error
        );

        return null;
    }
}

window.loadEdenLauncherIconConfig =
    loadEdenLauncherIconConfig;

loadEdenLauncherIconConfig();

function getEdenLauncherIconPath(fileName = "ic_launcher.png") {
    const config =
        window.EDEN_LAUNCHER_ICON_CONFIG;

    if (!config) return null;

    const bucket =
        config.launcherIcon?.bucket ||
        EDEN_APP_ASSETS.bucket;

    const folder =
        config.launcherIcon?.folder ||
        EDEN_APP_ASSETS.launcherIconFolder;

    const file =
        config.launcherIcon?.file ||
        fileName;

    return `${folder}/${file}`;
}

window.getEdenLauncherIconPath =
    getEdenLauncherIconPath;

async function uploadEdenLauncherIcon(file, round = false) {
    if (!file) {
        console.error(
            "EDEN LAUNCHER ICON: No file selected."
        );
        return null;
    }

    const fileName = round
        ? "ic_launcher_round.png"
        : "ic_launcher.png";

    const path =
        `${EDEN_APP_ASSETS.launcherIconFolder}/${fileName}`;

    const { data, error } = await supabase.storage
        .from(EDEN_APP_ASSETS.bucket)
        .upload(path, file, {
            upsert: true,
            contentType: "image/png"
        });

    if (error) {
        console.error(
            "EDEN LAUNCHER ICON UPLOAD ERROR:",
            error
        );
        return null;
    }

    console.log(
        "EDEN LAUNCHER ICON UPLOADED:",
        data
    );

    return data;
}

window.uploadEdenLauncherIcon =
    uploadEdenLauncherIcon;

function setupEdenLauncherIconDeveloperControls() {
    const config = window.EDEN_LAUNCHER_ICON_CONFIG;

    if (!config) return;

    const existing =
        document.getElementById("eden-launcher-icon-controls");

    if (existing) return;

    const controls = document.createElement("section");
    controls.id = "eden-launcher-icon-controls";
    controls.style.display = "none";

    controls.innerHTML = `
        <h3>Launcher Icon</h3>

        <input
            id="eden-launcher-icon-file"
            type="file"
            accept="image/png"
        >

        <button
            id="eden-launcher-icon-upload"
            type="button"
        >
            Upload Launcher Icon
        </button>

        <input
            id="eden-launcher-icon-round-file"
            type="file"
            accept="image/png"
        >

        <button
            id="eden-launcher-icon-round-upload"
            type="button"
        >
            Upload Round Launcher Icon
        </button>

        <p id="eden-launcher-icon-status"></p>
    `;

    document.body.appendChild(controls);

    const uploadButton =
        document.getElementById(
            "eden-launcher-icon-upload"
        );

    const roundUploadButton =
        document.getElementById(
            "eden-launcher-icon-round-upload"
        );

    const status =
        document.getElementById(
            "eden-launcher-icon-status"
        );

    uploadButton?.addEventListener("click", async () => {
        const file =
            document.getElementById(
                "eden-launcher-icon-file"
            )?.files?.[0];

        status.textContent = "Uploading...";

        const result =
            await uploadEdenLauncherIcon(file, false);

        status.textContent =
            result
                ? "Launcher icon uploaded."
                : "Launcher icon upload failed.";
    });

    roundUploadButton?.addEventListener(
        "click",
        async () => {
            const file =
                document.getElementById(
                    "eden-launcher-icon-round-file"
                )?.files?.[0];

            status.textContent = "Uploading...";

            const result =
                await uploadEdenLauncherIcon(
                    file,
                    true
                );

            status.textContent =
                result
                    ? "Round launcher icon uploaded."
                    : "Round launcher icon upload failed.";
        }
    );

    window.edenLauncherIconControls =
        controls;
}

async function initializeEdenAppAssets() {
    await loadEdenLauncherIconConfig();

    setupEdenLauncherIconDeveloperControls();

    await getEdenCloudStorageUsage();

    updateEdenOnlineState();
    updateEdenConnectionIndicator();
}

window.initializeEdenAppAssets =
    initializeEdenAppAssets;

initializeEdenAppAssets();

async function createFanVaultEvent() {
    if (editingUpcomingEventId) {
        await updateUpcomingEvent(editingUpcomingEventId);
        return;
    }

    const title =
        document.getElementById("upcoming-event-title")?.value.trim();

    const description =
        document.getElementById("upcoming-event-description")?.value.trim();

    const scheduledAt =
        document.getElementById("upcoming-event-date")?.value;

    const broadcastLive =
        document.getElementById("upcoming-event-broadcast-live")?.checked || false;

    const imageFile =
        document.getElementById("upcoming-event-image")?.files?.[0];

    const price =
        Number(document.getElementById("upcoming-event-price")?.value || 0);

    const currency =
        document.getElementById("upcoming-event-currency")?.value.trim() || "KES";

    const isPreorder =
        document.getElementById("upcoming-event-is-preorder")?.checked || false;

    const isAvailable =
        document.getElementById("upcoming-event-is-available")?.checked ?? true;

    const stock =
        Number(document.getElementById("upcoming-event-stock")?.value || 0);

    const message =
        document.getElementById("fan-vault-event-save-message");

    if (!title || !scheduledAt) {
        if (message) {
            message.textContent = "Please enter a title and date/time.";
        }
        return;
    }

    if (Number.isNaN(price) || price < 0) {
        if (message) {
            message.textContent = "Please enter a valid event price.";
        }
        return;
    }

    if (Number.isNaN(stock) || stock < 0) {
        if (message) {
            message.textContent = "Please enter a valid stock amount.";
        }
        return;
    }

    let imageUrl = null;

    if (imageFile) {
        const safeName =
            imageFile.name.replace(/[^a-zA-Z0-9.-]/g, "_");

        const imagePath =
            "events/" + Date.now() + "_" + safeName;

        const { error: imageUploadError } = await supabase
            .storage
            .from("songs")
            .upload(imagePath, imageFile, {
                cacheControl: "3600",
                upsert: false
            });

        if (imageUploadError) {
            console.error(
                "EDEN EVENT IMAGE UPLOAD ERROR:",
                imageUploadError
            );

            if (message) {
                message.textContent =
                    "Could not upload event image.";
            }

            return;
        }

        const { data: imagePublicData } =
            supabase.storage
            .from("songs")
            .getPublicUrl(imagePath);

        imageUrl =
            imagePublicData?.publicUrl || null;
    }

    const { error } = await supabase
        .from("upcoming_events")
        .insert({
            title,
            description: description || null,
            event_date: new Date(scheduledAt).toISOString(),
            broadcast_live: broadcastLive,
            image_url: imageUrl,
            price,
            currency,
            is_preorder: isPreorder,
            is_available: isAvailable,
            stock
        });

    if (error) {
        console.error(
            "EDEN LIVE EVENT CREATE ERROR:",
            error
        );

        if (message) {
            message.textContent =
                "Could not create live event.";
        }

        return;
    }

    if (message) {
        message.textContent =
            "Live event created.";
    }

editingUpcomingEventId = null;

    document.getElementById("upcoming-event-title").value = "";
    document.getElementById("upcoming-event-description").value = "";
    document.getElementById("upcoming-event-date").value = "";
    document.getElementById("upcoming-event-broadcast-live").checked = false;
    document.getElementById("upcoming-event-title").value = "";
document.getElementById("upcoming-event-description").value = "";
document.getElementById("upcoming-event-date").value = "";
document.getElementById("upcoming-event-broadcast-live").checked = false;
document.getElementById("upcoming-event-image").value = "";
document.getElementById("upcoming-event-price").value = "";
document.getElementById("upcoming-event-currency").value = "KES";
document.getElementById("upcoming-event-is-preorder").checked = false;
document.getElementById("upcoming-event-is-available").checked = true;
document.getElementById("upcoming-event-stock").value = "0";
    document.getElementById("upcoming-event-price").value = "";
    document.getElementById("upcoming-event-currency").value = "KES";
    document.getElementById("upcoming-event-is-preorder").checked = false;
    document.getElementById("upcoming-event-is-available").checked = true;
    document.getElementById("upcoming-event-stock").value = "0";

    await loadFanVaultUpcomingEvents();
    await loadHomeUpcomingShows();
}
window.createFanVaultEvent = createFanVaultEvent;

async function saveFanAccountDetails() {
    const { data: { session } } = await supabase.auth.getSession();

    if (!session?.user) {
        return;
    }

    const displayName =
        document.getElementById("fan-display-name-input")?.value.trim();

    if (!displayName) {
        showMessage("Please enter a display name.");
        return;
    }

    const { error } = await supabase
        .from("profiles")
        .update({
            display_name: displayName
        })
        .eq("user_id", session.user.id);

    if (error) {
        console.error("Fan profile update error:", error);
        showMessage("Could not save account details.");
        return;
    }

    await loadFanAccount();
    showMessage("Account details saved.");
}

window.saveFanAccountDetails = saveFanAccountDetails;


window.getEdenCloudStorageUsage = getEdenCloudStorageUsage;

async function exitEdenArtistLive() {
    document.body.classList.remove("eden-live-body");
    document.body.classList.remove("eden-live-active");

    const overlay = document.getElementById("eden-artist-live-overlay");
    if (overlay) {
        overlay.style.display = "none";
    }

    console.log("EDEN ARTIST EXITED LIVE INTERFACE");
}

window.exitEdenArtistLive = exitEdenArtistLive;


async function linkSocialAccount() {
    const platform = document.getElementById("linked-social-platform")?.value;
    const accountUrl = document.getElementById("linked-social-account-url")?.value.trim();
    const username = document.getElementById("linked-social-account-username")?.value.trim() || null;

    if (!accountUrl) {
        showMessage("Enter the TikTok or Instagram profile URL.");
        return;
    }

    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        showMessage("You must be logged in.");
        return;
    }

    const { error } = await supabase
        .from("linked_social_accounts")
        .insert({
            user_id: user.id,
            platform,
            account_url: accountUrl,
            account_username: username
        });

    if (error) {
        console.error("Link social account error:", error);
        showMessage("Could not link account.");
        return;
    }

    document.getElementById("linked-social-account-url").value = "";
    document.getElementById("linked-social-account-username").value = "";

    showMessage(`${platform} account linked.`);
    await loadLinkedSocialAccounts();
}

async function loadLinkedSocialAccounts() {
    const container = document.getElementById("linked-social-accounts-list");
    if (!container) return;

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data, error } = await supabase
        .from("linked_social_accounts")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

    if (error) {
        console.error("Load linked social accounts error:", error);
        return;
    }

    container.innerHTML = data?.length
        ? data.map(account => `
            <div class="developer-release-card">
                <div>
                    <span class="eyebrow">${account.platform.toUpperCase()}</span>
                    <strong>${account.account_username || account.account_url}</strong>
                    <p>${account.account_url}</p>
                </div>
            </div>
        `).join("")
        : "<p>No linked accounts yet.</p>";
}

window.linkSocialAccount = linkSocialAccount;
window.loadLinkedSocialAccounts = loadLinkedSocialAccounts;

loadLinkedSocialAccounts();

/* ================= ARTIST DASHBOARD SECTION NAVIGATION ================= */

const developerDashboardSections = {
    songs: {
        id: "developer-dashboard-section-songs",
        title: "Song Management"
    },
    videos: {
        id: "developer-dashboard-section-videos",
        title: "Video Management"
    },
    linked: {
        id: "developer-dashboard-section-linked",
        title: "Linked Account Content"
    },
    live: {
        id: "developer-dashboard-section-live",
        title: "Live Event Management"
    },
    merch: {
        id: "developer-dashboard-section-merch",
        title: "Merchandise Management"
    },
    profile: {
        id: "developer-dashboard-section-profile",
        title: "Profile Editing"
    }
};

function openDeveloperDashboardSection(sectionName) {
    const section = developerDashboardSections[sectionName];
    if (!section) return;

    const menu = document.getElementById("developer-dashboard-menu");
    const header = document.getElementById("developer-dashboard-header");
    const back = document.getElementById("developer-dashboard-back");
    const title = document.getElementById("developer-dashboard-section-title");

    Object.values(developerDashboardSections).forEach(item => {
        const element = document.getElementById(item.id);
        if (element) element.classList.remove("active");
    });

    const target = document.getElementById(section.id);
    if (target) target.classList.add("active");

    if (menu) menu.style.display = "none";
    if (header) header.style.display = "none";
    if (back) back.style.display = "block";
    if (title) title.textContent = section.title;

    window.scrollTo({
        top: 0,
        behavior: "smooth"
    });
}

function closeDeveloperDashboardSection() {
    const menu = document.getElementById("developer-dashboard-menu");
    const header = document.getElementById("developer-dashboard-header");
    const back = document.getElementById("developer-dashboard-back");

    Object.values(developerDashboardSections).forEach(item => {
        const element = document.getElementById(item.id);
        if (element) element.classList.remove("active");
    });

    if (menu) menu.style.display = "";
    if (header) header.style.display = "";
    if (back) back.style.display = "none";

    window.scrollTo({
        top: 0,
        behavior: "smooth"
    });
}

window.openDeveloperDashboardSection = openDeveloperDashboardSection;
window.closeDeveloperDashboardSection = closeDeveloperDashboardSection;


async function loadFanVaultDashboardEvents() {
    const container =
        document.getElementById("fan-vault-dashboard-events");

    if (!container) return;

    const { data, error } =
        await supabase
            .from("upcoming_events")
            .select(
            "id, title, description, event_date, broadcast_live, image_url, price, currency, is_preorder, is_available, stock"
        )
        .gte("event_date", new Date().toISOString())
        .order("event_date", { ascending: true });

    if (error) {
        console.error(
            "EDEN DASHBOARD UPCOMING EVENTS ERROR:",
            error
        );

        container.innerHTML =
            '<p class="dashboard-empty">Unable to load upcoming events.</p>';

        return;
    }

    if (!data || data.length === 0) {
        container.innerHTML =
            '<p class="dashboard-empty">No upcoming events yet.</p>';

        return;
    }

    container.innerHTML =
        data.map(event => {
            const date =
                new Date(event.event_date);

            const price =
                Number(event.price || 0);

            const currency =
                event.currency || "KES";

            const purchaseStatus =
                event.is_available === false
                    ? "NOT AVAILABLE"
                    : event.is_preorder
                        ? "PRE-ORDER"
                        : "AVAILABLE";

            const imageHtml =
                event.image_url
                    ? `
                        <img
                            src="${event.image_url}"
                            alt="${event.title || "Event"}"
                            style="width:90px;height:90px;object-fit:cover;border-radius:12px;"
                        >
                    `
                    : "";

            return `
                <div class="dashboard-list-item">

                    ${imageHtml}

                    <div>
                        <strong>
                            ${event.title || "Untitled Event"}
                        </strong>

                        <p>
                            ${event.description || "No description."}
                        </p>

                        <small>
                            ${date.toLocaleString()}
                        </small>

                        <small>
                            ${event.broadcast_live
                                ? "🔴 LIVE BROADCAST"
                                : "📅 SCHEDULED"}
                        </small>

                        <small>
                            💰 ${currency} ${price.toFixed(2)}
                        </small>

                        <small>
                            📦 Stock: ${event.stock ?? 0}
                        </small>

                        <small>
                            🛒 ${purchaseStatus}
                        </small>
                    </div>

                    <button
                        type="button"
                        class="secondary-btn edit-upcoming-event-btn"
                        data-event-id="${event.id}"
                    >
                        ✏️ Edit
                    </button>

                    <button
                        type="button"
                        class="secondary-btn delete-upcoming-event-btn"
                        data-event-id="${event.id}"
                    >
                        🗑️ Delete
                    </button>

                </div>
            `;
        }).join("");
}
let editingUpcomingEventId = null;

async function editUpcomingEvent(eventId) {
    if (!eventId) return;

    editingUpcomingEventId = eventId;

    const eventButton = document.querySelector(
        '#fan-vault-event-controls button[onclick="createFanVaultEvent()"]'
    );

    if (eventButton) {
        eventButton.textContent = "📅 Save Event Changes";
    }

    const cancelButton = document.getElementById("cancel-upcoming-event-edit");
    if (cancelButton) cancelButton.style.display = "inline-block";

    const { data: event, error } = await supabase
        .from("upcoming_events")
        .select("id, title, description, event_date, broadcast_live, image_url, price, currency, is_preorder, is_available, stock")
        .eq("id", eventId)
        .single();

    if (error || !event) {
        console.error("EDEN EDIT UPCOMING EVENT ERROR:", error);
        return;
    }

    const titleInput =
        document.getElementById("upcoming-event-title");

    const descriptionInput =
        document.getElementById("upcoming-event-description");

    const dateInput =
        document.getElementById("upcoming-event-date");

    const broadcastInput =
        document.getElementById("upcoming-event-broadcast-live");

    const priceInput =
        document.getElementById("upcoming-event-price");

    const currencyInput =
        document.getElementById("upcoming-event-currency");

    const preorderInput =
        document.getElementById("upcoming-event-is-preorder");

    const availableInput =
        document.getElementById("upcoming-event-is-available");

    const stockInput =
        document.getElementById("upcoming-event-stock");

    const imageInput =
        document.getElementById("upcoming-event-image");

    if (titleInput) {
        titleInput.value = event.title || "";
    }

    if (descriptionInput) {
        descriptionInput.value = event.description || "";
    }

    if (dateInput && event.event_date) {
        const date = new Date(event.event_date);
        const offset = date.getTimezoneOffset();
        const localDate =
            new Date(date.getTime() - offset * 60000);

        dateInput.value =
            localDate.toISOString().slice(0, 16);
    }

    if (broadcastInput) {
        broadcastInput.checked =
            !!event.broadcast_live;
    }

    if (priceInput) {
        priceInput.value =
            event.price ?? 0;
    }

    if (currencyInput) {
        currencyInput.value =
            event.currency || "KES";
    }

    if (preorderInput) {
        preorderInput.checked =
            !!event.is_preorder;
    }

    if (availableInput) {
        availableInput.checked =
            event.is_available !== false;
    }

    if (stockInput) {
        stockInput.value =
            event.stock ?? 0;
    }

    if (imageInput) {
        imageInput.value = "";
    }

    const controls =
        document.getElementById("fan-vault-event-controls");

    if (controls) {
        controls.scrollIntoView({
            behavior: "smooth",
            block: "center"
        });
    }
}
window.editUpcomingEvent = editUpcomingEvent;
async function updateUpcomingEvent(eventId) {
    if (!eventId) return;

    const title =
        document.getElementById("upcoming-event-title")?.value.trim();

    const description =
        document.getElementById("upcoming-event-description")?.value.trim();

    const scheduledAt =
        document.getElementById("upcoming-event-date")?.value;

    const broadcastLive =
        document.getElementById("upcoming-event-broadcast-live")?.checked || false;

    const imageFile =
        document.getElementById("upcoming-event-image")?.files?.[0];

    const price =
        Number(document.getElementById("upcoming-event-price")?.value || 0);

    const currency =
        document.getElementById("upcoming-event-currency")?.value.trim() || "KES";

    const isPreorder =
        document.getElementById("upcoming-event-is-preorder")?.checked || false;

    const isAvailable =
        document.getElementById("upcoming-event-is-available")?.checked ?? true;

    const stock =
        Number(document.getElementById("upcoming-event-stock")?.value || 0);

    const message =
        document.getElementById("fan-vault-event-save-message");

    if (!title || !scheduledAt) {
        if (message) {
            message.textContent =
                "Please enter a title and date/time.";
        }
        return;
    }

    if (Number.isNaN(price) || price < 0) {
        if (message) {
            message.textContent =
                "Please enter a valid event price.";
        }
        return;
    }

    if (Number.isNaN(stock) || stock < 0) {
        if (message) {
            message.textContent =
                "Please enter a valid stock amount.";
        }
        return;
    }

    let imageUrl = null;

    if (imageFile) {
        const safeName =
            imageFile.name.replace(/[^a-zA-Z0-9.-]/g, "_");

        const imagePath =
            "events/" + Date.now() + "_" + safeName;

        const { error: imageUploadError } =
            await supabase
                .storage
                .from("songs")
                .upload(imagePath, imageFile, {
                    cacheControl: "3600",
                    upsert: false
                });

        if (imageUploadError) {
            console.error(
                "EDEN EVENT IMAGE UPDATE ERROR:",
                imageUploadError
            );

            if (message) {
                message.textContent =
                    "Could not upload event image.";
            }

            return;
        }

        const { data: imagePublicData } =
            supabase.storage
            .from("songs")
            .getPublicUrl(imagePath);

        imageUrl =
            imagePublicData?.publicUrl || null;
    }

    const updateData = {
        title,
        description: description || null,
        event_date: new Date(scheduledAt).toISOString(),
        broadcast_live: broadcastLive,
        price,
        currency,
        is_preorder: isPreorder,
        is_available: isAvailable,
        stock
    };

    if (imageUrl) {
        updateData.image_url = imageUrl;
    }

    const { error } =
        await supabase
            .from("upcoming_events")
            .update(updateData)
            .eq("id", eventId);

    if (error) {
        console.error(
            "EDEN UPDATE UPCOMING EVENT ERROR:",
            error
        );

        if (message) {
            message.textContent =
                "Could not update event.";
        }

        return;
    }

    if (message) {
        message.textContent =
            "Event updated successfully.";
    }

    editingUpcomingEventId = null;

    const eventButton =
        document.querySelector(
            '#fan-vault-event-controls button[onclick="createFanVaultEvent()"]'
        );

    if (eventButton) {
        eventButton.textContent =
            "📅 Save Event";
    }

const cancelButton = document.getElementById("cancel-upcoming-event-edit");
if (cancelButton) cancelButton.style.display = "none";

    document.getElementById("upcoming-event-image").value = "";

    await loadFanVaultDashboardEvents();
    await loadFanVaultUpcomingEvents();    await loadFanVaultUpcomingEvents();
    await loadHomeUpcomingShows();
}
window.updateUpcomingEvent = updateUpcomingEvent;

function cancelUpcomingEventEdit() {
    editingUpcomingEventId = null;

    const eventButton = document.querySelector('#fan-vault-event-controls button[onclick="createFanVaultEvent()"]');
    if (eventButton) eventButton.textContent = "📅 Save Event";

    document.getElementById("upcoming-event-title").value = "";
    document.getElementById("upcoming-event-description").value = "";
    document.getElementById("upcoming-event-date").value = "";
    document.getElementById("upcoming-event-broadcast-live").checked = false;
    document.getElementById("upcoming-event-image").value = "";
    document.getElementById("upcoming-event-price").value = "";
    document.getElementById("upcoming-event-currency").value = "KES";
    document.getElementById("upcoming-event-is-preorder").checked = false;
    document.getElementById("upcoming-event-is-available").checked = true;
    document.getElementById("upcoming-event-stock").value = "0";

    const cancelButton = document.getElementById("cancel-upcoming-event-edit");
    if (cancelButton) cancelButton.style.display = "none";
}

window.cancelUpcomingEventEdit = cancelUpcomingEventEdit;

async function deleteUpcomingEvent(eventId) {
    if (!eventId) return;

    const { error } = await supabase
        .from("upcoming_events")
        .delete()
        .eq("id", eventId);

    if (error) {
        console.error("EDEN DELETE UPCOMING EVENT ERROR:", error);

        const message = document.getElementById("fan-vault-event-save-message");
        if (message) message.textContent = "Could not delete event.";

        return;
    }

    const message = document.getElementById("fan-vault-event-save-message");
    if (message) message.textContent = "Event deleted.";

    if (editingUpcomingEventId === eventId) {
        cancelUpcomingEventEdit();
    }

    await loadFanVaultDashboardEvents();
    await loadFanVaultUpcomingEvents();
    await loadHomeUpcomingShows();
}

window.deleteUpcomingEvent = deleteUpcomingEvent;



document.addEventListener("click", event => {
    const deleteButton = event.target.closest(".delete-upcoming-event-btn");

    if (deleteButton) {
        deleteUpcomingEvent(deleteButton.dataset.eventId);
        return;
    }

    const button = event.target.closest(".edit-upcoming-event-btn");

    if (!button) return;

    const eventId = button.dataset.eventId;

    if (eventId) {
        editUpcomingEvent(eventId);
    }
});



window.loadFanVaultDashboardEvents = loadFanVaultDashboardEvents;

/* ================= EDEN UPCOMING EVENT NOTIFICATIONS ================= */

async function checkUpcomingEventNotifications() {
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) return;

    const now = Date.now();
    const twentyFourHours = 24 * 60 * 60 * 1000;

    const { data: events, error } = await supabase
        .from("upcoming_events")
        .select("id, title, description, event_date")
        .gte("event_date", new Date(now).toISOString())
        .lte("event_date", new Date(now + twentyFourHours).toISOString())
        .order("event_date", { ascending: true });

    if (error) {
        console.error("EDEN EVENT NOTIFICATION ERROR:", error);
        return;
    }

    if (!events?.length) return;

    const notificationKey = "eden_upcoming_event_notifications";
    const shownNotifications =
        JSON.parse(localStorage.getItem(notificationKey) || "[]");

    events.forEach(event => {
        if (shownNotifications.includes(event.id)) return;

        const eventDate = new Date(event.event_date);
        const timeLeft = eventDate.getTime() - now;

        if (timeLeft <= twentyFourHours && timeLeft > 0) {
            const message =
                `${event.title || "Upcoming Event"} is scheduled for ` +
                `${eventDate.toLocaleString()}.`;

            showUpcomingEventNotification(event.title || "Upcoming Event", message);

            shownNotifications.push(event.id);
        }
    });

    localStorage.setItem(
        notificationKey,
        JSON.stringify(shownNotifications)
    );
}

window.checkUpcomingEventNotifications =
    checkUpcomingEventNotifications;


/* Run upcoming-event notification check when the app loads */
setTimeout(() => {
    checkUpcomingEventNotifications();
}, 2000);

setInterval(() => {
    checkUpcomingEventNotifications();
}, 60 * 60 * 1000);


/* Keep notification state clean when an event is deleted or passes */
async function cleanupUpcomingEventNotifications() {
    const notificationKey = "eden_upcoming_event_notifications";
    const shownNotifications =
        JSON.parse(localStorage.getItem(notificationKey) || "[]");

    if (!shownNotifications.length) return;

    const { data: events, error } = await supabase
        .from("upcoming_events")
        .select("id");

    if (error) {
        console.error(
            "EDEN EVENT NOTIFICATION CLEANUP ERROR:",
            error
        );
        return;
    }

    const validIds = new Set(
        (events || []).map(event => String(event.id))
    );

    const cleaned = shownNotifications.filter(id =>
        validIds.has(String(id))
    );

    localStorage.setItem(
        notificationKey,
        JSON.stringify(cleaned)
    );
}

window.cleanupUpcomingEventNotifications =
    cleanupUpcomingEventNotifications;


setTimeout(() => {
    cleanupUpcomingEventNotifications();
}, 3000);


/* Re-check upcoming event notifications after authentication */
onEdenAuthStateChange((event) => {
    if (
        event === "SIGNED_IN" ||
        event === "INITIAL_SESSION" ||
        event === "ACCOUNT_SWITCHED"
    ) {
        setTimeout(() => {
            checkUpcomingEventNotifications();
            cleanupUpcomingEventNotifications();
        }, 1500);
    }
});


/* ================= EDEN NOTIFICATION PANEL ================= */

function showUpcomingEventNotification(title, message) {
    let notification = document.getElementById("eden-event-notification");

    if (!notification) {
        notification = document.createElement("div");
        notification.id = "eden-event-notification";
        notification.style.cssText = `
            position: fixed;
            top: 20px;
            left: 50%;
            transform: translateX(-50%);
            z-index: 99999;
            width: min(92vw, 420px);
            padding: 16px;
            border-radius: 14px;
            background: #111;
            color: #fff;
            box-shadow: 0 8px 30px rgba(0,0,0,.35);
        `;
        document.body.appendChild(notification);
    }

    notification.innerHTML = `
        <strong>${escapeHtml(title)}</strong>
        <div style="margin-top:6px;">
            ${escapeHtml(message)}
        </div>
    `;

    notification.style.display = "block";

    clearTimeout(notification._edenTimeout);

    notification._edenTimeout = setTimeout(() => {
        notification.style.display = "none";
    }, 8000);
}

window.showUpcomingEventNotification =
    showUpcomingEventNotification;


/* Prevent overlapping notification checks */
let edenEventNotificationCheckRunning = false;

const edenOriginalCheckUpcomingEventNotifications =
    checkUpcomingEventNotifications;

checkUpcomingEventNotifications = async function () {
    if (edenEventNotificationCheckRunning) return;

    edenEventNotificationCheckRunning = true;

    try {
        await edenOriginalCheckUpcomingEventNotifications();
    } finally {
        edenEventNotificationCheckRunning = false;
    }
};

window.checkUpcomingEventNotifications =
    checkUpcomingEventNotifications;


/* Final startup notification check */
document.addEventListener("DOMContentLoaded", () => {
    setTimeout(() => {
        checkUpcomingEventNotifications();
    }, 1000);
});


async function getArtistAccessState(client = supabase) {
    const { data, error } = await client.functions.invoke("check-artist-subscription");
    if (error) throw error;
    return data || { success: false, has_artist_access: false, role: null, subscription: null };
}
async function loadArtistSubscriptionPanel(profile, client = supabase) {
    const section = document.getElementById("artist-subscription-section");
    const title = document.getElementById("artist-subscription-title");
    const description = document.getElementById("artist-subscription-description");
    const plansList = document.getElementById("artist-subscription-plan-list");
    const message = document.getElementById("artist-subscription-message");
    if (!section || !profile || !client) return;
    section.style.display = "block";
    if (plansList) plansList.replaceChildren();
    if (message) message.textContent = "Loading subscription information...";
    try {
        const [plansResult, access] = await Promise.all([
            client.from("artist_plans").select("id,name,description,duration_days,amount_minor,currency").eq("is_active", true).order("duration_days", { ascending: true }),
            getArtistAccessState(client)
        ]);
        if (client !== supabase) return;
        if (plansResult.error) throw plansResult.error;
        const subscription = access.subscription || null;
        const isArtist = profile.role === "artist", active = !!access.has_artist_access;
        if (title) title.textContent = active && isArtist ? "Artist membership active" : isArtist ? "Renew Artist membership" : "Become an Artist";
        if (description) description.textContent = active && subscription?.ends_at
            ? "Your Artist features are active until " + new Date(subscription.ends_at).toLocaleDateString() + "."
            : isArtist ? "Your Artist identity is permanent. Renew your subscription to restore paid Artist features."
            : "Choose a plan. Successful payment verification automatically upgrades your Fan account to Artist.";
        if (message) message.textContent = "";
        const plans = plansResult.data || [];
        if (!plans.length) {
            if (message) message.textContent = "Artist subscription plans are being configured. Checkout will appear here when plans are published.";
            return;
        }
        for (const plan of plans) {
            const card = document.createElement("div"); card.className = "artist-subscription-plan";
            const details = document.createElement("div"); details.className = "artist-subscription-plan-details";
            const name = document.createElement("strong"); name.textContent = plan.name;
            const price = document.createElement("span");
            try { price.textContent = new Intl.NumberFormat(undefined, { style: "currency", currency: plan.currency }).format(Number(plan.amount_minor) / 100); }
            catch { price.textContent = plan.currency + " " + (Number(plan.amount_minor) / 100).toFixed(2); }
            const duration = document.createElement("small");
            duration.textContent = plan.duration_days + " days" + (plan.description ? " · " + plan.description : "");
            details.append(name, price, duration);
            const button = document.createElement("button"); button.type = "button"; button.className = "primary-btn";
            button.textContent = active ? "Renew" : isArtist ? "Renew subscription" : "Choose plan";
            button.addEventListener("click", () => startArtistSubscription(plan.id, client));
            card.append(details, button); plansList?.append(card);
        }
    } catch (error) {
        console.error("Artist subscription panel error:", error);
        if (message && client === supabase) message.textContent = error.message || "Could not load Artist subscription information.";
    }
}
async function startArtistSubscription(planId, client = supabase) {
    const message = document.getElementById("artist-subscription-message");
    if (message) message.textContent = "Preparing secure checkout...";
    try {
        const { data, error } = await client.functions.invoke("create-artist-subscription", { body: { plan_id: planId } });
        if (error) throw error;
        if (!data?.success || !data.authorization_url) throw new Error(data?.message || "Could not start checkout.");
        if (client === supabase) window.location.assign(data.authorization_url);
    } catch (error) {
        console.error("Artist subscription checkout error:", error);
        if (message && client === supabase) message.textContent = error.message || "Could not start checkout.";
    }
}
async function verifyArtistSubscriptionPayment(reference) {
    const client = supabase, message = document.getElementById("artist-subscription-message");
    if (message) message.textContent = "Verifying your Artist payment...";
    try {
        const { data, error } = await client.functions.invoke("verify-artist-subscription", { body: { reference } });
        if (error) throw error;
        if (!data?.success) throw new Error(data?.message || "Payment has not been confirmed.");
        if (client !== supabase) return false;
        window.history.replaceState({}, document.title, window.location.pathname);
        await refreshActiveAccountUI();
        showMessage("Artist subscription verified. Your Artist features are now available.");
        return true;
    } catch (error) {
        console.error("Artist payment verification error:", error);
        if (message && client === supabase) message.textContent = error.message || "Could not verify the Artist payment.";
        return false;
    }
}
window.startArtistSubscription = startArtistSubscription;
window.verifyArtistSubscriptionPayment = verifyArtistSubscriptionPayment;
