import * as Y from 'https://esm.sh/yjs@13.6.27';
const $id=id=>document.getElementById(id);
let doc=null,ytext=null,quill=null,noteId=null,applyingRemote=false,seen=new Set(),snapshotTimer=null,pollTimer=null,lastRowId=0;
const toB64=u8=>{
  let s='';
  for(let i=0;i<u8.length;i+=0x8000)
    s+=String.fromCharCode(...u8.subarray(i,i+0x8000));
  return btoa(s)
};
const fromB64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function fetchRows(id,after=0){
  return await window.collabApi.sb('/rest/v1/session_note_updates?select=id,update_data,is_seed&session_note_id=eq.'+encodeURIComponent(id)+(after?'&id=gt.'+encodeURIComponent(after):'')+'&order=id.asc')||[]
}
async function postUpdate(update,isSeed=false){
  const row={
    campaign_id:window.collabApi.campaignId,session_note_id:noteId,update_data:toB64(update),is_seed:isSeed,created_by:window.collabApi.userId
  };
  try{
    const saved=await window.collabApi.sb('/rest/v1/session_note_updates',{
      method:'POST',headers:{
        'Prefer':'return=representation'
      },body:JSON.stringify(row)
    });
    for(const r of (saved||[]))seen.add(String(r.id));
    return saved
  }  catch(e){
    if(isSeed&&/duplicate|unique|23505/i.test(String(e?.message||e)))return null;
    throw e
  }
}
function html(){
  return quill?.root?.innerHTML===' <p><br></p>'?'':(quill?.root?.innerHTML||'')
}
function scheduleSnapshot(){
  clearTimeout(snapshotTimer);
  snapshotTimer=setTimeout(async()=>{
    if(!noteId||!quill)return;try{
      await window.collabApi.sb('/rest/v1/session_notes?id=eq.'+encodeURIComponent(noteId)+'&campaign_id=eq.'+encodeURIComponent(window.collabApi.campaignId),{
        method:'PATCH',headers:{
          'Prefer':'return=minimal'
        },body:JSON.stringify({
          body:quill.root.innerHTML,updated_by:window.collabApi.userId
        })
      })
    } catch(e){
      console.warn('Collaborative note snapshot failed',e)
    }
  },900)
}
let pollBusy=false;
async function pollRemoteUpdates(){
  if(!doc||!noteId||pollBusy)return;
  pollBusy=true;
  try{
    const rows=await fetchRows(noteId,lastRowId);
    for(const r of rows){
      const rowId=Number(r.id)||0;
      if(!seen.has(String(r.id))){
        seen.add(String(r.id));
        Y.applyUpdate(doc,fromB64(r.update_data),'remote')
      }
      lastRowId=Math.max(lastRowId,rowId);
    }
  } catch(e){
    console.warn('Collaborative note polling failed',e)
  }  finally{
    pollBusy=false
  }
}
function startCollabPolling(){
  clearInterval(pollTimer);
  pollTimer=setInterval(pollRemoteUpdates,300)
}
function bind(){
  quill.on('text-change',(delta,old,source)=>{
    if(source!=='user'||applyingRemote)return;doc.transact(()=>ytext.applyDelta(delta.ops),'quill-local')
  });
  ytext.observe(evt=>{
    if(evt.transaction.origin==='quill-local')return; applyingRemote=true; try{
      // Apply the Yjs-generated delta directly. Because this delta is computed
      // against the current CRDT state, concurrent local insertions/deletions are
      // transformed rather than replacing the user's in-progress editor contents.
      quill.updateContents(evt.delta,'silent');
    } finally{
      applyingRemote=false
    }
  });
  doc.on('update',async(update,origin)=>{
    if(origin!=='quill-local')return;try{
      await postUpdate(update,false);scheduleSnapshot()
    } catch(e){
      console.error(e);$id('sessionCollabStatus').textContent='Live sync error: '+(e?.message||e)
    }
  });
}
async function createEditor(id,initialHtml){
  noteId=id;
  seen.clear();
  lastRowId=0;
  doc=new Y.Doc();
  ytext=doc.getText('quill');
  const host=$id('sessionBody');
  host.innerHTML='<div id="sessionQuill"></div>';
  quill=new window.Quill('#sessionQuill',{
    theme:'snow',placeholder:"Write the party's notes for this session…",modules:{
      toolbar:[['bold','italic','underline'],[{
        list:'bullet'
      }]],history:{
        userOnly:true
      }
    }
  });
  if(!id){
    if(initialHtml){
      const d=quill.clipboard.convert(initialHtml);
      quill.setContents(d,'silent')
    }
    $id('sessionCollabStatus').textContent='Save this new session once to start live collaboration.';
    return
  }
  let rows=await fetchRows(id);
  if(rows.length){
    for(const r of rows){
      seen.add(String(r.id));
      lastRowId=Math.max(lastRowId,Number(r.id)||0);
      Y.applyUpdate(doc,fromB64(r.update_data),'remote')
    }
  }  else if(initialHtml){
    const delta=quill.clipboard.convert(initialHtml);
    doc.transact(()=>ytext.applyDelta(delta.ops),'seed');
    const seed=Y.encodeStateAsUpdate(doc);
    const saved=await postUpdate(seed,true);
    if(!saved){
      doc.destroy();
      doc=new Y.Doc();
      ytext=doc.getText('quill');
      rows=await fetchRows(id);
      for(const r of rows){
        seen.add(String(r.id));
        lastRowId=Math.max(lastRowId,Number(r.id)||0);
        Y.applyUpdate(doc,fromB64(r.update_data),'remote')
      }
    }
  }
  quill.setContents(ytext.toDelta(),'silent');
  bind();
  startCollabPolling();
  $id('sessionCollabStatus').textContent='Live collaborative editing';
  $id('sessionCollabStatus').classList.add('live');
}
window.collabSession={
  async open(id,initialHtml){
    await this.close();
    await createEditor(id,initialHtml)
  }, async applyRow(row){
    if(!doc||!noteId||String(row.session_note_id)!==String(noteId)||seen.has(String(row.id)))return;
    seen.add(String(row.id));
    Y.applyUpdate(doc,fromB64(row.update_data),'remote');
    scheduleSnapshot()
  }, getHTML(){
    return quill?.root?.innerHTML||''
  }, async close(){
    clearTimeout(snapshotTimer);
    clearInterval(pollTimer);
    pollTimer=null;
    if(doc)doc.destroy();
    doc=null;
    ytext=null;
    quill=null;
    noteId=null;
    seen.clear();
    lastRowId=0;
    const st=$id('sessionCollabStatus');
    if(st){
      st.classList.remove('live');
      st.textContent='Live collaboration starts when this session is saved.'
    }
  }
};