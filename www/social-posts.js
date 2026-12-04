import { supabase } from "./supabase.js";

let activeProfileId = null;
let selectedMediaFiles = [];
let homePostsRequest = 0;
let profilePostsRequest = 0;

const byId = id => document.getElementById(id);
const escapeText = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[ch]));

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

async function getCurrentUser() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session?.user || null;
}

async function enrichPosts(rows) {
  const ownerIds = [...new Set((rows || []).map(row => row.owner_id))];
  const songIds = [...new Set((rows || []).map(row => row.song_id).filter(Boolean))];
  const [profilesResult, songsResult] = await Promise.all([
    ownerIds.length ? supabase.from("profiles").select("user_id,username,display_name,avatar_url,role").in("user_id", ownerIds) : Promise.resolve({data:[]}),
    songIds.length ? supabase.from("song").select("id,title,artist,cover_url,audio_url").in("id", songIds) : Promise.resolve({data:[]})
  ]);
  if (profilesResult.error) throw profilesResult.error;
  if (songsResult.error) throw songsResult.error;
  const profiles = new Map((profilesResult.data || []).map(row => [row.user_id,row]));
  const songs = new Map((songsResult.data || []).map(row => [row.id,row]));
  return (rows || []).map(row => ({...row, profile:profiles.get(row.owner_id), song:songs.get(row.song_id)}));
}

function postActions(post, currentUserId) {
  const actions = node("div","account-post-actions");
  const like = node("button","account-post-action","♡ Like");
  like.type = "button";
  like.addEventListener("click", () => togglePostLike(post, like));
  const comments = node("button","account-post-action","💬 Comment");
  comments.type = "button";
  comments.addEventListener("click", () => addPostComment(post));
  const share = node("button","account-post-action","↗ Share");
  share.type = "button";
  share.addEventListener("click", () => sharePost(post));
  actions.append(like,comments,share);
  if (post.owner_id === currentUserId) {
    const remove = node("button","account-post-action account-post-delete","Delete");
    remove.type = "button";
    remove.addEventListener("click", () => deletePost(post));
    actions.append(remove);
  }
  loadPostLikeState(post,like);
  return actions;
}

async function loadPostLikeState(post, button) {
  try {
    const user = await getCurrentUser();
    const [mine,count] = await Promise.all([
      user ? supabase.from("account_post_likes").select("id").eq("post_id",post.id).eq("user_id",user.id).maybeSingle() : Promise.resolve({data:null}),
      supabase.from("account_post_likes").select("id",{count:"exact",head:true}).eq("post_id",post.id)
    ]);
    button.textContent = (mine.data ? "♥ Liked" : "♡ Like") + " · " + (count.count ?? 0);
    button.classList.toggle("is-liked",!!mine.data);
  } catch (error) { console.warn("Post like state unavailable",error); }
}

async function togglePostLike(post,button) {
  button.disabled = true;
  try {
    const user = await getCurrentUser();
    if (!user) { window.showMessage?.("Sign in to like posts."); return; }
    const {data:existing,error:lookupError}=await supabase.from("account_post_likes")
      .select("id").eq("post_id",post.id).eq("user_id",user.id).maybeSingle();
    if (lookupError) throw lookupError;
    const result = existing
      ? await supabase.from("account_post_likes").delete().eq("id",existing.id).eq("user_id",user.id)
      : await supabase.from("account_post_likes").insert({post_id:post.id,user_id:user.id});
    if (result.error) throw result.error;
    await loadPostLikeState(post,button);
  } catch(error) { window.showMessage?.(error.message || "Could not update like."); }
  finally { button.disabled = false; }
}

