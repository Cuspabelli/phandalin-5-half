// JavaScript source code

// ============================================================
// THE PHANDALIN 5 1/2 — APPLICATION CODE
// Production baseline v128: GitHub Pages client + Supabase cloud persistence.
// Shared campaign data now persists in Supabase only; localStorage is reserved
// for authentication and lightweight per-browser UI preferences.
// Major systems below include local state, Supabase/realtime,
// Inventory & Treasury, Campaign Reference, Session Notes,
// backup/exports, and collaboration helpers.
// ============================================================
const LEGACY_CAMPAIGN_STORAGE_KEYS=[
  'shared-inventory-v1',
  'shared-inventory-order-v1',
  'shared-inventory-containers-v1',
  'shared-inventory-characters-v1',
  'shared-campaign-notes-v1',
  'shared-inventory-session-notes-v1',
  'shared-inventory-reference-trash-v1',
  'shared-inventory-session-trash-v1'
];
let campaignNotes=[], selectedNote=null, currentPage='inventory';
let referenceTrash=[], sessionTrash=[], activeTrashType='reference';
function trashEsc(v){
  return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
  function saveTrash(){queueCloudSync('reference');queueCloudSync('sessions')}
  function openTrash(type){activeTrashType=type;$('trashTitle').textContent=type==='reference'?'Campaign Reference Trash':'Session Notes Trash';renderTrash();$('trashDialog').showModal()}
  function renderTrash(){
   let arr=activeTrashType==='reference'?referenceTrash:sessionTrash;
   $('trashEmpty').classList.toggle('hidden',arr.length>0);
   $('trashList').innerHTML=arr.map(x=>`<div class="trashRow"><div><div class="trashName">${trashEsc(x.title||(x.number?'Session '+x.number:'Untitled Note'))}</div><div class="trashMeta">Deleted ${trashEsc(x.deletedAt||'')}</div></div><div class="trashActions"><button class="btn" data-restore="${
    x.id
  }
  ">Restore</button>${currentRole==='dm'?`<button class="btn danger" data-purge="${
    x.id
  }
  ">Delete Permanently</button>`:''}</div></div>`).join('');
   document.querySelectorAll('[data-restore]').forEach(b=>b.onclick=()=>restoreTrash(b.dataset.restore));
   document.querySelectorAll('[data-purge]').forEach(b=>b.onclick=()=>purgeTrash(b.dataset.purge));
  }
  function restoreTrash(id){
   if(activeTrashType==='reference'){let x=referenceTrash.find(v=>v.id===id);if(x){delete x.deletedAt;campaignNotes.push(x);referenceTrash=referenceTrash.filter(v=>v.id!==id);saveNotes()}}
   else{let x=sessionTrash.find(v=>v.id===id);if(x){delete x.deletedAt;sessionNotes.push(x);sessionTrash=sessionTrash.filter(v=>v.id!==id);saveSessionNotes()}}
   saveTrash();renderTrash();if(activeTrashType==='reference')renderNotes();else renderSessions()
  }
  async function purgeTrash(id){
   if(currentRole!=='dm'){alert('Only the DM can permanently delete campaign notes.');return}
   if(!confirm('Permanently delete this note? This cannot be undone.'))return;
   const table=activeTrashType==='reference'?'campaign_reference':'session_notes';
   try{
    setSync('Deleting…');
    await sb('/rest/v1/'+table+'?id=eq.'+encodeURIComponent(id)+'&campaign_id=eq.'+encodeURIComponent(campaignId),{method:'DELETE',headers:{'Prefer':'return=minimal'}});
    if(activeTrashType==='reference')referenceTrash=referenceTrash.filter(v=>v.id!==id);
    else sessionTrash=sessionTrash.filter(v=>v.id!==id);
    renderTrash();
    setSync('Synced','ok');
   }catch(e){
    console.error(e);
    setSync('Delete failed','bad');
    alert('The note could not be permanently deleted. It has not been removed from the shared campaign.');
    try{await loadCloudData();renderTrash()}catch(loadErr){console.error(loadErr)}
   }
  }
  let notesView=localStorage.getItem('shared-inventory-notes-view-v1')||'cards';
  let pendingImage=''; let inventoryView=localStorage.getItem('shared-inventory-view-v1')||'image'; let itemOrder={}, items=[], containers=[], characters=[], tab='party', selected=null;
  const $=id=>document.getElementById(id);
  function save(){queueCloudSync('items')}
  function saveItemOrder(){queueCloudSync('items')}

  const COLLAB_SCHEMA_VERSION=1;
  const SUPABASE_URL='https://aultalygqcbahofdlulx.supabase.co';
  const SUPABASE_KEY='sb_publishable_9Tg2BnJbfsoZ1GH4fGcFag_yIN-lbIP';
  const SB_SESSION_KEY='phandalin-supabase-session-v1';
  let cloudSession=null,campaignId=null,currentRole=null,cloudReady=false,syncTimer=null,syncBusy=false;
  let realtimeClient=null,realtimeChannel=null,realtimeReloadTimer=null,reconcileTimer=null,lastVisibleFingerprint='';
  let containerRows=[],characterRows=[];
  let itemEditBase=null,treasuryEditBase=null,noteEditBase=null,sessionEditBase=null,itemLocationTouched=false;
  function cloneEditBase(x){return x?JSON.parse(JSON.stringify(x)):null}
  function sameVal(a,b){return JSON.stringify(a??null)===JSON.stringify(b??null)}
  function fieldChanges(base,obj,fields){return fields.filter(f=>!sameVal(base?.[f],obj?.[f]))}
  function treasuryPreviewText(v){
   const clean=String(v||'').split(/\r?\n+/).map(x=>x.trim()).filter(Boolean).join(', ').replace(/\s+/g,' ');
   const words=clean.split(' ').filter(Boolean);
   return words.length>7?words.slice(0,7).join(' ')+'...':clean
  }
  function describeValue(v){if(typeof v==='boolean')return v?'Yes':'No';if(v==null||v==='')return '—';let t=String(v).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();return t.length>90?t.slice(0,87)+'…':t}
  function askConflict(base,latest,mine,fields,labels){
   const yours=fieldChanges(base,mine,fields),theirs=fieldChanges(base,latest,fields),overlap=yours.filter(f=>theirs.includes(f)&&!sameVal(mine[f],latest[f]));
   const lines=[];
   if(theirs.length){lines.push('Changed by someone else:');theirs.forEach(f=>lines.push('• '+(labels[f]||f)+': '+describeValue(base?.[f])+' → '+describeValue(latest?.[f])))}
   if(yours.length){if(lines.length)lines.push('');lines.push('Your changes:');yours.forEach(f=>lines.push('• '+(labels[f]||f)+': '+describeValue(base?.[f])+' → '+describeValue(mine?.[f])))}
   if(overlap.length){lines.push('');lines.push('Both of you changed: '+overlap.map(f=>labels[f]||f).join(', '));}
   $('conflictIntro').textContent='You and another person changed the same field. Review the conflicting changes before saving.';
   $('conflictSummary').textContent=lines.join('\n');
   return new Promise(resolve=>{const d=$('conflictDialog');const done=v=>{d.close();resolve(v)};$('conflictCancel').onclick=()=>done('cancel');$('conflictOverwrite').onclick=()=>done('overwrite');$('conflictMerge').onclick=()=>done('merge');d.showModal()});
  }
  function mergeEdits(base,latest,mine,fields){const out={...latest};for(const f of fields)if(!sameVal(base?.[f],mine?.[f]))out[f]=mine[f];return out}
  async function refreshIfRevisionChanged(table,id,baseRevision){if(!id||baseRevision==null)return false;const rows=await sb('/rest/v1/'+table+'?select=id,revision&id=eq.'+encodeURIComponent(id)+'&campaign_id=eq.'+encodeURIComponent(campaignId));const rev=rows?.[0]?.revision;if(rev!=null&&rev!==baseRevision){await loadCloudData();return true}return false}

  function sbHeaders(extra={}){return {'apikey':SUPABASE_KEY,'Authorization':'Bearer '+cloudSession?.access_token,'Content-Type':'application/json',...extra}}
  let sessionRefreshPromise=null,sessionRefreshTimer=null;
  function sessionNeedsRefresh(leewaySeconds=90){if(!cloudSession?.access_token)return false;if(!cloudSession.expires_at)return false;return cloudSession.expires_at*1000<=Date.now()+leewaySeconds*1000}
  async function ensureFreshSession(force=false){if(!cloudSession?.refresh_token)return false;if(!force&&!sessionNeedsRefresh())return true;if(sessionRefreshPromise)return sessionRefreshPromise;sessionRefreshPromise=(async()=>{const ok=await refreshSession();if(ok&&realtimeClient?.realtime&&cloudSession?.access_token){try{realtimeClient.realtime.setAuth(cloudSession.access_token)}catch(e){console.warn('Realtime auth refresh failed',e)}}return ok})().finally(()=>{sessionRefreshPromise=null});return sessionRefreshPromise}
  function startSessionRefresh(){stopSessionRefresh();sessionRefreshTimer=setInterval(()=>{ensureFreshSession(false).catch(e=>console.warn('Session refresh failed',e))},60000)}
  function stopSessionRefresh(){if(sessionRefreshTimer){clearInterval(sessionRefreshTimer);sessionRefreshTimer=null}}
  async function sb(path,opt={}){await ensureFreshSession(false);const run=()=>fetch(SUPABASE_URL+path,{...opt,headers:sbHeaders(opt.headers||{})});let r=await run();if(r.status===401||r.status===403){let body=await r.clone().text();if(/jwt|token|expired/i.test(body)){const refreshed=await ensureFreshSession(true);if(refreshed)r=await run()}}if(!r.ok){let t=await r.text();throw new Error(t||('Supabase '+r.status))}if(r.status===204)return null;let t=await r.text();return t?JSON.parse(t):null}
  function setSync(msg,state=''){if($('syncText'))$('syncText').textContent=msg;if($('syncDot'))$('syncDot').className='syncDot '+state}
  function queueCloudSync(kind)
  {
    if(!cloudReady)
        return;
    clearTimeout(syncTimer);
    syncTimer=setTimeout(()=>syncAll().catch(e=>{
        console.error(e);
        setSync('Sync error','bad')
    }),500)
  }
  async function signIn(email,password){let r=await fetch(SUPABASE_URL+'/auth/v1/token?grant_type=password',{method:'POST',headers:{'apikey':SUPABASE_KEY,'Content-Type':'application/json'},body:JSON.stringify({email,password})});let data=await r.json();if(!r.ok)throw new Error(data.error_description||data.msg||data.error||'Sign in failed');cloudSession=data;localStorage.setItem(SB_SESSION_KEY,JSON.stringify(data));return data}
  async function refreshSession(){if(!cloudSession?.refresh_token)return false;let r=await fetch(SUPABASE_URL+'/auth/v1/token?grant_type=refresh_token',{method:'POST',headers:{'apikey':SUPABASE_KEY,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:cloudSession.refresh_token})});if(!r.ok)return false;let next=await r.json();cloudSession={...cloudSession,...next,user:next.user||cloudSession.user};localStorage.setItem(SB_SESSION_KEY,JSON.stringify(cloudSession));return true}
  async function loadMembership(){let rows=await sb('/rest/v1/campaign_members?select=campaign_id,role,display_name&user_id=eq.'+cloudSession.user.id);if(!rows?.length)throw new Error('This account is not a member of The Phandalin 5 1/2.');campaignId=rows[0].campaign_id;currentRole=rows[0].role;$('mode').value=currentRole==='dm'?'dm':'player';$('mode').disabled=true;updateBackupAccess()}
  function scheduleRealtimeReload(){
   if(!cloudReady)return;
   clearTimeout(realtimeReloadTimer);
   realtimeReloadTimer=setTimeout(async()=>{
    if(syncBusy)return scheduleRealtimeReload();
    try{await loadCloudData();await updateVisibleFingerprint()}catch(e){console.warn('Realtime refresh failed',e)}
   },250);
  }
  async function visibleFingerprint(){
   if(!campaignId||!cloudSession)return'';
   const [it,ref,ses,cs,ch]=await Promise.all([
    sb('/rest/v1/items?select=id,revision,updated_at,location_type,container_id,character_id&campaign_id=eq.'+campaignId+'&order=id.asc'),
    sb('/rest/v1/campaign_reference?select=id,revision,updated_at,is_deleted&campaign_id=eq.'+campaignId+'&order=id.asc'),
    sb('/rest/v1/session_notes?select=id,revision,updated_at,is_deleted&campaign_id=eq.'+campaignId+'&order=id.asc'),
    sb('/rest/v1/containers?select=id,updated_at&campaign_id=eq.'+campaignId+'&order=id.asc'),
    sb('/rest/v1/characters?select=id,updated_at&campaign_id=eq.'+campaignId+'&order=id.asc')
   ]);
   return JSON.stringify([it,ref,ses,cs,ch]);
  }
  async function updateVisibleFingerprint(){try{lastVisibleFingerprint=await visibleFingerprint()}catch(e){console.warn('Fingerprint update failed',e)}}
  async function reconcileVisibleData(){
   if(!cloudReady||syncBusy)return;
   try{const fp=await visibleFingerprint();if(lastVisibleFingerprint&&fp!==lastVisibleFingerprint){lastVisibleFingerprint=fp;scheduleRealtimeReload()}else if(!lastVisibleFingerprint)lastVisibleFingerprint=fp}catch(e){console.warn('Realtime reconciliation failed',e)}
  }
  async function startRealtime(){
   stopRealtime();
   if(!campaignId||!cloudSession)return;
   // Realtime is the fast path. A lightweight reconciliation poll is retained
   // because RLS can intentionally suppress an UPDATE whose new row becomes
   // invisible (for example, a Player watching an item move into DM Storage).
   try{
    if(window.supabase?.createClient){
     realtimeClient=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
     realtimeClient.realtime.setAuth(cloudSession.access_token);
     realtimeChannel=realtimeClient.channel('campaign-'+campaignId);
     for(const table of ['items','containers','characters','campaign_reference','session_notes']){
      realtimeChannel.on('postgres_changes',{event:'*',schema:'public',table,filter:'campaign_id=eq.'+campaignId},()=>scheduleRealtimeReload());
     }
     realtimeChannel.on('postgres_changes',{event:'INSERT',schema:'public',table:'session_note_updates',filter:'campaign_id=eq.'+campaignId},payload=>{if(window.collabSession?.applyRow)window.collabSession.applyRow(payload.new)});
     realtimeChannel.subscribe(status=>{if(status==='SUBSCRIBED')setSync('Synced • Live','ok')});
    }
   }catch(e){console.warn('Realtime subscription unavailable; reconciliation remains active',e)}
   await updateVisibleFingerprint();
   reconcileTimer=setInterval(reconcileVisibleData,3000);
  }
  function stopRealtime(){
   clearTimeout(realtimeReloadTimer);realtimeReloadTimer=null;
   if(reconcileTimer){clearInterval(reconcileTimer);reconcileTimer=null}
   if(realtimeClient&&realtimeChannel){try{realtimeClient.removeChannel(realtimeChannel)}catch{}}
   realtimeChannel=null;realtimeClient=null;
  }

  async function signedArtwork(path){
   if(!path)return'';
   try{
    const url=SUPABASE_URL+'/storage/v1/object/authenticated/item-artwork/'+path;
    const r=await fetch(url,{headers:{'apikey':SUPABASE_KEY,'Authorization':'Bearer '+cloudSession.access_token}});
    if(!r.ok)throw new Error((await r.text())||('Artwork '+r.status));
    return URL.createObjectURL(await r.blob())
   }catch(e){console.warn('Artwork load failed for',path,e);return''}
  }
  async function loadCloudData(){setSync('Loading…');let [cs,ch,it,ref,ses]=await Promise.all([
   sb('/rest/v1/containers?select=*&campaign_id=eq.'+campaignId+'&order=sort_order.asc,name.asc'),
   sb('/rest/v1/characters?select=*&campaign_id=eq.'+campaignId+'&order=sort_order.asc,name.asc'),
   sb('/rest/v1/items?select=*&campaign_id=eq.'+campaignId+'&order=sort_order.asc'),
   sb('/rest/v1/campaign_reference?select=*&campaign_id=eq.'+campaignId+'&order=sort_order.asc,title.asc'),
   sb('/rest/v1/session_notes?select=*&campaign_id=eq.'+campaignId+'&order=session_number.desc')]);
   containerRows=cs||[];characterRows=ch||[];containers=containerRows.map(x=>x.name);characters=characterRows.map(x=>x.name);
   // After a cloud-first reload, select a valid inventory location once
   // implicitly establish the old "party" tab. Keep an existing valid tab,
   // otherwise select the first real container returned by Supabase.
   const tabIsValid = tab==='all' || tab==='used' || (tab==='storage' && currentRole==='dm') ||
     (tab.startsWith('container:') && containers.includes(tab.slice(10))) ||
     (tab.startsWith('char:') && characters.includes(tab.slice(5)));
   if(!tabIsValid) tab=containers.length ? 'container:'+containers[0] : (characters.length ? 'char:'+characters[0] : 'all');
   const cmap=Object.fromEntries(containerRows.map(x=>[x.id,x.name])),hmap=Object.fromEntries(characterRows.map(x=>[x.id,x.name]));
   // Fetch artwork metadata explicitly, then merge by item id before building
   // client objects. This keeps image_path from being lost during row reconstruction.
   const artworkRows=await sb('/rest/v1/items?select=id,image_path&campaign_id=eq.'+campaignId);
   const artworkById=Object.fromEntries((artworkRows||[]).map(x=>[x.id,x.image_path||'']));
   items=(it||[]).map(x=>{const imagePath=artworkById[x.id]||x.image_path||'';return {id:x.id,kind:x.kind==='treasury'?'treasury':undefined,name:x.name,category:x.category||'',qty:x.quantity??0,location:x.location_type==='dm_storage'?'storage':x.location_type==='used_sold'?'used':x.location_type,container:cmap[x.container_id]||x.legacy_location_name||'',holder:hmap[x.character_id]||x.legacy_location_name||'',rarity:x.rarity||'',notes:x.notes||'',identified:x.identified!==false,image:'',imagePath,pp:x.platinum||0,gp:x.gold||0,sp:x.silver||0,cp:x.copper||0,valuables:x.valuables||'',createdAt:x.created_at,updatedAt:x.updated_at,revision:x.revision||0}});
   // Load cloud artwork only after every item's persisted path has been attached.
   await Promise.all(items.map(async item=>{if(item.imagePath){item.image=await signedArtwork(item.imagePath)}}));
   itemOrder={};(it||[]).forEach(x=>itemOrder[x.id]=x.sort_order||0);
   campaignNotes=(ref||[]).filter(x=>!x.is_deleted).map(x=>({id:x.id,title:x.title,type:x.type,location:x.related_locations||x.legacy_location_text||'',text:x.body||'',revision:x.revision||0,updatedAt:x.updated_at}));referenceTrash=(ref||[]).filter(x=>x.is_deleted).map(x=>({id:x.id,title:x.title,type:x.type,location:x.related_locations||'',text:x.body||'',deletedAt:x.deleted_at||''}));
   sessionNotes=(ses||[]).filter(x=>!x.is_deleted).map(x=>({id:x.id,number:x.session_number,date:x.session_date||'',title:x.title||'',body:x.body||'',revision:x.revision||0,updatedAt:x.updated_at}));sessionTrash=(ses||[]).filter(x=>x.is_deleted).map(x=>({id:x.id,number:x.session_number,date:x.session_date||'',title:x.title||'',body:x.body||'',deletedAt:x.deleted_at||''}));
   // Supabase is the source of truth. Remove obsolete campaign caches so large
   // item artwork can never exhaust the browser's localStorage quota.
   LEGACY_CAMPAIGN_STORAGE_KEYS.forEach(k=>localStorage.removeItem(k));
   cloudReady=true;renderContainers();renderCharacters();renderNotes();renderSessions();render();refreshOpenItemViewer();setSync('Synced','ok')}
  async function uploadDataImage(item){
   // Existing cloud artwork is immutable during ordinary edits/moves. Only a
   // genuinely new data image with no imagePath is uploaded.
   if(!item.image?.startsWith('data:'))return item.imagePath||null;
   if(item.imagePath)return item.imagePath;
   let blob=await (await fetch(item.image)).blob(),ext=(blob.type.split('/')[1]||'png').replace('jpeg','jpg'),path=campaignId+'/'+item.id+'/art-'+crypto.randomUUID()+'.'+ext;
   let r=await fetch(SUPABASE_URL+'/storage/v1/object/item-artwork/'+path,{method:'POST',headers:{'apikey':SUPABASE_KEY,'Authorization':'Bearer '+cloudSession.access_token,'Content-Type':blob.type},body:blob});
   if(!r.ok)throw new Error(await r.text());
   item.imagePath=path;
   return path
  }
  function cid(name){return containerRows.find(x=>x.name===name)?.id||null}function hid(name){return characterRows.find(x=>x.name===name)?.id||null}
  async function upsertRows(table,rows)
  {
    if(!rows.length)
        return;
    await sb('/rest/v1/'+table+'?on_conflict=id',{method:'POST',headers:{'Prefer':'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(rows)})
  }
  async function syncContainersCharacters()
  {
    if(currentRole!=='dm')
        return;
    let crows=containers.map((name,i)=>({
        id:containerRows.find(x=>x.name===name)?.id||crypto.randomUUID(),campaign_id:campaignId,name,sort_order:i
    }));
    let hrows=characters.map((name,i)=>({
        id:characterRows.find(x=>x.name===name)?.id||crypto.randomUUID(),campaign_id:campaignId,name,sort_order:i
    }));
    await upsertRows('containers',crows);
    await upsertRows('characters',hrows);
    let removedCharacters = characterRows.filter(x=>x.);
    
    const hIds = new Set(hrows.map(x => x.id));
    const deletedCharacters = characterRows.filter(x => !hIds.has(x.id));
    if (deletedCharacters.length) {
        await sb(
            '/rest/v1/characters?id=in.(' +
            deletedCharacters.map(x => encodeURIComponent(x.id)).join(',') +
            ')&campaign_id=eq.' + encodeURIComponent(campaignId),
            { method: 'DELETE' }
        );
    }
    const cIds = new Set(crows.map(x => x.id));
    const deletedContainers = containerRows.filter(x => !cIds.has(x.id));
    if (deletedContainers.length) {
        await sb(
            '/rest/v1/containers?id=in.(' +
            deletedContainers.map(x => encodeURIComponent(x.id)).join(',') +
            ')&campaign_id=eq.' + encodeURIComponent(campaignId),
            { method: 'DELETE' }
        );
    }
    containerRows=crows;
    characterRows=hrows;
  }
  async function syncItems(){
   let rows=[],pendingArtwork=[];
   for(let i=0;i<items.length;i++){
    let x=items[i],loc=x.location==='storage'?'dm_storage':x.location==='used'?'used_sold':x.location;
    let row={id:x.id,campaign_id:campaignId,kind:x.kind==='treasury'?'treasury':'item',name:x.name||'Untitled Item',category:x.category||null,quantity:Math.max(0,+x.qty||0),rarity:x.rarity||null,notes:x.notes||null,identified:x.identified!==false,location_type:loc,container_id:loc==='container'?cid(x.container):null,character_id:loc==='character'?hid(x.holder):null,legacy_location_name:loc==='container'?x.container:loc==='character'?x.holder:null,sort_order:itemOrder[x.id]??i,platinum:+x.pp||0,gold:+x.gp||0,silver:+x.sp||0,copper:+x.cp||0,valuables:x.valuables||null,updated_by:cloudSession.user.id};
    // Never upload artwork as part of the item upsert. The item row must exist
    // first so Storage RLS can authorize the campaign/item path.
    // Every row in a PostgREST bulk upsert must have the same keys. Always
    // include image_path; genuinely new artwork starts as null, then uploads
    // after the item row exists and is patched with its Storage path.
    row.image_path=x.imagePath||null;
    if(!x.imagePath&&x.image?.startsWith('data:'))pendingArtwork.push(x);
    rows.push(row)
   }
   await upsertRows('items',rows);
   for(const x of pendingArtwork){
    const path=await uploadDataImage(x);
    await sb('/rest/v1/items?id=eq.'+encodeURIComponent(x.id)+'&campaign_id=eq.'+encodeURIComponent(campaignId),{method:'PATCH',headers:{'Prefer':'return=minimal'},body:JSON.stringify({image_path:path,updated_by:cloudSession.user.id})})
   }
  }
  async function syncReference(){let all=[...campaignNotes.map(x=>({...x,_del:false})),...referenceTrash.map(x=>({...x,_del:true}))],rows=all.map((x,i)=>({id:x.id,campaign_id:campaignId,title:x.title||'Untitled',type:x.type||'General',body:x.text||'',related_locations:x.location||null,legacy_location_text:x.location||null,is_deleted:x._del,deleted_at:x._del?(x.deletedAt&&Date.parse(x.deletedAt)?new Date(x.deletedAt).toISOString():new Date().toISOString()):null,sort_order:i,updated_by:cloudSession.user.id}));await upsertRows('campaign_reference',rows)}
  async function syncSessions(){let all=[...sessionNotes.map(x=>({...x,_del:false})),...sessionTrash.map(x=>({...x,_del:true}))],rows=all.map((x,i)=>({id:/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(x.id)?x.id:crypto.randomUUID(),campaign_id:campaignId,session_number:+x.number||0,session_date:x.date||null,title:x.title||null,body:x.body||'',is_deleted:x._del,deleted_at:x._del?(x.deletedAt&&Date.parse(x.deletedAt)?new Date(x.deletedAt).toISOString():new Date().toISOString()):null,sort_order:i,updated_by:cloudSession.user.id}));rows.forEach((r,i)=>{all[i].id=r.id});sessionNotes=all.filter(x=>!x._del).map(({_del,...x})=>x);sessionTrash=all.filter(x=>x._del).map(({_del,...x})=>x);await upsertRows('session_notes',rows)}
  async function syncAll()
  {
    if(!cloudReady||syncBusy)
        return;
    syncBusy=true;
    setSync('Syncing…');
    try
    {
        await syncContainersCharacters();
        await syncItems();
        await syncReference();
        await syncSessions();
        setSync(realtimeChannel?'Synced • Live':'Synced','ok');
        await updateVisibleFingerprint()
    }
    finally
    {
        syncBusy=false
    }
  }

  function updateBackupAccess(){
   const b=$('campaignBackupBtn');if(!b)return;
   const dm=currentRole==='dm';
   b.classList.toggle('hidden',!dm);
   b.style.display=dm?'inline-block':'none'
  }
  function bytesToBase64(bytes){
   let out='',chunk=0x8000;
   for(let i=0;i<bytes.length;i+=chunk)out+=String.fromCharCode(...bytes.subarray(i,Math.min(i+chunk,bytes.length)));
   return btoa(out)
  }
  async function backupTable(table){
   return await sb('/rest/v1/'+table+'?select=*&campaign_id=eq.'+encodeURIComponent(campaignId))
  }
  async function backupArtwork(path){
   const r=await fetch(SUPABASE_URL+'/storage/v1/object/authenticated/item-artwork/'+path,{headers:{apikey:SUPABASE_KEY,Authorization:'Bearer '+cloudSession.access_token}});
   if(!r.ok)throw new Error('Artwork backup failed for '+path+': '+await r.text());
   const blob=await r.blob();
   return {path,mimeType:blob.type||'application/octet-stream',data:bytesToBase64(new Uint8Array(await blob.arrayBuffer()))}
  }
  async function createFullCampaignBackup(){
   if(currentRole!=='dm')throw new Error('Only the DM can create a campaign backup.');
   await ensureFreshSession();
   setSync('Building backup…');
   const [campaigns,members,cs,ch,it,ref,ses,updates]=await Promise.all([
    sb('/rest/v1/campaigns?select=*&id=eq.'+encodeURIComponent(campaignId)),
    backupTable('campaign_members'),backupTable('containers'),backupTable('characters'),
    backupTable('items'),backupTable('campaign_reference'),backupTable('session_notes'),
    backupTable('session_note_updates')
   ]);
   const artwork=[];
   const paths=[...new Set((it||[]).map(x=>x.image_path).filter(Boolean))];
   for(const path of paths)artwork.push(await backupArtwork(path));
   return {format:'phandalin-5-half-full-backup',version:1,appVersion:'v128',exportedAt:new Date().toISOString(),campaignId,
    campaign:campaigns?.[0]||null,campaignMembers:members||[],containers:cs||[],characters:ch||[],items:it||[],
    campaignReference:ref||[],sessionNotes:ses||[],sessionNoteUpdates:updates||[],artwork};
  }
  async function downloadFullCampaignBackup(){
   try{
    const data=await createFullCampaignBackup();
    const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='Phandalin-5-half-full-backup-'+new Date().toISOString().slice(0,10)+'.json';
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    $('backupDialog').close();setSync('Backup downloaded','ok')
   }catch(e){console.error(e);setSync('Backup failed','bad');alert('The campaign backup could not be created. '+(e?.message||e))}
  }

  function plainFromHtml(html){
   const d=document.createElement('div');d.innerHTML=html||'';
   d.querySelectorAll('br').forEach(x=>x.replaceWith('\n'));
   d.querySelectorAll('li').forEach(x=>x.insertAdjacentText('beforeend','\n'));
   d.querySelectorAll('p,div').forEach(x=>x.insertAdjacentText('afterend','\n'));
   return (d.textContent||'').replace(/\n{3,}/g,'\n\n').trim()
  }
  function saveBlob(blob,name){
   const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;
   document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000)
  }
  async function exportCampaignNotesDocx(){
   try{
    if(currentRole!=='dm')throw new Error('Only the DM can export campaign notes.');
    if(!window.docx)throw new Error('The Word export library did not load. Please check your internet connection and reload the page.');
    setSync('Building Word export…');
    const {Document,Packer,Paragraph,TextRun,HeadingLevel}=window.docx;
    const children=[];
    children.push(new Paragraph({text:'The Phandalin 5 1/2',heading:HeadingLevel.TITLE}));
    children.push(new Paragraph({text:'Campaign Notes',heading:HeadingLevel.HEADING_1}));
    children.push(new Paragraph({text:'Exported '+new Date().toLocaleString()}));
    children.push(new Paragraph({text:'Session Notes',heading:HeadingLevel.HEADING_1}));
    const activeSessions=(sessionNotes||[]).filter(x=>!x.deleted).slice().sort((a,b)=>(+a.number||0)-(+b.number||0));
    for(const n of activeSessions){
      let title='Session '+(n.number??'');
      if(n.date)title+=' — '+n.date;
      if(n.title)title+=' — '+n.title;
      children.push(new Paragraph({text:title,heading:HeadingLevel.HEADING_2}));
      const text=plainFromHtml(n.body||n.notes||'');
      for(const line of (text||'').split('\n'))children.push(new Paragraph({children:[new TextRun(line||' ')]}));
    }
    children.push(new Paragraph({text:'Campaign Reference',heading:HeadingLevel.HEADING_1}));
    const order=['NPC','Location','Quest','Faction','Lore','General'];
    const activeRefs=(campaignNotes||[]).filter(x=>!x.deleted);
    const groups=[...order,...[...new Set(activeRefs.map(x=>x.type||'General'))].filter(x=>!order.includes(x))];
    for(const type of groups){
      const rows=activeRefs.filter(x=>(x.type||'General')===type);
      if(!rows.length)continue;
      children.push(new Paragraph({text:type,heading:HeadingLevel.HEADING_2}));
      for(const n of rows){
        children.push(new Paragraph({text:n.title||'Untitled',heading:HeadingLevel.HEADING_3}));
        const loc=Array.isArray(n.locations)?n.locations.join(', '):(n.location||'');
        if(loc)children.push(new Paragraph({children:[new TextRun({text:'Related Location(s): ',bold:true}),new TextRun(loc)]}));
        const text=plainFromHtml(n.body||'');
        for(const line of (text||'').split('\n'))children.push(new Paragraph({children:[new TextRun(line||' ')]}));
      }
    }
    const doc=new Document({sections:[{children}]});
    saveBlob(await Packer.toBlob(doc),'Phandalin-5-half-campaign-notes-'+new Date().toISOString().slice(0,10)+'.docx');
    setSync('Word export downloaded','ok')
   }catch(e){console.error(e);setSync('Export failed','bad');alert('The Word export could not be created. '+(e?.message||e))}
  }
  async function imageDataForPdf(item){
   if(!item.imagePath)return null;
   const r=await fetch(SUPABASE_URL+'/storage/v1/object/authenticated/item-artwork/'+item.imagePath,{headers:{apikey:SUPABASE_KEY,Authorization:'Bearer '+cloudSession.access_token}});
   if(!r.ok)return null;
   const blob=await r.blob();return await new Promise(resolve=>{const fr=new FileReader();fr.onload=()=>resolve(fr.result);fr.readAsDataURL(blob)})
  }
  async function exportInventoryPdf(){
   try{
    if(currentRole!=='dm')throw new Error('Only the DM can export inventory.');
    if(!window.jspdf?.jsPDF)throw new Error('The PDF export library did not load.');
    setSync('Building PDF export…');
    const {jsPDF}=window.jspdf, pdf=new jsPDF({unit:'pt',format:'letter'});
    const margin=44,w=612-margin*2;let y=48;
    const page=()=>{pdf.addPage();y=48};
    const ensure=h=>{if(y+h>748)page()};
    pdf.setFont('times','bold');pdf.setFontSize(20);pdf.text('The Phandalin 5 1/2 — Inventory',margin,y);y+=26;
    pdf.setFont('times','normal');pdf.setFontSize(9);pdf.text('Exported '+new Date().toLocaleString(),margin,y);y+=24;
    const visible=(items||[]).filter(x=>x.location!=='storage'&&x.location!=='used');
    for(const x of visible){
      ensure(110);
      pdf.setFont('times','bold');pdf.setFontSize(14);pdf.text(x.name||'Untitled Item',margin,y);y+=16;
      pdf.setFont('times','normal');pdf.setFontSize(9);
      const loc=x.location==='character'?(x.holder||'Character'):(x.container||'Shared');
      if(x.kind==='treasury'){
        pdf.text(`Treasury • ${loc}`,margin,y);y+=13;
        pdf.text(`PP ${x.pp||0}   GP ${x.gp||0}   SP ${x.sp||0}   CP ${x.cp||0}`,margin,y);y+=13;
        if(x.valuables){for(const line of pdf.splitTextToSize('Jewels & Valuables: '+plainFromHtml(x.valuables),w)){ensure(12);pdf.text(line,margin,y);y+=11}}
      }else{
        const meta=[`Qty ${x.qty??0}`,loc,x.category,x.rarity,x.identified===false?'Unidentified':'Identified'].filter(Boolean).join(' • ');
        pdf.text(meta,margin,y);y+=14;
        const img=await imageDataForPdf(x);
        if(img){try{ensure(92);pdf.addImage(img,'PNG',margin,y,72,72);y+=82}catch{}}
        const desc=plainFromHtml(x.notes||'');
        if(desc){for(const line of pdf.splitTextToSize(desc,w)){ensure(12);pdf.text(line,margin,y);y+=11}}
      }
      y+=14;pdf.setDrawColor(180);pdf.line(margin,y-7,612-margin,y-7)
    }
    pdf.save('Phandalin-5-half-inventory-'+new Date().toISOString().slice(0,10)+'.pdf');
    setSync('PDF export downloaded','ok')
   }catch(e){console.error(e);setSync('Export failed','bad');alert('The Inventory PDF could not be created. '+(e?.message||e))}
  }
  async function initSharedApp(){try{cloudSession=JSON.parse(localStorage.getItem(SB_SESSION_KEY)||'null')}catch{};if(cloudSession){try{if(cloudSession.expires_at&&cloudSession.expires_at*1000<Date.now()+30000)await refreshSession();await loadMembership();$('authGate').classList.add('hidden');await loadCloudData();await startRealtime();startSessionRefresh()}catch(e){console.warn(e);localStorage.removeItem(SB_SESSION_KEY);cloudSession=null}}}

  function nowISO(){return new Date().toISOString()}
  function ensureCollabMetadata(){
   let changed=false;
   items.forEach((x,n)=>{
    if(!x.id){x.id=crypto.randomUUID();changed=true}
    if(!x.createdAt){x.createdAt=nowISO();changed=true}
    if(!x.updatedAt){x.updatedAt=x.createdAt;changed=true}
    if(x.revision==null){x.revision=0;changed=true}
    if(x.kind!=='treasury'&&itemOrder[x.id]==null){itemOrder[x.id]=n;changed=true}
   });
   if(changed){save();saveItemOrder()}
  }

  function saveContainers(){queueCloudSync('containers')}
  function saveCharacters()
  {
    queueCloudSync('characters')
  }

  let sessionNotes=[];
  let collapsedSessions=JSON.parse(localStorage.getItem('shared-inventory-session-collapsed-v1')||'{}');
  function saveSessionNotes(){queueCloudSync('sessions')}
  function saveCollapsedSessions(){localStorage.setItem('shared-inventory-session-collapsed-v1',JSON.stringify(collapsedSessions))}
  function sesc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
  function cleanSessionHTML(html){
   let t=document.createElement('template');t.innerHTML=html||'';
   t.content.querySelectorAll('*').forEach(el=>{
     if(!['B','STRONG','I','EM','U','UL','OL','LI','P','DIV','BR'].includes(el.tagName)){el.replaceWith(...el.childNodes);return}
     [...el.attributes].forEach(a=>el.removeAttribute(a.name));
   });
   return t.innerHTML;
  }
  function sessionPlainText(html){let d=document.createElement('div');d.innerHTML=html||'';return d.textContent||''}
  function highlightSessionMatches(html,query){
   const safe=cleanSessionHTML(html||'');
   if(!query)return safe;
   const box=document.createElement('div');box.innerHTML=safe;
   const needle=String(query).trim();
   if(!needle)return safe;
   const rx=new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi');
   const walker=document.createTreeWalker(box,NodeFilter.SHOW_TEXT);
   const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
   nodes.forEach(node=>{
     if(!rx.test(node.nodeValue))return;
     rx.lastIndex=0;
     const frag=document.createDocumentFragment();let last=0;
     node.nodeValue.replace(rx,(match,offset)=>{
       frag.append(document.createTextNode(node.nodeValue.slice(last,offset)));
       const mark=document.createElement('mark');mark.className='sessionSearchHit';mark.textContent=match;frag.append(mark);
       last=offset+match.length;return match;
     });
     frag.append(document.createTextNode(node.nodeValue.slice(last)));
     node.replaceWith(frag);
   });
   return box.innerHTML;
  }
  function renderSessions(){
   let rawQ=($('sessionSearch')?.value||'').trim(),q=rawQ.toLowerCase();
   let rows=[...sessionNotes].sort((a,b)=>(+b.number||0)-(+a.number||0)||(b.date||'').localeCompare(a.date||''));
   if(q)rows=rows.filter(x=>`${x.number} ${x.title} ${x.date} ${sessionPlainText(x.body)}`.toLowerCase().includes(q));
   $('sessionList').innerHTML=rows.map((x,i)=>{
     let collapsed=q?false:!!collapsedSessions[x.id];
     return `<section class="sessionEntry ${collapsed?'collapsed':''}" data-session="${x.id}">
     <div class="sessionEntryHead"><div><div class="sessionEntryTitle">${x.number?'Session '+sesc(x.number):'Session'}${x.title?' — '+sesc(x.title):''}</div><div class="sessionMeta">${sesc(x.date||'')}</div></div>
     <div class="sessionHeadActions"><button type="button" class="btn sessionToggle" data-stoggle="${x.id}">${collapsed?'Expand':'Collapse'}</button><button type="button" class="btn sessionEdit" data-sedit="${x.id}">Edit</button></div></div>
     <div class="sessionBody">${highlightSessionMatches(x.body||'',rawQ)}</div></section>`}).join('');
   $('sessionEmpty').classList.toggle('hidden',rows.length>0);
   document.querySelectorAll('[data-sedit]').forEach(b=>b.onclick=()=>openSession(b.dataset.sedit));
   document.querySelectorAll('[data-stoggle]').forEach(b=>b.onclick=()=>{let id=b.dataset.stoggle;collapsedSessions[id]=!collapsedSessions[id];saveCollapsedSessions();renderSessions()});
  }
  $('expandAllSessions').onclick=()=>{
   sessionNotes.forEach(x=>collapsedSessions[x.id]=false);
   saveCollapsedSessions();renderSessions();
  };
  $('collapseAllSessions').onclick=()=>{
   sessionNotes.forEach(x=>collapsedSessions[x.id]=true);
   saveCollapsedSessions();renderSessions();
  };
  async function openSession(id){
   let x=sessionNotes.find(v=>String(v.id)===String(id));sessionEditBase=x?cloneEditBase(x):null;
   $('sessionId').value=x?.id||'';$('sessionNumber').value=x?.number||'';$('sessionDate').value=x?.date||'';$('sessionTitle').value=x?.title||'';
   $('sessionEditorTitle').textContent=x?'Edit Session':'New Session';$('deleteSession').classList.toggle('hidden',!x);$('sessionEditor').showModal();
   try{await window.collabSession?.open(x?.id||null,x?.body||'')}catch(e){console.error(e);$('sessionCollabStatus').textContent='Live collaboration unavailable: '+(e?.message||e)}
  }

  const saveNotes=()=>{queueCloudSync('reference')};
  function showPage(page){updateBackupAccess();currentPage=page;let inv=page==='inventory',notes=page==='notes',sess=page==='session';$('inventoryPage').classList.toggle('hidden',!inv);$('notesPage').classList.toggle('hidden',!notes);$('sessionPage').classList.toggle('hidden',!sess);$('inventoryActions').classList.toggle('hidden',!inv);$('inventoryActions').style.display=inv?'flex':'none';$('addNote').classList.toggle('hidden',!notes);$('addNote').style.display=notes?'block':'none';$('inventoryNav').classList.toggle('active',inv);$('notesNav').classList.toggle('active',notes);$('sessionNav').classList.toggle('active',sess);if(notes)renderNotes();if(sess)renderSessions()}
  function noteLocations(n){return String(n.location||'').split(',').map(x=>x.trim()).filter(Boolean)}
  function noteEsc(v){return String(v??'').replace(/[&<>"']/g,c=>({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }
  [c]))
}
function cleanNoteHTML(html){
  let t=document.createElement('template');
  t.innerHTML=html||'';
  t.content.querySelectorAll('*').forEach(el=>{
    if(!['B','STRONG','I','EM','U','UL','OL','LI','P','DIV','BR'].includes(el.tagName)){
      el.replaceWith(...el.childNodes);return
    }
    [...el.attributes].forEach(a=>el.removeAttribute(a.name));
  });
  return t.innerHTML
}
function notePlainText(v){
  let d=document.createElement('div');
  d.innerHTML=noteHTML(v);
  return d.textContent||''
}
function noteHTML(t){
  t=String(t||'');
  if(/<\/?[a-z][\s\S]*>/i.test(t))return cleanNoteHTML(t);
  let e=noteEsc(t).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/\*(.+?)\*/g,'<em>$1</em>');
  let lines=e.split('\n'),out=[],inList=false;
  for(let line of lines){
    if(/^\s*-\s+/.test(line)){
      if(!inList){
        out.push('<ul>');
        inList=true
      }
      out.push('<li>'+line.replace(/^\s*-\s+/,'')+'</li>')
    } else{
      if(inList){
        out.push('</ul>');
        inList=false
      }
      out.push(line?'<div>'+line+'</div>':'<br>')
    }
  }
  if(inList)out.push('</ul>');
  return out.join('')
}
function refreshNoteLocations(){
  const filter=$('noteLocationFilter'),list=$('noteLocationNames'),current=filter.value;
  const locs=[...new Set(campaignNotes.flatMap(noteLocations))].sort((a,b)=>a.localeCompare(b));
  filter.replaceChildren();
  let all=document.createElement('option');
  all.value='';
  all.textContent='All locations';
  filter.append(all);
  locs.forEach(v=>{
    let o=document.createElement('option');o.value=v;o.textContent=v;filter.append(o)
  });
  list.replaceChildren();
  locs.forEach(v=>{
    let o=document.createElement('option');o.value=v;list.append(o)
  });
  if(locs.includes(current))filter.value=current
}
function renderNotes(){
  refreshNoteLocations();
  const grid=$('notesGrid'),q=String($('noteSearch').value||'').toLowerCase(),type=$('noteFilter').value,locFilter=$('noteLocationFilter').value;
  const rows=campaignNotes.filter(n=>{
    const locs=String(n.location||'').split(',').map(v=>v.trim()).filter(Boolean); const d=document.createElement('div');d.innerHTML=noteHTML(n.text||''); const searchable=[n.title,n.type,n.location,d.textContent].join(' ').toLowerCase(); return (!type||n.type===type)&&(!locFilter||locs.includes(locFilter))&&(!q||searchable.includes(q));
  }).sort((x,y)=>String(x.title||'').localeCompare(String(y.title||'')));
  grid.replaceChildren();
  rows.forEach(n=>{
    const card=document.createElement('article');card.className='noteCard';card.dataset.note=n.id; const typeEl=document.createElement('div');typeEl.className='noteType';typeEl.textContent=n.type||'General';card.append(typeEl); const titleEl=document.createElement('div');titleEl.className='noteTitle';titleEl.textContent=n.title||'';card.append(titleEl); if(n.location){
      const le=document.createElement('div');le.className='noteLocation';le.textContent='📍 '+n.location;card.append(le)
    }
    const body=document.createElement('div');body.className='notePreview';body.innerHTML=noteHTML(n.text||'');card.append(body); card.addEventListener('click',()=>viewNote(n.id));grid.append(card);
  });
  $('notesEmpty').classList.toggle('hidden',rows.length>0);
  grid.classList.toggle('noteListView',notesView==='list');
  $('noteCardView').classList.toggle('active',notesView==='cards');
  $('noteListView').classList.toggle('active',notesView==='list');
}
function resetNote(n={
}){
  noteEditBase=n.id?cloneEditBase(n):null;
  $('noteId').value=n.id||'';
  $('noteTitle').value=n.title||'';
  $('noteType').value=n.type||'NPC';
  $('noteLocation').value=n.location||'';
  $('noteText').innerHTML=noteHTML(n.text||'');
  $('noteEditorTitle').textContent=n.id?'Edit Campaign Note':'Add Campaign Note';
  $('deleteNote').classList.toggle('hidden',!n.id)
}
function viewNote(id){
  let n=campaignNotes.find(x=>x.id===id);
  if(!n)return;
  selectedNote=id;
  $('noteViewType').textContent=(n.type||'General')+(n.location?' • '+n.location:'');
  $('noteViewTitle').textContent=n.title||'';
  $('noteViewBody').innerHTML=noteHTML(n.text||'');
  $('noteViewer').showModal()
}
function visible(i){
  return $('mode').value==='dm'||i.location!=='storage'
}
function filtered(){
  let q=$('search').value.toLowerCase(), c=$('category').value, o=$('owner').value;
  return items.filter(i=>visible(i)).filter(i=>{
    let tabok=tab==='all'||(tab==='storage'&&i.location==='storage')||(tab==='used'&&i.location==='used')||(tab.startsWith('container:')&&i.location==='container'&&i.container===tab.slice(10))||(tab.startsWith('char:')&&i.location==='character'&&i.holder===tab.slice(5)); return tabok && (!q||[i.name,i.category,i.holder,i.rarity,i.notes,i.valuables].join(' ').toLowerCase().includes(q)) && (!c||i.category===c) && (!o||i.holder===o);
  }).sort((a,b)=>{
    if(a.kind==='treasury'&&b.kind!=='treasury')return -1; if(b.kind==='treasury'&&a.kind!=='treasury')return 1; const oa=itemOrder[a.id],ob=itemOrder[b.id]; if(oa!=null||ob!=null)return (oa??Number.MAX_SAFE_INTEGER)-(ob??Number.MAX_SAFE_INTEGER); return items.indexOf(a)-items.indexOf(b);
  });
}
function options(){
  let cats=[...new Set(items.filter(visible).map(i=>i.category).filter(Boolean))].sort(), owners=[...new Set(items.filter(visible).map(i=>i.holder).filter(Boolean))].sort();
  $('category').innerHTML='<option value="">All categories</option>'+cats.map(x=>`<option>${esc(x)}</option>`).join('');
  $('owner').innerHTML='<option value="">All holders</option>'+owners.map(x=>`<option>${esc(x)}</option>`).join('');
}
const esc=s=>String(s||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function render(){
 document.body.classList.toggle('dm-mode',$('mode').value==='dm');

 $('containerTabs').innerHTML=containers.map(c=>`<button class="tab" data-tab="container:${esc(c)}"><span aria-hidden="true">▣</span> ${esc(c)}</button>`).join('');
 if(!$('editor').open)populateItemLocationTargets();$('location').querySelector('option[value="storage"]').hidden=$('mode').value!=='dm';
 $('treasuryLocation').innerHTML=containers.map(c=>`<option value="container:${esc(c)}">${esc(c)}</option>`).join('')+characters.map(c=>`<option value="character:${esc(c)}">${esc(c)}</option>`).join('');
 if(tab==='party') tab='container:'+(containers[0]||'Party');
 $('characterTabs').innerHTML=characters.map(c=>`<button class="tab" data-tab="char:${esc(c)}"><span aria-hidden="true">♙</span> ${esc(c)}</button>`).join('');if(!$('editor').open)populateItemLocationTargets();
 document.querySelectorAll('.dmOnly').forEach(x=>{
   const hide=$('mode').value!=='dm';
   x.classList.toggle('hidden',hide);
   if(hide) x.style.setProperty('display','none','important');
   else x.style.removeProperty('display');
 }); document.querySelectorAll('.playerOnly').forEach(x=>x.classList.toggle('hidden',$('mode').value!=='player')); $('add').classList.remove('hidden');
 if($('mode').value!=='dm'&&tab==='storage') tab='container:'+(containers[0]||'Party');
 document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x.dataset.tab===tab));
 options(); let a=filtered(); $('grid').classList.toggle('listview',inventoryView==='list'); $('grid').classList.toggle('compactview',inventoryView==='compact'); $('imageView').classList.toggle('active',inventoryView==='image'); $('listView').classList.toggle('active',inventoryView==='list'); $('compactView').classList.toggle('active',inventoryView==='compact');

 $('grid').innerHTML=a.map(i=>i.kind==='treasury'?`<article class="item treasuryCard" data-id="${i.id}"><div class="art treasuryArt"><img src="./assets/funds-icon.png" alt=""></div><div class="ibody"><div class="itop"><div class="name">${esc(i.name||'Funds & Valuables')}</div></div><div class="treasuryCoins"><div class="treasuryCoin"><b>${i.pp||0}</b><small>PP</small></div><div class="treasuryCoin"><b>${i.gp||0}</b><small>GP</small></div><div class="treasuryCoin"><b>${i.sp||0}</b><small>SP</small></div><div class="treasuryCoin"><b>${i.cp||0}</b><small>CP</small></div></div>${i.valuables?`<div class="treasuryPreview"${inventoryView==='list'?' style="font-size:9px;color:#777;opacity:.72;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;line-height:1.15;margin-top:4px"':''}>${esc(inventoryView==='list'?treasuryPreviewText(i.valuables):i.valuables)}</div>`:''}</div></article>`:`<article class="item" data-id="${i.id}"><div class="art">${i.image?`<img src="${i.image}">`:''}</div><div class="ibody"><div class="itop"><div class="name">${esc(i.name)}</div><div class="qty">×${i.qty||0}</div></div><div class="tags">${i.location==='character'&&i.holder?`<span class="tag">${esc(i.holder)}</span>`:''}<span class="tag">${i.location==='container'?esc(i.container||'Container'):i.location==='storage'?'DM Storage':i.location==='used'?'Used/Sold':i.location==='character'?'Character':''}</span>${!i.identified?'<span class="tag">Unidentified</span>':''}</div></div></article>`).join('');
 $('empty').classList.toggle('hidden',a.length>0);
 setupItemReordering(a);
}
function buildCollaborationSnapshot(){
 return {schemaVersion:COLLAB_SCHEMA_VERSION,exportedAt:nowISO(),
  items:items.map(x=>({...x,sortOrder:x.kind==='treasury'?-1:(itemOrder[x.id]??0)})),
  containers:[...containers],characters:[...characters],
  campaignReference:campaignNotes,sessionNotes:sessionNotes};
}

