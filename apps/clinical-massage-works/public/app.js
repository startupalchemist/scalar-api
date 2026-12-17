const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path,data){
 const r=await fetch(path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-LaunchWorks-Request':'1'},body:JSON.stringify(data)});
 const j=await r.json();if(!r.ok)throw Error(j.error||'Request failed');return j
}
let catalog,slots=[];
const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n);
function message(form,s){form.querySelector('.message').textContent=s}
async function load(){
 catalog=await api('/api/public');const c=catalog.settings;
 document.title=c.name;$('.wordmark').textContent=c.name;$('.eyebrow').textContent=c.name.toUpperCase();
 $('#tagline').textContent=c.tagline;$('#description').textContent=c.description;$('#location').textContent=[c.location,c.phone].filter(Boolean).join(' · ');
 $('#service-list').innerHTML=catalog.services.length?catalog.services.map(s=>`<article class="card"><div class="eyebrow">${esc(s.duration)} MIN · ${money(s.price)}</div><h3>${esc(s.name)}</h3><p>${esc(s.description)}</p><a href="/services/${esc(s.id)}" data-service="${esc(s.id)}">View service ↗</a></article>`).join(''):'<p class="empty">The service menu is being prepared.</p>';
 $('#posts').innerHTML=catalog.posts.length?catalog.posts.map(p=>`<article class="card"><h3>${esc(p.title)}</h3><p>${esc(p.content)}</p></article>`).join(''):'<p class="empty">Journal articles will appear here when published.</p>';
 const form=$('#booking-form'),sel=form.elements.service;
 catalog.services.forEach(s=>sel.add(new Option(s.name,s.id)));
 const selected=new URLSearchParams(location.search).get('service');if(selected&&catalog.services.some(s=>s.id===selected)){sel.value=selected;refreshSlots()}
 if(catalog.consent){$('#consent').hidden=false;$('#consent').innerHTML=`<p>${esc(catalog.consent.text)}</p><label class="check"><input type="checkbox" name="acknowledged" required> I acknowledge the approved consent form.</label><label>Typed signature<input name="signature" required maxlength="100"></label>`}
}
async function refreshSlots(){
 const f=$('#booking-form'),s=f.elements.service.value,d=f.elements.date.value,sel=f.elements.slot;
 sel.replaceChildren(new Option('Choose an available time',''));slots=[];
 if(!s||!d)return;
 try{const r=await api('/api/slots?'+new URLSearchParams({service:s,date:d}));slots=r.slots;slots.forEach((v,i)=>sel.add(new Option(v.time+' · '+v.staff,String(i))));if(!slots.length)sel.options[0].textContent='No times available'}catch(e){message(f,e.message)}
}
const booking=$('#booking-form');booking.elements.service.onchange=refreshSlots;booking.elements.date.onchange=refreshSlots;
booking.onsubmit=async e=>{e.preventDefault();const f=e.currentTarget,b=Object.fromEntries(new FormData(f)),slot=slots[Number(b.slot)];if(b.slot===''||!slot){message(f,'Select an available time.');return}
 try{await api('/api/appointments',{...b,...slot,acknowledged:!!b.acknowledged});f.reset();slots=[];message(f,'Request received. The practice will review it.');await refreshSlots()}catch(e){message(f,e.message);await refreshSlots()}};
$('#inquiry-form').onsubmit=async e=>{e.preventDefault();const f=e.currentTarget;try{await api('/api/inquiries',Object.fromEntries(new FormData(f)));f.reset();message(f,'Inquiry received.')}catch(e){message(f,e.message)}};
load().catch(e=>{$('#description').textContent='Workspace unavailable. Please try again later.';console.error(e)});