async function openAccountPostViewer(post) {
  const viewer=byId('tiktok-reel-viewer'), video=byId('tiktok-reel-video');
  if(!viewer||!video)return;
  viewer.querySelector('.tiktok-reel-post-image')?.remove();
  video.pause();video.removeAttribute('src');video.load();video.hidden=false;
  viewer.dataset.accountPostId=post.id;viewer.dataset.accountPostIndex='0';
  const title=byId('tiktok-reel-title'),description=byId('tiktok-reel-description');
  if(title)title.textContent=post.profile?.display_name||'Eden Music Member';
  if(description)description.textContent=post.caption||'';
  const isVideo=post.media_type==='video';
  if(isVideo){video.src=post.media_urls?.[0]||'';video.muted=window.tiktokReelMuted||false;video.load();video.play().catch(()=>{});}
  else {
    video.hidden=true;const img=node('img','tiktok-reel-post-image');img.src=post.media_urls?.[0]||'';img.alt=post.caption||'Post photo';
    viewer.insertBefore(img,viewer.querySelector('.tiktok-reel-gradient'));
    img.addEventListener('touchstart',e=>img.dataset.startX=String(e.touches[0].clientX),{passive:true});
    img.addEventListener('touchend',e=>{const dx=e.changedTouches[0].clientX-Number(img.dataset.startX||0);if(Math.abs(dx)<60||post.media_urls.length<2)return;let i=Number(viewer.dataset.accountPostIndex||0);i=Math.max(0,Math.min(post.media_urls.length-1,i+(dx<0?1:-1)));viewer.dataset.accountPostIndex=String(i);img.src=post.media_urls[i];},{passive:true});
  }
  const like=byId('tiktok-reel-like'),comment=byId('tiktok-reel-comment'),share=byId('tiktok-reel-share'),mute=byId('tiktok-reel-mute');
  if(mute)mute.hidden=!isVideo;
  if(like){like.hidden=false;const user=await getCurrentUser();const [mine,count]=await Promise.all([user?supabase.from('account_post_likes').select('id').eq('post_id',post.id).eq('user_id',user.id).maybeSingle():Promise.resolve({data:null}),supabase.from('account_post_likes').select('id',{count:'exact',head:true}).eq('post_id',post.id)]);like.textContent=(mine.data?'♥ ':'♡ ')+(count.count||0);like.onclick=async()=>{const u=await getCurrentUser();if(!u){window.showMessage?.('Sign in to like posts.');return;}const {data:old,error}=await supabase.from('account_post_likes').select('id').eq('post_id',post.id).eq('user_id',u.id).maybeSingle();if(error){window.showMessage?.(error.message);return;}const result=old?await supabase.from('account_post_likes').delete().eq('id',old.id).eq('user_id',u.id):await supabase.from('account_post_likes').insert({post_id:post.id,user_id:u.id});if(result.error){window.showMessage?.(result.error.message);return;}const [m,n]=await Promise.all([supabase.from('account_post_likes').select('id').eq('post_id',post.id).eq('user_id',u.id).maybeSingle(),supabase.from('account_post_likes').select('id',{count:'exact',head:true}).eq('post_id',post.id)]);like.textContent=(m.data?'♥ ':'♡ ')+(n.count||0);like.classList.toggle('is-liked',!!m.data);};}
  if(comment){comment.hidden=false;comment.onclick=()=>openAccountPostComments(post);}
  if(share){share.hidden=false;share.onclick=()=>sharePost(post);}
  viewer.classList.add('active');document.body.style.overflow='hidden';
}
async function openAccountPostComments(post){
  let panel=byId('account-post-comments-panel');
  if(!panel){panel=node('div','account-post-comments-panel');panel.id='account-post-comments-panel';panel.innerHTML='<div class="account-post-comments-backdrop"></div><section class="account-post-comments-sheet"><header><strong>Comments</strong><button type="button">×</button></header><div class="account-post-comments-list"></div><form><input maxlength="1000" placeholder="Add a comment..." required><button>Post</button></form></section>';
    panel.querySelector('.account-post-comments-backdrop').onclick=()=>panel.classList.remove('active');panel.querySelector('header button').onclick=()=>panel.classList.remove('active');
    panel.querySelector('form').onsubmit=async e=>{e.preventDefault();const input=panel.querySelector('input'),user=await getCurrentUser(),value=input.value.trim();if(!user){window.showMessage?.('Sign in to comment.');return;}if(!value)return;const {error}=await supabase.from('account_post_comments').insert({post_id:panel.dataset.postId,user_id:user.id,comment_text:value});if(error){window.showMessage?.(error.message);return;}input.value='';await loadAccountPostComments(panel.dataset.postId);};document.body.append(panel);}
  panel.dataset.postId=post.id;panel.classList.add('active');await loadAccountPostComments(post.id);
}
async function loadAccountPostComments(postId){const panel=byId('account-post-comments-panel'),list=panel.querySelector('.account-post-comments-list');list.replaceChildren(node('p','account-post-comment-empty','Loading comments...'));const {data,error}=await supabase.from('account_post_comments').select('user_id,comment_text').eq('post_id',postId).order('created_at',{ascending:true});if(error){list.replaceChildren(node('p','account-post-comment-empty','Could not load comments.'));return;}if(!data?.length){list.replaceChildren(node('p','account-post-comment-empty','No comments yet.'));return;}const ids=[...new Set(data.map(x=>x.user_id))],{data:profiles}=await supabase.from('profiles').select('user_id,display_name,username').in('user_id',ids),map=new Map((profiles||[]).map(x=>[x.user_id,x]));list.replaceChildren();data.forEach(x=>{const row=node('article','account-post-comment');row.append(node('strong',null,map.get(x.user_id)?.display_name||map.get(x.user_id)?.username||'Eden Music Member'),node('p',null,x.comment_text));list.append(row);});}
window.openAccountPostViewer=openAccountPostViewer;
async function addPostComment(post) {
  try {
    const user = await getCurrentUser();
    if (!user) { window.showMessage?.("Sign in to comment."); return; }
    const value = window.prompt("Write a comment (up to 1,000 characters):");
    const comment = (value || "").trim();
    if (!comment) return;
    if (comment.length > 1000) { window.showMessage?.("Comments can be up to 1,000 characters."); return; }
    const {error}=await supabase.from("account_post_comments").insert({post_id:post.id,user_id:user.id,comment_text:comment});
    if (error) throw error;
    window.showMessage?.("Comment published.");
  } catch(error) { window.showMessage?.(error.message || "Could not publish comment."); }
}