function setupItemReordering(displayed){
 const grid=$('grid');
 const normal=[...grid.querySelectorAll('.item:not(.treasuryCard)')];
 normal.forEach(el=>{
   el.draggable=true;
   el.setAttribute('title','Drag to reorder');
   el.addEventListener('dragstart',e=>{
     el.classList.add('dragging');
     e.dataTransfer.effectAllowed='move';
     e.dataTransfer.setData('text/plain',el.dataset.id);
   });
   el.addEventListener('dragend',()=>{
     el.classList.remove('dragging');
     grid.querySelectorAll('.dragOver').forEach(x=>x.classList.remove('dragOver'));
   });
   el.addEventListener('dragover',e=>{
     e.preventDefault();
     if(grid.querySelector('.dragging')!==el)el.classList.add('dragOver');
   });
   el.addEventListener('dragleave',()=>el.classList.remove('dragOver'));
   el.addEventListener('drop',e=>{
     e.preventDefault();e.stopPropagation();el.classList.remove('dragOver');
     const from=e.dataTransfer.getData('text/plain'),to=el.dataset.id;
     reorderDisplayedItems(from,to,displayed);
   });
   el.onclick=()=>view(el.dataset.id);
 });
 grid.querySelectorAll('.treasuryCard').forEach(el=>{el.draggable=false;el.onclick=()=>view(el.dataset.id)});
 // Touch/pointer support: press and drag a card to reorder on phones/tablets.
 normal.forEach(el=>{
   let timer=null,active=false;
   const start=e=>{
     if(e.pointerType==='mouse')return;
     timer=setTimeout(()=>{active=true;el.classList.add('dragging','touchDragging');el.setPointerCapture?.(e.pointerId)},350);
   };
   const move=e=>{
     if(!active)return;
     e.preventDefault();
     const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('.item:not(.treasuryCard)');
     grid.querySelectorAll('.dragOver').forEach(x=>x.classList.remove('dragOver'));
     if(target&&target!==el)target.classList.add('dragOver');
   };
   const end=e=>{
     clearTimeout(timer);
     if(!active)return;
     active=false;el.classList.remove('dragging','touchDragging');
     const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('.item:not(.treasuryCard)');
     grid.querySelectorAll('.dragOver').forEach(x=>x.classList.remove('dragOver'));
     if(target&&target!==el)reorderDisplayedItems(el.dataset.id,target.dataset.id,displayed);
   };
   el.addEventListener('pointerdown',start);
   el.addEventListener('pointermove',move,{passive:false});
   el.addEventListener('pointerup',end);
   el.addEventListener('pointercancel',()=>{clearTimeout(timer);active=false;el.classList.remove('dragging','touchDragging')});
 });
}
function reorderDisplayedItems(fromId,toId,displayed){
 if(!fromId||!toId||fromId===toId)return;
 const ids=displayed.filter(i=>i.kind!=='treasury').map(i=>i.id);
 const from=ids.indexOf(fromId),to=ids.indexOf(toId);
 if(from<0||to<0)return;
 ids.splice(to,0,ids.splice(from,1)[0]);
 ids.forEach((id,n)=>itemOrder[id]=n);
 saveItemOrder();render();
}
function resetForm(i={}){
 itemEditBase=i.id?cloneEditBase(i):null;itemLocationTouched=false;
 $('id').value=i.id||'';$('name').value=i.name||'';$('cat').value=i.category||'';$('qty').value=i.qty??1;$('location').value=i.location||'container';populateItemLocationTargets(i.container||containers[0]||'',i.holder||'');$('itemContainer').value=i.container||containers[0]||'';$('holder').value=i.holder||'';updateItemLocationFields();$('rarity').value=i.rarity||'';$('notes').value=i.notes||'';$('identified').checked=i.identified!==false;$('image').value='';pendingImage=i.image||'';$('imageStatus').textContent=pendingImage?'Current image loaded':'No image selected';$('pasteImage').textContent=pendingImage?'Image loaded — paste another to replace it':'Click here, then paste an image (Ctrl/Cmd+V)';updateImagePreview();$('delete').classList.toggle('hidden',!i.id||$('mode').value!=='dm');$('formTitle').textContent=i.id?'Edit Item':'Add Item';
}
function populateItemViewer(id,openDialog=false){let i=items.find(x=>x.id===id);if(!i)return false;selected=id;if(i.kind==='treasury'){
 $('vimage').classList.remove('hidden');
 $('playerRemove').classList.add('hidden');$('edit').classList.add('hidden');$('editTreasury').classList.remove('hidden');
 $('vname').textContent=i.name||'Funds & Valuables';
 $('vmeta').textContent=i.location==='character'?(i.holder||'Character'):(i.container||'Container');
 $('vimage').innerHTML=`<div class="openedTreasuryCoins">
   <div><b>${i.pp||0}</b><small>PP</small></div>
   <div><b>${i.gp||0}</b><small>GP</small></div>
   <div><b>${i.sp||0}</b><small>SP</small></div>
   <div><b>${i.cp||0}</b><small>CP</small></div>
 </div>`;
 $('vnotes').innerHTML=i.valuables
   ? '<div class="openedTreasuryLabel">Jewels &amp; Valuables</div><div class="openedTreasuryValuables"></div>'
   : '<div class="openedTreasuryEmpty">No jewels or valuables listed.</div>';
 if(i.valuables)$('vnotes').querySelector('.openedTreasuryValuables').textContent=i.valuables;
 if(openDialog&&!$('viewer').open)$('viewer').showModal();return true;
}$('editTreasury').classList.add('hidden');$('edit').classList.remove('hidden');$('playerRemove').classList.toggle('hidden',$('mode').value!=='player'||i.location==='used');$('vname').textContent=i.name;$('vmeta').textContent=[i.category,i.rarity,i.location==='character'?i.holder:i.location==='container'?(i.container||'Container'):i.location==='used'?'Used/Sold':'DM Storage','Qty '+i.qty].filter(Boolean).join(' • ');$('vimage').innerHTML=i.image?`<img class="fullItemImage" src="${i.image}" alt="${esc(i.name)}">`:'';$('vimage').classList.toggle('hidden',!i.image);$('vnotes').textContent=($('mode').value==='player'&&!i.identified)?'This item has not been identified yet.':(i.notes||'No notes.');if(openDialog&&!$('viewer').open)$('viewer').showModal();return true}
function view(id){populateItemViewer(id,true)}
function refreshOpenItemViewer(){
 if(!$('viewer').open||!selected)return;
 const current=items.find(x=>x.id===selected);
 if(!current){$('viewer').close();selected=null;return}
 populateItemViewer(selected,false);
}

