/*
 * 3475 SOURCE OWNERSHIP
 * Copyright (c) 2026 Ferdinan | https://3475.web.id
 * Proprietary source code. All rights reserved. Unauthorized reuse is prohibited.
 */
// ================= SVS RECORD =================
// President-managed SvS match history, stored independently from SvS Enemies.
(function () {
  'use strict';
  const TABLE = 'svs_records';
  const $ = (id) => document.getElementById(id);
  let rows = [];
  let state3475History = [];
  let historyLoading = false;
  let channel = null;
  const SVSR_FALLBACK_LABELS = {
    svsr_season: 'Season',
    svsr_prep_score: 'Prep score / Opponent',
    svsr_held: 'Held',
    svsr_pending: 'Pending',
    svsr_day_scores: 'Daily scores'
  };
  const tr = (key) => {
    const value = typeof t === 'function' ? t(key) : key;
    return value && value !== key ? value : (SVSR_FALLBACK_LABELS[key] || key);
  };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt = (v) => Number(v || 0).toLocaleString();
  const signed = (v) => Number(v || 0) > 0 ? '+' + fmt(v) : Number(v || 0) < 0 ? '−' + fmt(Math.abs(v)) : '0';
  const colors = {Conquered:'conquered',Defended:'defended',Repelled:'repelled','Castle lost':'lost'};
  const resultLabel = (value) => tr(({Conquered:'svsr_conquered',Defended:'svsr_defended',Repelled:'svsr_repelled','Castle lost':'svsr_castle_lost'})[value] || 'svsr_conquered');
  function client(){ return typeof getSupabase === 'function' ? getSupabase() : null; }
  function dateLabel(v){ if(!v) return '—'; return new Date(v+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}); }
  function showSvSRecordMenu(){
    ['main-menu-view','minister-reservation-view','svs-enemies-view'].forEach(id=>$(id)?.classList.add('hidden'));
    $('svs-record-view')?.classList.remove('hidden');
    load();
    loadState3475History();
  }
  function render(){
    const timeline=$('svs-record-timeline'), list=$('svs-record-list'), empty=$('svs-record-empty'), add=$('svs-record-add');
    if(add) add.classList.toggle('hidden', !(typeof isAdmin !== 'undefined' && isAdmin));
    if(!timeline||!list) return;
    timeline.innerHTML=rows.length ? rows.slice(0,24).map(r=>'<span class="svsr-segment '+(colors[r.result]||'lost')+'" title="'+esc(r.server_id+' · '+r.result+' · '+dateLabel(r.played_at))+'"></span>').join('') : '';
    empty?.classList.toggle('hidden', rows.length>0);
    list.innerHTML=rows.map(r=>{
      const side=(r.side||'ATK').toUpperCase();
      return '<article class="svsr-card '+(colors[r.result]||'lost')+'">'+
        '<div class="svsr-main"><div class="svsr-meta"><span class="svsr-side '+(side==='DEF'?'def':'atk')+'">'+esc(side)+'</span><strong class="svsr-server">S'+esc(r.server_id)+'</strong><span class="svsr-result">'+(r.result==='Conquered'?'👑 ':'')+esc(resultLabel(r.result))+'</span><span class="svsr-opponent">'+esc(r.opponent||'')+'</span></div>'+
        '<div class="svsr-scores"><div><small>'+esc(tr('svsr_prep'))+'</small><b>'+fmt(r.prep_score)+'</b><em class="'+(Number(r.prep_delta)>=0?'positive':'negative')+'">'+signed(r.prep_delta)+'</em></div><div><small>'+esc(tr('svsr_battle'))+'</small><b>'+fmt(r.battle_score)+'</b><em class="'+(Number(r.battle_delta)>=0?'positive':'negative')+'">'+signed(r.battle_delta)+'</em></div></div></div>'+
        '<time class="svsr-date">'+dateLabel(r.played_at)+'</time>'+
        ((typeof isAdmin !== 'undefined' && isAdmin)?'<button class="svsr-edit" type="button" onclick="editSvSRecord(\''+r.id+'\')" aria-label="'+esc(tr('svsr_edit'))+'">✎</button>':'')+
        '</article>';
    }).join('');
  }
  // Official State 3475 history via the same Whiteout Stats API used by TAL.
  // The API key stays server-side in the wos-svs-history Edge Function.
  function historyDateLabel(value){
    if(!value) return '—';
    const d=new Date(value);
    return Number.isNaN(d.getTime())?dateLabel(value):d.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
  }
  function historyStatus(value,kind){
    if(value==null&&kind==='prep') return '<span class="svs-en-result">—</span>';
    if(value==='won') return '<span class="svs-en-result is-win">'+esc(tr('svsr_win'))+'</span>';
    if(value==='lost') return '<span class="svs-en-result is-loss">'+esc(tr('svsr_loss'))+'</span>';
    if(value==='held') return '<span class="svs-en-result is-win">'+esc(tr('svsr_held'))+'</span>';
    return '<span class="svs-en-result">'+esc(tr('svsr_pending'))+'</span>';
  }
  async function loadState3475History(){
    const host=$('svs-record-state-history'); if(!host || historyLoading) return;
    historyLoading=true; host.innerHTML='<p class="svs-en-status">'+esc(tr('svsr_state_loading'))+'</p>';
    try{
      const c=client(); if(!c) throw new Error('Supabase client unavailable');
      const {data,error}=await c.functions.invoke('wos-svs-history',{body:{stateId:3475}});
      if(error) throw error;
      const payload=data&&data.data?data.data:data;
      if(!payload||!Array.isArray(payload.svs)) throw new Error((payload&&payload.error)||'Invalid SvS history response');
      state3475History=payload.svs.slice().sort((a,b)=>(Number(b.ts)||Date.parse(b.date)/1000||0)-(Number(a.ts)||Date.parse(a.date)/1000||0));
      renderState3475History(payload);
    }catch(error){console.error('State 3475 SvS history:',error);host.innerHTML='<p class="svs-en-status svs-en-error">'+esc(tr('svsr_state_load_failed'))+'</p><button type="button" class="svs-en-retry" onclick="refreshState3475SvSHistory()">'+esc(tr('svsr_retry'))+'</button>';}
    finally{historyLoading=false;}
  }
  function renderState3475History(payload){
    const host=$('svs-record-state-history');if(!host)return;
    if(!state3475History.length){host.innerHTML='<p class="svs-en-status">'+esc(tr('svsr_state_empty'))+'</p>';return;}
    const prepW=Number(payload?.prep_won)||state3475History.filter(r=>r.prep==='won').length;
    const prepL=Number(payload?.prep_lost)||state3475History.filter(r=>r.prep==='lost').length;
    const castleW=Number(payload?.castle_won)||state3475History.filter(r=>r.castle==='won').length;
    const castleH=Number(payload?.castle_held)||state3475History.filter(r=>r.castle==='held').length;
    const castleL=Number(payload?.castle_lost)||state3475History.filter(r=>r.castle==='lost').length;
    const pending=state3475History.filter(r=>r.pending||r.castle==null).length;
    const body=state3475History.map(r=>{
      const days=Array.isArray(r.prep_days)?r.prep_days.map(d=>'D'+esc(d.day)+': '+fmt(d.state_score)+' / '+fmt(d.opponent_score)).join(' · '):'';
      const score=r.prep_score==null?'—':fmt(r.prep_score);
      const oppScore=r.opponent_prep_score==null?'—':fmt(r.opponent_prep_score);
      return '<tr><td>'+esc(r.season==null?'—':r.season)+'</td><td>'+esc(historyDateLabel(r.date))+'</td><td class="st-num">'+(r.opponent?'S'+esc(r.opponent):'—')+'</td><td>'+historyStatus(r.prep,'prep')+'<small class="svsr-history-score">'+score+' / '+oppScore+'</small></td><td>'+historyStatus(r.castle,'castle')+'</td></tr>'+
        (days?'<tr class="svsr-history-days"><td colspan="5">'+esc(tr('svsr_day_scores'))+': '+days+'</td></tr>':'');
    }).join('');
    host.innerHTML='<div class="svs-en-record-summary"><span>'+esc(tr('svsr_prep'))+': <strong class="svs-en-win-text">'+prepW+'</strong>–<strong class="svs-en-loss-text">'+prepL+'</strong></span><span>'+esc(tr('svsr_battle'))+': '+esc(tr('svsr_win'))+' <strong class="svs-en-win-text">'+castleW+'</strong> · '+esc(tr('svsr_held'))+' <strong>'+castleH+'</strong> · '+esc(tr('svsr_loss'))+' <strong class="svs-en-loss-text">'+castleL+'</strong></span><span>'+esc(tr('svsr_matches'))+': <strong>'+state3475History.length+'</strong></span><span>'+esc(tr('svsr_pending'))+': <strong>'+pending+'</strong></span></div><div class="svs-en-table-wrap"><table class="svs-en-table"><thead><tr><th>'+esc(tr('svsr_season'))+'</th><th>'+esc(tr('svsr_date'))+'</th><th class="st-num">'+esc(tr('svsr_opponent'))+'</th><th>'+esc(tr('svsr_prep_score'))+'</th><th>'+esc(tr('svsr_battle'))+'</th></tr></thead><tbody>'+body+'</tbody></table></div>';
  }
  window.refreshState3475SvSHistory=()=>{state3475History=[];loadState3475History();};

  async function load(){
    const c=client(); if(!c) return;
    const list=$('svs-record-list'); if(list&&!rows.length) list.innerHTML='<p class="svsr-loading">'+esc(tr('svsr_loading'))+'</p>';
    const {data,error}=await c.from(TABLE).select('*').order('played_at',{ascending:false}).order('created_at',{ascending:false});
    if(error){console.error('SvS records load:',error); if(list) list.innerHTML='<p class="svsr-error">'+esc(tr('svsr_load_failed'))+'</p>';return;}
    rows=data||[]; render();
  }
  function openForm(row){
    if(typeof isAdmin === 'undefined' || !isAdmin){return;}
    $('svsr-form-title').textContent=row?tr('svsr_edit_title'):tr('svsr_add_title');
    $('svsr-id').value=row?.id||'';
    $('svsr-server').value=row?.server_id||'';
    $('svsr-side').value=row?.side||'ATK';
    $('svsr-result').value=row?.result||'Conquered';
    $('svsr-opponent').value=row?.opponent||'';
    $('svsr-prep').value=row?.prep_score??'';
    $('svsr-prep-delta').value=row?.prep_delta??'';
    $('svsr-battle').value=row?.battle_score??'';
    $('svsr-battle-delta').value=row?.battle_delta??'';
    $('svsr-date').value=row?.played_at||new Date().toISOString().slice(0,10);
    $('svsr-delete-btn').classList.toggle('hidden',!row);
    $('svs-record-form-modal').classList.remove('hidden');
  }
  async function save(){
    if(typeof isAdmin === 'undefined' || !isAdmin) return;
    const c=client(); if(!c) return;
    const id=$('svsr-id').value;
    const payload={server_id:$('svsr-server').value.trim().replace(/^S/i,''),side:$('svsr-side').value,result:$('svsr-result').value,opponent:$('svsr-opponent').value.trim(),prep_score:Number($('svsr-prep').value||0),prep_delta:Number($('svsr-prep-delta').value||0),battle_score:Number($('svsr-battle').value||0),battle_delta:Number($('svsr-battle-delta').value||0),played_at:$('svsr-date').value};
    if(!payload.server_id||!payload.played_at){showToast(tr('svsr_required'),'warning');return;}
    const btn=$('svsr-save-btn'); if(typeof setButtonBusy==='function') setButtonBusy(btn,true,tr('svsr_saving'));
    const q=id?c.from(TABLE).update(payload).eq('id',id):c.from(TABLE).insert(payload);
    const {error}=await q;
    if(typeof setButtonBusy==='function') setButtonBusy(btn,false);
    if(error){console.error(error);showToast(tr('svsr_save_failed'),'error');return;}
    closeForm(); showToast(tr('svsr_saved'),'success'); await load();
  }
  async function remove(){
    if(typeof isAdmin === 'undefined' || !isAdmin) return;
    const id=$('svsr-id').value; if(!id||!confirm(tr('svsr_delete_confirm'))) return;
    const {error}=await client().from(TABLE).delete().eq('id',id);
    if(error){showToast(tr('svsr_delete_failed'),'error');return;}
    closeForm();showToast(tr('svsr_deleted'),'success');await load();
  }
  function closeForm(){ $('svs-record-form-modal')?.classList.add('hidden'); }
  window.showSvSRecordMenu=showSvSRecordMenu;
  window.openSvSRecordForm=()=>openForm(null);
  window.editSvSRecord=(id)=>{const row=rows.find(x=>x.id===id);if(row)openForm(row);};
  window.closeSvSRecordForm=closeForm;
  window.saveSvSRecord=save;
  window.deleteSvSRecord=remove;
  window.presidentPanelOpenSvSRecords=()=>{if(typeof isAdmin === 'undefined' || !isAdmin)return;document.getElementById('president-panel-modal')?.classList.add('hidden');showSvSRecordMenu();};
  function init(){
    $('svs-record-refresh')?.addEventListener('click',()=>{load();window.refreshState3475SvSHistory();});
    const c=client(); if(c&&!channel){channel=c.channel('svs_records_changes').on('postgres_changes',{event:'*',schema:'public',table:TABLE},load).subscribe();}
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();