async function sharePost(post) {
  const url = location.origin + location.pathname + "#post-" + post.id;
  try {
    if (navigator.share) await navigator.share({title:"Eden Music post",text:post.caption || "View this post on Eden Music",url});
    else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url); window.showMessage?.("Post link copied."); }
    else window.showMessage?.(url);
  } catch(error) { if (error.name !== "AbortError") window.showMessage?.("Could not share this post."); }
}

async function deletePost(post) {
  if (!window.confirm("Delete this post?")) return;
  try {
    const paths = (post.media_urls || []).map(url => {
      try { return new URL(url).pathname.split("/account-posts/")[1]; } catch { return null; }
    }).filter(Boolean);
    const {error}=await supabase.from("account_posts").delete().eq("id",post.id).eq("owner_id",post.owner_id);
    if (error) throw error;
    if (paths.length) await supabase.storage.from("account-posts").remove(paths);
    window.showMessage?.("Post deleted.");
    await refreshSocialPosts();
  } catch(error) { window.showMessage?.(error.message || "Could not delete post."); }
}

function createPostCard(post,userId,{compact=false}={}) {
  const card = node("article",compact ? "account-post-card account-post-grid-card" : "reel-card account-post-card account-post-reel-card");
  card.id = "post-" + post.id;
  if (compact) {
    const preview = node("div",post.media_type === "video" ? "account-post-grid-video" : "account-post-grid-image");
    if (post.media_type === "video") {
      const video=node("video","account-post-grid-preview");
      video.src=post.media_urls?.[0] || "";
      video.muted=true; video.playsInline=true; video.preload="metadata";
      const play=node("span","account-post-grid-play","▶");
      preview.append(video,play);
    } else {
      const image=node("img","account-post-grid-preview");
      image.src=post.media_urls?.[0] || ""; image.alt="Post photo"; image.loading="lazy";
      preview.append(image);
    }
    card.append(preview);
    card.addEventListener("click", event => {
      event.stopPropagation();
      openAccountPostViewer(post);
    });
    return card;
  }

  const header = node("div","account-post-header");
  const avatar = node("img","account-post-avatar");
  avatar.alt = "";
  if (post.profile?.avatar_url) avatar.src = post.profile.avatar_url;
  else avatar.hidden = true;
  const identity = node("button","account-post-author",post.profile?.display_name || "Eden Music Member");
  identity.type = "button";
  identity.addEventListener("click",()=>window.openProfileScreen?.(post.owner_id));
  const handle = node("small","account-post-handle",post.profile?.username ? "@"+post.profile.username : (post.profile?.role || "member"));
  const nameWrap = node("span","account-post-author-info");
  nameWrap.append(identity,handle);
  header.append(avatar,nameWrap);
  if (post.owner_id === userId) {
    const edit = node("span","account-post-own-label","Your post");
    header.append(edit);
  }
  card.append(header);

  const media = node("div","account-post-media " + (post.media_type === "video" ? "is-video" : "is-image"));
  if (post.media_type === "video") {
    const video = node("video","public-reel-video account-post-video");
    video.src = post.media_urls?.[0] || "";
    video.controls = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.setAttribute("playsinline","");
    media.append(video);
  } else {
    const track = node("div","account-post-photo-track");
    (post.media_urls || []).forEach((url,index)=>{
      const img = node("img","account-post-photo");
      img.src=url; img.alt="Post photo "+(index+1); img.loading="lazy";
      track.append(img);
    });
    media.append(track);
    if ((post.media_urls || []).length > 1) {
      const hint=node("span","account-post-swipe-hint","Swipe photos");
      media.append(hint);
    }
  }
  card.append(media);
  media.addEventListener('click',event=>{event.stopPropagation();openAccountPostViewer(post);});
  if (post.caption) card.append(node("p","account-post-caption",post.caption));
  if (post.song) {
    const song=node("button","account-post-song","♫ "+post.song.title+" · "+(post.song.artist || "Eden"));
    song.type="button";
    song.addEventListener("click",()=>{
      if (window.playSong) window.playSong(post.song.id);
      else window.showMessage?.("Open Music to play this song.");
    });
    card.append(song);
  }
  card.append(postActions(post,userId));
  return card;
}