function resetTreasury(i={}){treasuryEditBase=i.id?cloneEditBase(i):null;$('treasuryId').value=i.id||'';$('treasuryName').value=i.name||'Funds & Valuables';$('treasuryPP').value=i.pp||0;$('treasuryGP').value=i.gp||0;$('treasurySP').value=i.sp||0;$('treasuryCP').value=i.cp||0;$('treasuryValuables').value=i.valuables||'';$('deleteTreasury').classList.toggle('hidden',!i.id||$('mode').value!=='dm');$('treasuryTitle').textContent=i.id?'Edit Treasury':'Add Treasury';let loc=i.location==='container'?'container:'+(i.container||''):i.location==='character'?'character:'+(i.holder||''):'';if(loc&&[...$('treasuryLocation').options].some(o=>o.value===loc))$('treasuryLocation').value=loc;else if(tab.startsWith('container:'))$('treasuryLocation').value=tab;else if(tab.startsWith('char:'))$('treasuryLocation').value='character:'+tab.slice(5)}
$('addTreasury').onclick=()=>{resetTreasury();$('treasuryEditor').showModal()};$('cancelTreasury').onclick=()=>$('treasuryEditor').close();$('editTreasury').onclick=()=>{let i=items.find(x=>x.id===selected);$('viewer').close();resetTreasury(i);$('treasuryEditor').showModal()};$('treasuryForm').onsubmit=async e=>{e.preventDefault();try{let id=$('treasuryId').value;if(id&&treasuryEditBase)await refreshIfRevisionChanged('items',id,treasuryEditBase.revision);let latest=items.find(x=>x.id===id),lv=$('treasuryLocation').value,isChar=lv.startsWith('character:'),mine={id:latest?.id||crypto.randomUUID(),createdAt:latest?.createdAt||nowISO(),updatedAt:nowISO(),revision:(latest?.revision||0)+1,kind:'treasury',name:$('treasuryName').value.trim()||'Funds & Valuables',pp:Math.max(0,+$('treasuryPP').value||0),gp:Math.max(0,+$('treasuryGP').value||0),sp:Math.max(0,+$('treasurySP').value||0),cp:Math.max(0,+$('treasuryCP').value||0),valuables:$('treasuryValuables').value.trim(),location:isChar?'character':'container',holder:isChar?lv.slice(10):'',container:isChar?'':lv.slice(10),category:'',rarity:'',notes:'',qty:0,identified:true,image:latest?.image||'',imagePath:latest?.imagePath||''};let obj=mine;if(id&&treasuryEditBase&&latest&&latest.revision!==treasuryEditBase.revision){const fields=['name','pp','gp','sp','cp','valuables','location','holder','container'],labels={name:'Name',pp:'Platinum',gp:'Gold',sp:'Silver',cp:'Copper',valuables:'Jewels & Valuables',location:'Location',holder:'Character',container:'Container'};const yours=fieldChanges(treasuryEditBase,mine,fields),theirs=fieldChanges(treasuryEditBase,latest,fields),overlap=yours.filter(f=>theirs.includes(f)&&!sameVal(mine[f],latest[f]));if(overlap.length){const choice=await askConflict(treasuryEditBase,latest,mine,fields,labels);if(choice==='cancel')return;obj=choice==='merge'?mergeEdits(treasuryEditBase,latest,mine,fields):{...latest,...mine}}else obj=mergeEdits(treasuryEditBase,latest,mine,fields);obj.updatedAt=nowISO();obj.revision=(latest.revision||0)+1}items=latest?items.map(x=>x.id===obj.id?obj:x):[...items,obj];save();$('treasuryEditor').close();render()}catch(err){console.error(err);alert('The Treasury could not be saved. '+(err?.message||err))}};$('deleteTreasury').onclick=async()=>{let id=$('treasuryId').value;if(!id||currentRole!=='dm')return;if(!confirm('Delete this Treasury?'))return;setSync('Deleting…');try{await sb('/rest/v1/items?id=eq.'+encodeURIComponent(id)+'&campaign_id=eq.'+encodeURIComponent(campaignId),{method:'DELETE'});items=items.filter(x=>x.id!==id);delete itemOrder[id];saveItemOrder();$('treasuryEditor').close();render();setSync('Synced','ok')}catch(e){console.error(e);setSync('Delete failed','bad');alert('The Treasury could not be permanently deleted. It has not been removed from the shared campaign.');try{await loadCloudData()}catch(loadErr){console.error(loadErr)}}};
function populateItemLocationTargets(containerValue='',holderValue=''){
 const c=$('itemContainer'),h=$('holder');
 const wantedContainer=containerValue||c.value||'',wantedHolder=holderValue||h.value||'';
 c.innerHTML=containers.map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('');
 h.innerHTML='<option value="">Choose a character</option>'+characters.map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('');
 if(wantedContainer&&containers.includes(wantedContainer))c.value=wantedContainer;
 if(wantedHolder&&characters.includes(wantedHolder))h.value=wantedHolder;
}
function updateItemLocationFields(){
 const loc=$('location').value;
 populateItemLocationTargets($('itemContainer').value,$('holder').value);
 $('containerField').classList.toggle('hidden',loc!=='container');
 $('holderField').classList.toggle('hidden',loc!=='character');
 $('itemContainer').disabled=loc!=='container';
 $('holder').disabled=loc!=='character';
 if(loc==='container'&&!$('itemContainer').value&&containers.length)$('itemContainer').value=containers[0];
 if(loc==='character'&&!$('holder').value&&characters.length)$('holder').value=characters[0];
}$('location').onchange=()=>{itemLocationTouched=true;updateItemLocationFields()};$('itemContainer').onchange=()=>{itemLocationTouched=true};$('holder').onchange=()=>{itemLocationTouched=true};
$('add').onclick=()=>{resetForm({location:'container',container:containers[0]||'',qty:1,identified:true});if($('mode').value==='player'&&$('location').value==='storage'){$('location').value='container';updateItemLocationFields();}$('editor').showModal()}
$('cancel').onclick=()=>$('editor').close();$('closeView').onclick=()=>$('viewer').close();
$('edit').onclick=()=>{let i=items.find(x=>x.id===selected);$('viewer').close();resetForm(i);$('editor').showModal()}
$('playerRemove').onclick=()=>{
    let i=items.find(x=>x.id===selected);
    if(!i)
        return;
    let total=Math.max(1,+i.qty||1),removeQty=1;
    if(total>1)
    {
        let raw=prompt('How many of “'+(i.name||'this item')+'” do you want to move to Used/Sold?\n\nAvailable: '+total,'1');
        if(raw===null)
            return;
        removeQty=parseInt(raw,10);
        if(!Number.isInteger(removeQty)||removeQty<1||removeQty>total)
        {
            alert('Please enter a number from 1 to '+total+'.');
            return;
        }
    }
    else if(!confirm('Move “'+(i.name||'this item')+'” to Used/Sold?'))
        return;
    if(removeQty===total)
    {
        items=items.map(x=>x.id===selected?{...x,location:'used',container:'',holder:''}:x);
    }
    else
    {
        let remaining={...i,qty:total-removeQty};
        let removed={...i,id:crypto.randomUUID(),qty:removeQty,location:'used',container:'',holder:''};
        items=items.map(x=>x.id===selected?remaining:x);
        items.push(removed);
    }
    save();
    $('viewer').close();
    tab='used';render()
};
$('delete').onclick=async()=>{
    let id=$('id').value;
    if(!id||currentRole!=='dm')
        return;
    if(!confirm('Delete this item?'))
        return;
    setSync('Deleting…');
    try
    {
        await sb('/rest/v1/items?id=eq.'+encodeURIComponent(id)+'&campaign_id=eq.'+encodeURIComponent(campaignId),{method:'DELETE'});
        items=items.filter(x=>x.id!==id);
        delete itemOrder[id];
        saveItemOrder();
        $('editor').close();
        render();
        setSync('Synced','ok')
    }
    catch(e)
    {
        console.error(e);
        setSync('Delete failed','bad');
        alert('The item could not be permanently deleted. It has not been removed from the shared campaign.');
        try
        {
            await loadCloudData()
        }
        catch(loadErr)
        {
            console.error(loadErr)
        }
    }
}
const fileToData=f=>new Promise(r=>{let rd=new FileReader();rd.onload=()=>r(rd.result);rd.readAsDataURL(f)});
function updateImagePreview(){$('imagePreview').innerHTML=pendingImage?`<img src="${pendingImage}" alt="Item image preview">`:'Image preview will appear here'}
$('chooseImage').onclick=()=>$('image').click();
$('image').onchange=async()=>{let f=$('image').files[0];if(!f)return;pendingImage=await fileToData(f);$('imageStatus').textContent='Image ready';$('pasteImage').textContent='Image loaded — paste another to replace it';updateImagePreview()};
$('pasteImage').onclick=()=>{$('pasteImage').focus()};
$('pasteImage').addEventListener('paste',async e=>{let file=[...(e.clipboardData?.items||[])].find(x=>x.type.startsWith('image/'))?.getAsFile();if(!file){$('imageStatus').textContent='Clipboard did not contain an image';return;}e.preventDefault();pendingImage=await fileToData(file);$('imageStatus').textContent='Pasted image ready';$('pasteImage').textContent='Image pasted — paste another to replace it';updateImagePreview()});
async function saveItemEdit(){
 try{
   const form=$('form');if(!form.checkValidity()){form.reportValidity();return}
   const id=$('id').value;if(id&&itemEditBase)await refreshIfRevisionChanged('items',id,itemEditBase.revision);
   const latest=items.find(x=>x.id===id);
   let img=pendingImage||latest?.image||'',f=$('image').files&&$('image').files[0];if(f)img=await fileToData(f);const artworkChanged=!!f||img!==(latest?.image||'');
   let loc=$('location').value,container=loc==='container'?$('itemContainer').value:'',holder=loc==='character'?$('holder').value:'';
   if(id&&itemEditBase&&!itemLocationTouched){loc=itemEditBase.location;container=itemEditBase.container||'';holder=itemEditBase.holder||''}
   if(loc==='character'&&!characters.includes(holder)){alert('Please choose a character from the Character dropdown.');return}
   if(loc==='container'&&!containers.includes(container)){alert('Please choose a container from the Container dropdown.');return}
   let mine={id:latest?.id||crypto.randomUUID(),createdAt:latest?.createdAt||nowISO(),updatedAt:nowISO(),revision:(latest?.revision||0)+1,name:$('name').value.trim(),category:$('cat').value.trim(),qty:Math.max(0,+$('qty').value||0),location:loc,container,holder,rarity:$('rarity').value.trim(),notes:$('notes').value.trim(),identified:$('identified').checked,image:img,imagePath:artworkChanged?'':(latest?.imagePath||'')};
   let obj=mine;
   if(id&&itemEditBase&&latest&&latest.revision!==itemEditBase.revision){const fields=['name','category','qty','location','container','holder','rarity','notes','identified'],labels={name:'Name',category:'Category',qty:'Quantity',location:'Location',container:'Container',holder:'Character',rarity:'Rarity',notes:'Description',identified:'Identified'};const yours=fieldChanges(itemEditBase,mine,fields),theirs=fieldChanges(itemEditBase,latest,fields),overlap=yours.filter(f=>theirs.includes(f)&&!sameVal(mine[f],latest[f]));if(overlap.length){const choice=await askConflict(itemEditBase,latest,mine,fields,labels);if(choice==='cancel')return;obj=choice==='merge'?mergeEdits(itemEditBase,latest,mine,fields):{...latest,...mine}}else obj=mergeEdits(itemEditBase,latest,mine,fields);if(artworkChanged){obj.image=img;obj.imagePath=''}else{obj.image=latest.image;obj.imagePath=latest.imagePath}obj.updatedAt=nowISO();obj.revision=(latest.revision||0)+1}
   const ix=items.findIndex(x=>x.id===obj.id);if(ix>=0)items[ix]=obj;else items.push(obj);save();$('editor').close();render();
 }catch(err){console.error(err);alert('The item could not be saved. '+(err?.message||err))}
}
$('saveItem').onclick=e=>{e.preventDefault();saveItemEdit()};
$('form').onsubmit=e=>{e.preventDefault();saveItemEdit()};
$('tabs').onclick=e=>{let x=e.target.closest('.tab');if(!x||x.id==='manageCharacters')return;tab=x.dataset.tab;render()};
$('manageContainers').onclick=()=>{renderContainers();$('containerManager').showModal()};
$('closeContainers').onclick=()=>$('containerManager').close();
function renderContainers(){
 $('containerList').innerHTML=containers.length?containers.map(c=>`<div style="display:grid;grid-template-columns:1fr auto auto;align-items:center;gap:8px;padding:9px 0;border-bottom:1px solid var(--line)"><input class="containerRename" data-old="${esc(c)}" value="${esc(c)}"><button class="btn renameContainer" data-old="${esc(c)}" type="button">Rename</button><button class="btn danger removeContainer" data-name="${esc(c)}" type="button">Delete</button></div>`).join(''):'<div class="dmnote">No containers yet. Add one below.</div>';
 document.querySelectorAll('.renameContainer').forEach(b=>b.onclick=()=>{let old=b.dataset.old, inp=document.querySelector(`.containerRename[data-old="${CSS.escape(old)}"]`), n=inp.value.trim();if(!n||n===old)return;if(containers.some(c=>c.toLowerCase()===n.toLowerCase())){alert('That container already exists.');return;}containers=containers.map(c=>c===old?n:c);items=items.map(i=>i.location==='container'&&i.container===old?{...i,container:n}:i);if(tab==='container:'+old)tab='container:'+n;saveContainers();save();renderContainers();render()});
 document.querySelectorAll('.removeContainer').forEach(b=>b.onclick=()=>{let n=b.dataset.name,count=items.filter(i=>i.location==='container'&&i.container===n).length;if(count&& !confirm(`${n} contains ${count} item${count===1?'':'s'}. Deleting the container will move those items to DM Storage. Continue?`))return;if(!count&&!confirm(`Delete ${n}?`))return;items=items.map(i=>i.location==='container'&&i.container===n?{...i,location:'storage',container:''}:i);containers=containers.filter(c=>c!==n);if(tab==='container:'+n)tab=containers.length?'container:'+containers[0]:'all';saveContainers();save();renderContainers();render()});
}
$('addContainer').onclick=()=>{let n=$('newContainerName').value.trim();if(!n)return;if(containers.some(c=>c.toLowerCase()===n.toLowerCase())){alert('That container already exists.');return;}containers.push(n);saveContainers();$('newContainerName').value='';renderContainers();render()};
$('newContainerName').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('addContainer').click()}});
$('manageCharacters').onclick=()=>{renderCharacters();$('characterManager').showModal()};
$('closeCharacters').onclick=()=>$('characterManager').close();
function renderCharacters(){
 $('characterList').innerHTML=characters.length?characters.map(c=>`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 0;border-bottom:1px solid var(--line)"><strong>${esc(c)}</strong><button class="btn danger removeCharacter" data-name="${esc(c)}" type="button">Remove</button></div>`).join(''):'<div class="dmnote">No characters added yet.</div>';
 document.querySelectorAll('.removeCharacter').forEach(b=>b.onclick=()=>{
    let n=b.dataset.name;
    if(items.some(i=>i.location==='character'&&i.holder===n))
    {
        if(!confirm(n+' currently has items. Removing the character tab will not delete those items. Continue?'))
        return;
    }
    characters=characters.filter(c=>c!==n);
    saveCharacters();
    if(tab==='char:'+n)
        tab='party';
    renderCharacters();
    render()
 });
}
$('addCharacter').onclick=()=>{let n=$('newCharacterName').value.trim();if(!n)return;if(characters.some(c=>c.toLowerCase()===n.toLowerCase())){alert('That character already exists.');return;}characters.push(n);characters.sort((a,b)=>a.localeCompare(b));saveCharacters();$('newCharacterName').value='';renderCharacters();render()};
$('newCharacterName').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('addCharacter').click()}});

