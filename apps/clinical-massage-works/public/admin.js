const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const field=(label,name,value='',type='text',extra='')=>`<label>${label}<input type="${type}" name="${name}" value="${esc(value)}" ${extra}></label>`;
const area=(label,name,value='')=>`<label class="wide">${label}<textarea name="${name}">${esc(value)}</textarea></label>`;
const check=(label,name,v)=>`<label class="check"><input type="checkbox" name="${name}" ${v?'checked':''}> ${label}</label>`;
const button=(s='Save')=>`<button class="button" type="submit">${s}</button>`;
let data,tab='Overview',edit=null;
async function api(path,method='GET',body){
 const r=await fetch(path,{method,headers:method==='GET'?{}:{'Content-Type':'application/json','X-LaunchWorks-Request':'1'},body:body===undefined?undefined:JSON.stringify(body)});
 const j=await r.json();if(!r.ok)throw Error(j.error||'Request failed');return j
}
function notice(s){$('#notice').textContent=s}
function bindForm(sel,fn){const f=$(sel);if(f)f.onsubmit=async e=>{e.preventDefault();try{await fn(Object.fromEntries(new FormData(f)),f)}catch(e){notice(e.message)}}}
async function auth(){
 const s=await api('/api/session');
 $('#logout').hidden=!s.user;$('#workspace').hidden=!s.user;
 if(s.user){$('#auth').innerHTML='';await refresh();return}
 const setup=s.setupRequired;
 $('#auth').innerHTML=`<form id="auth-form" class="panel form-grid"><h2 class="wide">${setup?'Set up owner access':'Staff sign in'}</h2>${setup?field('Private setup token','token','','password','required autocomplete="off"'):''}${field('Email','email','','email','required autocomplete="username"')}${field('Password','password','','password',`required ${setup?'minlength="12" autocomplete="new-password"':'autocomplete="current-password"'}`)}${button(setup?'Create owner':'Sign in')}</form>`;
 bindForm('#auth-form',async b=>{await api(setup?'/api/setup':'/api/login','POST',b);notice('');await auth()})
}
$('#logout').onclick=async()=>{await api('/api/logout','POST',{});data=null;await auth()};
async function refresh(){data=await api('/api/admin');render()}
const tabs=['Overview','Services','Appointments','Inquiries','Certificates','Journal','Consent','Settings','Staff'];
function render(){
 $('#tabs').innerHTML=tabs.map(t=>`<button data-tab="${t}" aria-selected="${t===tab}">${t}</button>`).join('');
 document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;edit=null;notice('');render()});
 const c=$('#content');let h='';
 if(tab==='Overview'){
  h='<h2>Workspace overview</h2><div class="grid">'+[['Services',data.services.filter(s=>s.published).length],['Appointments',data.appointments.filter(a=>a.status==='requested').length],['Inquiries',data.inquiries.filter(a=>a.status==='new').length],['Journal',data.posts.filter(p=>p.published).length]].map(([t,n])=>`<article class="card"><div class="eyebrow">${t}</div><h3>${n}</h3><button class="secondary" data-go="${t}">Open</button></article>`).join('')+'</div>';
 }else if(tab==='Services'){
  const s=edit||{};h='<h2>Service menu</h2>'+data.services.map(x=>`<article class="panel row"><div><h3>${esc(x.name)}</h3>${x.duration} min · $${x.price} · ${x.published?'Published':'Draft'}</div><button class="secondary" data-edit="${x.id}">Edit</button></article>`).join('')+`<form id="editor" class="panel form-grid"><h3 class="wide">${edit?'Edit service':'Add service'}</h3>${field('Service name','name',s.name,'text','required')}${field('Duration (minutes)','duration',s.duration||60,'number','min="15" max="240" required')}${field('Price (USD)','price',s.price??'','number','min="0" max="100000" step=".01" required')}${area('Description','description',s.description)}${check('Publish to website and booking','published',s.published)}${button()}${edit?'<button type="button" class="secondary" data-cancel>Cancel</button>':''}</form>`;
 }else if(tab==='Appointments'||tab==='Inquiries'){
  const k=tab.toLowerCase(),items=data[k];h=`<h2>${tab}</h2>`+(items.length?items.map(x=>`<article class="panel"><h3>${esc(x.name)}</h3><p>${esc(x.email)} ${esc(x.phone||'')}</p>${k==='appointments'?`<p>${esc(data.services.find(s=>s.id===x.service)?.name||'Service')} · ${esc(x.date)} ${esc(x.time)} · ${esc(x.staff)}</p>`:''}<label>Status<select data-status="${x.id}" data-kind="${k}">${(k==='appointments'?['requested','confirmed','cancelled','completed']:['new','contacted','closed']).map(v=>`<option ${v===x.status?'selected':''}>${v}</option>`).join('')}</select></label></article>`).join(''):'<p class="empty">No records yet.</p>');
 }else if(tab==='Certificates'){
  h='<h2>Gift certificates</h2>'+data.certificates.map(x=>`<article class="panel certificate"><h3>${esc(x.recipient)}</h3><p>${esc(x.value)} · ${esc(x.code)} · ${esc(x.status)} · ${x.paid?'Paid manually':'Payment unverified'}</p><button class="secondary" data-cert="${x.id}">Print certificate</button><label>Status<select data-status="${x.id}" data-kind="certificates">${['issued','redeemed','void'].map(v=>`<option ${v===x.status?'selected':''}>${v}</option>`).join('')}</select></label></article>`).join('')+`<form id="editor" class="panel form-grid"><h3 class="wide">Issue certificate</h3>${field('Recipient','recipient','','text','required')}${field('Service or value','value','','text','required')}${area('Approved terms','terms')}${check('Payment confirmed manually','paid',false)}${button('Issue')}</form>`;
 }else if(tab==='Journal'){
  const p=edit||{};h='<h2>Journal</h2>'+data.posts.map(x=>`<article class="panel row"><div><h3>${esc(x.title)}</h3>${x.published?'Published':'Draft'}</div><button class="secondary" data-edit="${x.id}">Edit</button></article>`).join('')+`<form id="editor" class="panel form-grid">${field('Title','title',p.title,'text','required')}${area('Article','content',p.content)}${check('I approve this article for publication','published',p.published)}${button()}${edit?'<button type="button" class="secondary" data-cancel>Cancel</button>':''}</form>`;
 }else if(tab==='Consent'){
  const p=data.consent;h=`<h2>Consent form</h2><form id="editor" class="panel form-grid">${area('Client-approved wording only','text',p.text)}${check('Enable acknowledgment for appointment requests','enabled',p.enabled)}${button()}</form>`;
 }else if(tab==='Staff'){
  h='<h2>Staff access</h2><p>Only the owner can manage accounts. Up to three accounts are supported.</p><div id="staff-list"></div><form id="editor" class="panel form-grid">'+field('Email','email','','email','required')+field('Temporary password','password','','password','minlength="12" required autocomplete="new-password"')+button('Add staff')+'</form>';
 }else if(tab==='Settings'){
  const s=data.settings;h=`<h2>Practice settings</h2><form id="editor" class="panel form-grid">${field('Business name','name',s.name,'text','required')}${field('Tagline','tagline',s.tagline)}${area('Description','description',s.description)}${field('Location','location',s.location)}${field('Phone','phone',s.phone,'tel')}${field('Review URL (HTTPS)','reviewUrl',s.reviewUrl,'url')}${field('Buffer minutes','buffer',s.buffer,'number','min="0" max="120" required')}${field('Practitioner names (comma separated)','staff',s.staff.join(', '),'text','required')}<h3 class="wide">Weekly hours · Central time</h3>${['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((day,i)=>`<div class="panel"><label class="check"><input type="checkbox" name="day${i}" ${s.hours[i]?'checked':''}> ${day} open</label>${field('Start','start'+i,s.hours[i]?.start||'09:00','time')}${field('End','end'+i,s.hours[i]?.end||'17:00','time')}</div>`).join('')}${button()}</form>`;
 }
 c.innerHTML=h;
 document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>{tab=b.dataset.go;edit=null;render()});
 document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>{edit=(tab==='Services'?data.services:data.posts).find(x=>x.id===b.dataset.edit);render()});
 document.querySelectorAll('[data-cancel]').forEach(b=>b.onclick=()=>{edit=null;render()});
 document.querySelectorAll('[data-status]').forEach(s=>s.onchange=async()=>{try{await api('/api/admin/'+s.dataset.kind+'/'+s.dataset.status,'PUT',{status:s.value});notice('Status saved.');await refresh()}catch(e){notice(e.message);await refresh()}});
 document.querySelectorAll('[data-cert]').forEach(b=>b.onclick=()=>{const x=data.certificates.find(c=>c.id===b.dataset.cert);const w=window.open('','_blank');if(!w){notice('Allow pop-ups to print.');return}w.document.write(`<!doctype html><title>Gift certificate</title><h1>${esc(data.settings.name)}</h1><h2>Gift certificate</h2><p>Presented to ${esc(x.recipient)}</p><p>${esc(x.value)}</p><p>Reference ${esc(x.code)}</p><p>${esc(x.terms)}</p>`);w.document.close();w.focus();w.print()});
 if(tab==='Staff'){
  api('/api/admin/users').then(r=>{
   const el=$('#staff-list');if(!el)return;
   el.innerHTML=r.users.map(u=>`<p>${esc(u.email)} · ${esc(u.role)} ${u.role==='staff'?`<button class="secondary" data-remove="${u.id}">Remove</button>`:''}</p>`).join('');
   el.querySelectorAll('[data-remove]').forEach(b=>b.onclick=async()=>{if(!confirm('Remove this staff account?'))return;try{await api('/api/admin/users/'+b.dataset.remove,'DELETE',{});render();notice('Account removed.')}catch(e){notice(e.message)}});
  }).catch(e=>{const el=$('#staff-list');if(el)el.textContent=e.message});
  bindForm('#editor',async b=>{await api('/api/admin/users','POST',b);notice('Staff account created.');render()});return;
 }
 const kinds={Services:'services',Certificates:'certificates',Journal:'posts',Consent:'consent',Settings:'settings'};
 if($('#editor'))bindForm('#editor',async b=>{
  const kind=kinds[tab];for(const k of ['published','enabled','paid'])b[k]=!!b[k];
  if(kind==='settings'){b.staff=b.staff.split(',').map(x=>x.trim()).filter(Boolean);b.hours={};for(let i=0;i<7;i++)if(b['day'+i])b.hours[i]={start:b['start'+i],end:b['end'+i]}}
  await api('/api/admin/'+kind+(edit?'/'+edit.id:''),edit?'PUT':'POST',b);edit=null;notice('Saved.');await refresh()
 });
}
auth().catch(e=>notice(e.message));