async function loadHomePosts() {
  const container=byId("public-reels-container");
  if (!container) return;
  const request=++homePostsRequest;
  try {
    const {data,error}=await supabase.from("account_posts")
      .select("id,owner_id,media_type,media_urls,caption,song_id,created_at")
      .eq("is_published",true).order("created_at",{ascending:false}).limit(40);
    if (error) throw error;
    if (request!==homePostsRequest) return;
    const posts=await enrichPosts(data || []);
    if (request!==homePostsRequest) return;
    const user=await getCurrentUser();
    container.querySelectorAll(".account-post-reel-card").forEach(card=>card.remove());
    if (!posts.length) {
      if (!container.querySelector(".reel-card")) container.append(node("p","dashboard-empty","No behind-the-scenes videos or account posts yet."));
      return;
    }
    posts.forEach(post=>container.append(createPostCard(post,user?.id)));
  } catch(error) {
    if(request===homePostsRequest && !container.querySelector(".reel-card")) container.append(node("p","dashboard-empty","Account posts are temporarily unavailable."));
    console.error("Home social feed error:",error);
  }
}

async function loadFanVaultPosts() {
  const container=byId("fan-vault-videos");
  if(!container) return;
  try {
    const {data,error}=await supabase.from("account_posts")
      .select("id,owner_id,media_type,media_urls,caption,song_id,created_at")
      .eq("is_published",true).order("created_at",{ascending:false}).limit(40);
    if(error) throw error;
    const posts=await enrichPosts(data || []);
    const user=await getCurrentUser();
    container.querySelectorAll(".account-post-reel-card").forEach(card=>card.remove());
    posts.forEach(post=>container.append(createPostCard(post,user?.id)));
    if(!container.children.length) container.append(node("p","dashboard-empty","No exclusive videos or account posts yet."));
  } catch(error) {
    console.error("Fan Vault account posts error:",error);
    if(!container.querySelector(".reel-card")) container.append(node("p","dashboard-empty","Account posts are temporarily unavailable."));
  }
}
window.loadFanVaultPosts=loadFanVaultPosts;