$('inventoryNav').onclick=()=>showPage('inventory');$('notesNav').onclick=()=>showPage('notes');$('sessionNav').onclick=()=>showPage('session');$('addSession').onclick=()=>openSession();let sessionSelection=null;
function rememberSessionSelection(){let sel=window.getSelection();if(sel&&sel.rangeCount&&$('sessionBody').contains(sel.anchorNode))sessionSelection=sel.getRangeAt(0).cloneRange()}
function sessionCommand(cmd){
 let ed=$('sessionBody');ed.focus();
 if(sessionSelection){let sel=window.getSelection();sel.removeAllRanges();sel.addRange(sessionSelection)}
 document.execCommand(cmd,false,null);rememberSessionSelection()
}
$('sessionBody').addEventListener('keyup',rememberSessionSelection);
$('sessionBody').addEventListener('mouseup',rememberSessionSelection);
$('sessionSearch').oninput=renderSessions;$('saveSession').onclick=async()=>{try{let id=$('sessionId').value;let collaborativeBody=window.collabSession?.getHTML?.()||'';if(id&&sessionEditBase)await refreshIfRevisionChanged('session_notes',id,sessionEditBase.revision);let latest=sessionNotes.find(x=>String(x.id)===String(id)),mine={id:id||crypto.randomUUID(),number:$('sessionNumber').value,date:$('sessionDate').value,title:$('sessionTitle').value.trim(),body:collaborativeBody,revision:(latest?.revision||0)+1,updatedAt:nowISO()},r=mine;if(id&&sessionEditBase&&latest){const fields=['number','date','title'],labels={number:'Session Number',date:'Date',title:'Title'};const yours=fieldChanges(sessionEditBase,mine,fields),theirs=fieldChanges(sessionEditBase,latest,fields),overlap=yours.filter(f=>theirs.includes(f)&&!sameVal(mine[f],latest[f]));if(overlap.length){const choice=await askConflict(sessionEditBase,latest,mine,fields,labels);if(choice==='cancel')return;r=choice==='merge'?mergeEdits(sessionEditBase,latest,mine,fields):{...latest,...mine}}else r=mergeEdits(sessionEditBase,latest,mine,fields);r.body=collaborativeBody;r.revision=(latest.revision||0)+1;r.updatedAt=nowISO()}if(id){let i=sessionNotes.findIndex(x=>String(x.id)===String(id));if(i>=0)sessionNotes[i]=r}else sessionNotes.push(r);saveSessionNotes();$('sessionEditor').close();await window.collabSession?.close?.();renderSessions()}catch(err){console.error(err);alert('The session note could not be saved. '+(err?.message||err))}};$('deleteSession').onclick=()=>{let id=$('sessionId').value;if(id&&confirm('Move this session note to Trash?')){let x=sessionNotes.find(v=>String(v.id)===String(id));if(x)sessionTrash.push({...x,deletedAt:new Date().toLocaleString()});sessionNotes=sessionNotes.filter(x=>String(x.id)!==String(id));saveSessionNotes();saveTrash();$('sessionEditor').close();window.collabSession?.close?.();renderSessions()}};
if($('referenceTrashBtn'))$('referenceTrashBtn').onclick=()=>openTrash('reference');if($('sessionTrashBtn'))$('sessionTrashBtn').onclick=()=>openTrash('session');if($('closeTrash'))$('closeTrash').onclick=()=>$('trashDialog').close();$('addNote').onclick=()=>{resetNote();$('noteEditor').showModal()};$('cancelNote').onclick=()=>$('noteEditor').close();$('closeNote').onclick=()=>$('noteViewer').close();
$('editNote').onclick=()=>{let n=campaignNotes.find(x=>x.id===selectedNote);$('noteViewer').close();resetNote(n);$('noteEditor').showModal()};
$('trashNoteFromViewer').onclick=()=>{
 let id=selectedNote,x=campaignNotes.find(v=>v.id===id);
 if(!x)return;
 if(confirm('Move this campaign reference note to Trash?')){
   referenceTrash.push({...x,deletedAt:new Date().toLocaleString()});
   campaignNotes=campaignNotes.filter(v=>v.id!==id);
   saveNotes();saveTrash();$('noteViewer').close();renderNotes()
 }
};
$('noteForm').onsubmit=async e=>{e.preventDefault();try{let id=$('noteId').value;if(id&&noteEditBase)await refreshIfRevisionChanged('campaign_reference',id,noteEditBase.revision);let latest=campaignNotes.find(x=>x.id===id),mine={id:latest?.id||crypto.randomUUID(),title:$('noteTitle').value.trim(),type:$('noteType').value,location:$('noteLocation').value.trim(),text:cleanNoteHTML($('noteText').innerHTML),revision:(latest?.revision||0)+1,updatedAt:nowISO()},n=mine;if(id&&noteEditBase&&latest&&latest.revision!==noteEditBase.revision){const fields=['title','type','location','text'],labels={title:'Title',type:'Type',location:'Related Locations',text:'Description'};const yours=fieldChanges(noteEditBase,mine,fields),theirs=fieldChanges(noteEditBase,latest,fields),overlap=yours.filter(f=>theirs.includes(f)&&!sameVal(mine[f],latest[f]));if(overlap.length){const choice=await askConflict(noteEditBase,latest,mine,fields,labels);if(choice==='cancel')return;n=choice==='merge'?mergeEdits(noteEditBase,latest,mine,fields):{...latest,...mine}}else n=mergeEdits(noteEditBase,latest,mine,fields);n.revision=(latest.revision||0)+1;n.updatedAt=nowISO()}campaignNotes=latest?campaignNotes.map(x=>x.id===n.id?n:x):[...campaignNotes,n];saveNotes();$('noteEditor').close();renderNotes()}catch(err){console.error(err);alert('The campaign reference note could not be saved. '+(err?.message||err))}};
$('deleteNote').onclick=()=>{let id=$('noteId').value;if(confirm('Move this campaign reference note to Trash?')){let x=campaignNotes.find(v=>v.id===id);if(x)referenceTrash.push({...x,deletedAt:new Date().toLocaleString()});campaignNotes=campaignNotes.filter(x=>x.id!==id);saveNotes();saveTrash();$('noteEditor').close();renderNotes()}};
$('noteSearch').oninput=renderNotes;$('noteFilter').oninput=renderNotes;$('noteLocationFilter').oninput=renderNotes;$('noteCardView').onclick=()=>{notesView='cards';localStorage.setItem('shared-inventory-notes-view-v1',notesView);renderNotes()};$('noteListView').onclick=()=>{notesView='list';localStorage.setItem('shared-inventory-notes-view-v1',notesView);renderNotes()};
let noteSelection=null;
function rememberNoteSelection(){let sel=window.getSelection();if(sel&&sel.rangeCount&&$('noteText').contains(sel.anchorNode))noteSelection=sel.getRangeAt(0).cloneRange()}
function noteCommand(cmd){let ed=$('noteText');ed.focus();if(noteSelection){let sel=window.getSelection();sel.removeAllRanges();sel.addRange(noteSelection)}document.execCommand(cmd,false,null);rememberNoteSelection()}
$('noteText').addEventListener('keyup',rememberNoteSelection);$('noteText').addEventListener('mouseup',rememberNoteSelection);
for(const [id,cmd] of [['noteBold','bold'],['noteItalic','italic'],['noteUnderline','underline'],['noteBullet','insertUnorderedList']]){$(id).onmousedown=e=>e.preventDefault();$(id).onclick=()=>noteCommand(cmd)}
$('imageView').onclick=()=>{inventoryView='image';localStorage.setItem('shared-inventory-view-v1',inventoryView);render()};
$('listView').onclick=()=>{inventoryView='list';localStorage.setItem('shared-inventory-view-v1',inventoryView);render()}; $('compactView').onclick=()=>{inventoryView='compact';localStorage.setItem('shared-inventory-view-v1',inventoryView);render()};
['search','category','owner','mode'].forEach(id=>$(id).oninput=render);