async function loadProfilePosts(profileId,tab="posts") {
  const container=byId("profile-content-grid");
  if (!container || !profileId) return;
  activeProfileId=profileId;
  const request=++profilePostsRequest;
  container.replaceChildren(node("p","profile-content-empty","Loading posts..."));
  try {
    let query=supabase.from("account_posts")
      .select("id,owner_id,media_type,media_urls,caption,song_id,created_at")
      .eq("owner_id",profileId).eq("is_published",true).order("created_at",{ascending:false});
    if(tab==="reels") query=query.eq("media_type","video");
    const [{data,error},countResult] = await Promise.all([
      query.limit(60),
      supabase.from("account_posts").select("id",{count:"exact",head:true}).eq("owner_id",profileId).eq("is_published",true)
    ]);
    if(error) throw error;
    if(request!==profilePostsRequest || profileId!==activeProfileId) return;
    const posts=await enrichPosts(data || []);
    const user=await getCurrentUser();
    container.replaceChildren();
    const total=byId("profile-posts-count");
    if(total) total.textContent=String(countResult.count ?? 0);
    if(!posts.length) {
      const empty=node("div","profile-content-empty");
      empty.append(node("strong",null,tab==="reels"?"No reels yet":"No posts yet"),node("span",null,tab==="reels"?"Published profile videos will appear here.":"Published profile posts will appear here."));
      container.append(empty);
      return;
    }
    posts.forEach(post=>container.append(createPostCard(post,user?.id,{compact:true})));
  } catch(error) {
    console.error("Profile posts error:",error);
    if(request===profilePostsRequest) container.replaceChildren(node("p","profile-content-empty","Posts could not be loaded."));
  }
}

async function refreshSocialPosts() {
  await Promise.all([loadHomePosts(), activeProfileId ? loadProfilePosts(activeProfileId,document.querySelector(".profile-content-tab.active")?.dataset.profileTab || "posts") : Promise.resolve()]);
}
window.loadProfilePosts=loadProfilePosts;
window.refreshSocialPosts=refreshSocialPosts;

function openPostComposer() {
  getCurrentUser().then(user=>{
    if(!user){window.showMessage?.("Sign in to publish a post.");return;}
    selectedMediaFiles=[];
    byId("account-post-files").value="";
    byId("account-post-caption-input").value="";
    byId("account-post-song-select").value="";
    byId("account-post-preview").replaceChildren();
    byId("account-post-composer-message").textContent="";
    byId("account-post-composer").style.display="flex";
    loadSongChoices();
  }).catch(error=>window.showMessage?.(error.message));
}
function closePostComposer(){byId("account-post-composer").style.display="none";}
window.openPostComposer=openPostComposer;
window.closePostComposer=closePostComposer;

async function loadSongChoices() {
  const select=byId("account-post-song-select");
  select.replaceChildren(new Option("No music attached",""));
  try {
    const {data,error}=await supabase.from("song").select("id,title,artist").order("title").limit(500);
    if(error) throw error;
    (data||[]).forEach(song=>select.add(new Option(song.title+" — "+(song.artist||"Eden"),song.id)));
  } catch(error) { console.error("Post music picker error:",error); }
}

function updatePostFileSelection(files) {
  const incoming=Array.from(files || []);
  if(!incoming.length) return;
  const type=incoming[0].type.startsWith("video/")?"video":"image";
  if(incoming.some(file=>(file.type.startsWith("video/")?"video":"image")!==type)) {
    byId("account-post-composer-message").textContent="Choose either photos or one video per post.";
    return;
  }
  if(type==="video" && incoming.length!==1) {
    byId("account-post-composer-message").textContent="A video post can contain one video.";
    return;
  }
  if(type==="image" && incoming.length>10) {
    byId("account-post-composer-message").textContent="You can add up to 10 photos.";
    return;
  }
  const max=type==="video"?100*1024*1024:8*1024*1024;
  if(incoming.some(file=>file.size>max)) {
    byId("account-post-composer-message").textContent=type==="video"?"Videos must be 100 MB or smaller.":"Each photo must be 8 MB or smaller.";
    return;
  }
  selectedMediaFiles=incoming;
  const preview=byId("account-post-preview");
  preview.replaceChildren();
  incoming.forEach(file=>{
    const url=URL.createObjectURL(file);
    const media=file.type.startsWith("video/")?node("video","account-post-preview-item"):node("img","account-post-preview-item");
    media.src=url;
    if(media.tagName==="VIDEO"){media.controls=true;media.muted=true;}
    preview.append(media);
  });
  byId("account-post-composer-message").textContent="";
}

async function publishAccountPost() {
  const button=byId("account-post-publish");
  const message=byId("account-post-composer-message");
  const caption=byId("account-post-caption-input").value.trim();
  const songId=byId("account-post-song-select").value || null;
  if(!selectedMediaFiles.length){message.textContent="Choose at least one photo or one video.";return;}
  if(button.disabled)return;
  button.disabled=true;button.textContent="Publishing...";
  const uploaded=[];
  try {
    const user=await getCurrentUser();
    if(!user)throw new Error("Sign in to publish a post.");
    const mediaType=selectedMediaFiles[0].type.startsWith("video/")?"video":"image";
    for(const file of selectedMediaFiles){
      const ext=(file.name.split(".").pop()||"bin").toLowerCase().replace(/[^a-z0-9]/g,"")||"bin";
      const path=user.id+"/"+crypto.randomUUID()+"."+ext;
      const {error}=await supabase.storage.from("account-posts").upload(path,file,{contentType:file.type,upsert:false});
      if(error)throw error;
      const {data}=supabase.storage.from("account-posts").getPublicUrl(path);
      uploaded.push(data.publicUrl);
    }
    const {error}=await supabase.from("account_posts").insert({
      owner_id:user.id,media_type:mediaType,media_urls:uploaded,caption,song_id:songId,is_published:true
    });
    if(error)throw error;
    message.textContent="Post published.";
    closePostComposer();
    await refreshSocialPosts();
    if(window.loadPublicProfile) await window.loadPublicProfile();
  } catch(error) {
    if(uploaded.length){
      const paths=uploaded.map(url=>new URL(url).pathname.split("/account-posts/")[1]).filter(Boolean);
      await supabase.storage.from("account-posts").remove(paths);
    }
    message.textContent=error.message||"Could not publish your post.";
  } finally {button.disabled=false;button.textContent="Publish";}
}
window.publishAccountPost=publishAccountPost;

async function openAccountConnections(kind) {
  const profileId=activeProfileId || byId("profile-followers-count")?.dataset.profileId;
  if(!profileId)return;
  const modal=byId("account-connections-modal"),title=byId("account-connections-title"),list=byId("account-connections-list");
  title.textContent=kind==="followers"?"Followers":"Following";
  list.replaceChildren(node("p","dashboard-empty","Loading..."));
  modal.style.display="flex";
  try {
    const column=kind==="followers"?"follower_id":"following_id";
    const filter=kind==="followers"?"following_id":"follower_id";
    const {data,error}=await supabase.from("account_follows").select("follower_id,following_id").eq(filter,profileId).order("created_at",{ascending:false});
    if(error)throw error;
    const ids=(data||[]).map(row=>row[column]);
    if(!ids.length){list.replaceChildren(node("p","dashboard-empty",kind==="followers"?"No followers yet.":"Not following anyone yet."));return;}
    const {data:profiles,error:profileError}=await supabase.from("profiles").select("user_id,username,display_name,avatar_url,role").in("user_id",ids);
    if(profileError)throw profileError;
    const byUser=new Map((profiles||[]).map(profile=>[profile.user_id,profile]));
    list.replaceChildren();
    ids.forEach(id=>{
      const profile=byUser.get(id);if(!profile)return;
      const row=node("button","account-connection-row");
      row.type="button";
      if(profile.avatar_url){const img=node("img","account-connection-avatar");img.src=profile.avatar_url;img.alt="";row.append(img);}
      const name=node("strong",null,profile.display_name||"Eden Music Member");
      const meta=node("small",null,(profile.username?"@"+profile.username+" · ":"")+((profile.role||"member").toUpperCase()));
      const details=node("span","account-connection-details");details.append(name,meta);row.append(details);
      row.addEventListener("click",()=>{closeAccountConnections();window.openProfileScreen?.(id);});
      list.append(row);
    });
  } catch(error){list.replaceChildren(node("p","dashboard-empty",error.message||"Could not load this list."));}
}
function closeAccountConnections(){byId("account-connections-modal").style.display="none";}
window.openAccountConnections=openAccountConnections;
window.closeAccountConnections=closeAccountConnections;

export function initSocialPosts() {
  const fileInput=byId("account-post-files");
  if(fileInput && fileInput.dataset.bound!=="true"){
    fileInput.dataset.bound="true";
    fileInput.addEventListener("change",()=>updatePostFileSelection(fileInput.files));
  }
  loadHomePosts();
}