$('campaignBackupBtn').onclick=()=>{if(currentRole==='dm')$('backupDialog').showModal()};
$('backupClose').onclick=()=>$('backupDialog').close();
$('downloadCampaignBackup').onclick=downloadFullCampaignBackup;
$('downloadCampaignNotesDocx').onclick=exportCampaignNotesDocx;
$('downloadInventoryPdf').onclick=exportInventoryPdf;
updateBackupAccess();
$('authForm').onsubmit=async e=>{e.preventDefault();$('authError').textContent='';try{await signIn($('authEmail').value.trim(),$('authPassword').value);await loadMembership();$('authGate').classList.add('hidden');await loadCloudData();await startRealtime();startSessionRefresh()}catch(err){$('authError').textContent=err.message||'Could not sign in.'}};
$('signOut').onclick=async()=>{stopSessionRefresh();stopRealtime();try{await fetch(SUPABASE_URL+'/auth/v1/logout',{method:'POST',headers:sbHeaders()})}catch{}localStorage.removeItem(SB_SESSION_KEY);location.reload()};
$('syncNow').onclick=()=>loadCloudData().catch(e=>{console.error(e);setSync('Sync error','bad');alert('Could not sync: '+e.message)});
showPage('inventory');ensureCollabMetadata();
render();
initSharedApp();
if('serviceWorker' in navigator) window.addEventListener('load',()=>navigator.serviceWorker.register('./service-worker.js'));

// Collaborative Session Notes bridge. The Yjs module below uses the existing authenticated API.
window.collabApi={
 get campaignId(){return campaignId},
 get userId(){return cloudSession?.user?.id||null},
 get displayName(){return currentDisplayName||currentRole||'Player'},
 sb
};