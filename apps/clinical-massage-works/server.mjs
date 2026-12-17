import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import { mkdirSync, existsSync, writeFileSync, readFileSync, unlinkSync, readFile } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
const data=process.env.DATA_DIR || path.join(here,'data');
mkdirSync(data,{recursive:true,mode:0o700});
const db=new DatabaseSync(path.join(data,'workspace.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL,id TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(kind,id));
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,hash TEXT NOT NULL,role TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);`);
const get=(kind,id)=>{const r=db.prepare('SELECT body FROM records WHERE kind=? AND id=?').get(kind,id);return r?JSON.parse(r.body):null};
const list=kind=>db.prepare('SELECT body FROM records WHERE kind=? ORDER BY rowid DESC').all(kind).map(r=>JSON.parse(r.body));
const put=(kind,obj)=>{obj.id ||= randomUUID();db.prepare('INSERT INTO records VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET body=excluded.body').run(kind,obj.id,JSON.stringify(obj));return obj};
const del=(kind,id)=>db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind,id);
const defaults={id:'settings',name:'Clinical Massage Works',tagline:'Personalized massage services',description:'Explore services and request an appointment.',location:'',phone:'',reviewUrl:'',buffer:15,staff:['Practitioner'],hours:{}};
if(!get('settings','settings'))put('settings',defaults);
const tokenPath=path.join(data,'setup-token');
const hasOwner=()=>!!db.prepare("SELECT id FROM users WHERE role='owner' LIMIT 1").get();
if(!hasOwner()&&!existsSync(tokenPath))writeFileSync(tokenPath,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'});
const digest=s=>createHash('sha256').update(s).digest('hex');
const hashPassword=p=>{const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(p,salt,64).toString('hex')};
function verify(p,h){try{const [salt,key]=h.split(':');return timingSafeEqual(Buffer.from(key,'hex'),scryptSync(p,salt,64))}catch{return false}}
const str=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const email=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const number=(v,min,max)=>Number.isFinite(Number(v))&&Number(v)>=min&&Number(v)<=max;
const safeUrl=s=>{try{const u=new URL(s);return u.protocol==='https:'?u.href:''}catch{return ''}};
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
const cookie=req=>{const m=(req.headers.cookie||'').match(/(?:^|;\s*)lw_session=([a-f0-9]{64})(?:;|$)/);return m?.[1]};
const user=req=>{const t=cookie(req);if(!t)return null;return db.prepare('SELECT u.id,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').get(digest(t),Date.now())||null};
function session(res,id){const t=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(t),id,Date.now()+8*3600000);res.setHeader('Set-Cookie',`lw_session=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${process.env.SECURE_COOKIES==='1'?'; Secure':''}`)}
function localDate(){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
 return parts.year+'-'+parts.month+'-'+parts.day;
}
const minutes=s=>{const m=/^(\d\d):(\d\d)$/.exec(s||'');return m&&+m[1]<24&&+m[2]<60?+m[1]*60+ +m[2]:-1};
const time=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
function slots(serviceId,date){
 const svc=get('services',serviceId),cfg=get('settings','settings');
 if(!svc||!svc.published||!/^\d{4}-\d\d-\d\d$/.test(date)||date<localDate())return [];
 const day=new Date(date+'T12:00:00Z');if(!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==date)return [];
 const h=cfg.hours[String(day.getUTCDay())];if(!h)return [];
 const start=minutes(h.start),end=minutes(h.end),duration=svc.duration+cfg.buffer;
 if(start<0||end<=start||duration<=0)return [];
 const occupied=list('appointments').filter(a=>a.date===date&&['requested','confirmed'].includes(a.status));
 const out=[];
 for(const staff of cfg.staff)for(let m=start;m+duration<=end;m+=15){
  if(occupied.some(a=>a.staff===staff&&m<a.endMinute&&m+duration>a.startMinute))continue;
  // Do not offer elapsed times on the current local day.
  if(date===localDate()){
   const n=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
   if(m<=minutes(n))continue;
  }
  out.push({staff,time:time(m),startMinute:m,endMinute:m+duration});
 }
 return out;
}
async function body(req){
 let n=0,chunks=[];for await(const c of req){n+=c.length;if(n>32768)fail(413,'Request too large');chunks.push(c)}
 try{return JSON.parse(Buffer.concat(chunks).toString()||'{}')}catch{fail(400,'Invalid JSON')}
}
const attempts=new Map();
function throttle(req,key){
 const k=key+':'+req.socket.remoteAddress,now=Date.now(),a=attempts.get(k)||{n:0,until:now+60000};
 if(now>a.until){a.n=0;a.until=now+60000}a.n++;attempts.set(k,a);
 if(a.n>12)fail(429,'Too many attempts. Try again in a minute.');
}
const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function servicePage(s){
 const c=get('settings','settings'),title=escapeHtml(s.name+' | '+c.name),description=escapeHtml(s.description);
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><meta name="description" content="${description}"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/site.css"></head><body><div class="stage">STAGING WORKSPACE · Sample data only</div><header><a class="wordmark" href="/">${escapeHtml(c.name)}</a><nav><a href="/#services">All services</a></nav></header><main class="section"><div class="eyebrow">SERVICE MENU</div><h1>${escapeHtml(s.name)}</h1><p>${s.duration} minutes · $${Number(s.price).toFixed(2)}</p><p>${description}</p><a class="button" href="/?service=${s.id}#booking">Request this service ↗</a></main><footer><a href="/">Return to website</a></footer></body></html>`;
}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'};
const files={'/':'index.html','/admin/':'admin.html','/admin':'admin.html','/app.js':'app.js','/admin.js':'admin.js','/site.css':'site.css','/hero-art.svg':'hero-art.svg','/favicon.svg':'favicon.svg'};
function json(res,status,obj){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj))}
const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('X-Frame-Options','DENY');
 res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
 res.setHeader('X-Robots-Tag','noindex, nofollow');
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
 try{
  const u=new URL(req.url,'http://localhost'),p=u.pathname,m=req.method;
  if(m==='GET'&&p.startsWith('/services/')){
   const s=get('services',p.slice('/services/'.length));if(!s?.published)fail(404,'Service not found');
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});return res.end(servicePage(s));
  }
  if(m==='GET'&&p==='/healthz')return json(res,200,{ok:true,environment:'staging',tenant:'clinical-massage-works'});
  if(m==='GET'&&files[p]){
   const f=path.join(here,'public',files[p]);res.writeHead(200,{'Content-Type':mime[path.extname(f)],'Cache-Control':'no-store'});return readFile(f,(e,b)=>{if(e)res.destroy();else res.end(b)});
  }
  if(!p.startsWith('/api/'))fail(404,'Not found');
  if(!['GET','POST','PUT','DELETE'].includes(m))fail(405,'Method not allowed');
  if(m!=='GET'){
   if(req.headers['x-launchworks-request']!=='1')fail(403,'Request rejected');
   if(req.headers.origin){let o;try{o=new URL(req.headers.origin)}catch{fail(403,'Invalid origin')}if(o.host!==req.headers.host)fail(403,'Origin rejected')}
   if(!String(req.headers['content-type']||'').startsWith('application/json'))fail(415,'JSON required');
  }
  if(m==='GET'&&p==='/api/public'){
   const c=get('settings','settings');return json(res,200,{settings:{name:c.name,tagline:c.tagline,description:c.description,location:c.location,phone:c.phone,reviewUrl:c.reviewUrl},services:list('services').filter(s=>s.published),posts:list('posts').filter(s=>s.published),consent:get('consent','consent')?.enabled?{text:get('consent','consent').text}:null});
  }
  if(m==='GET'&&p==='/api/slots')return json(res,200,{slots:slots(u.searchParams.get('service'),u.searchParams.get('date')||'')});
  if(m==='GET'&&p==='/api/session')return json(res,200,{user:user(req),setupRequired:!hasOwner()});
  if(m==='POST'&&p==='/api/setup'){
   throttle(req,'setup');if(hasOwner())fail(409,'Workspace already set up');
   const b=await body(req),e=str(b.email).toLowerCase(),pw=str(b.password,128);
   if(!email(e)||pw.length<12)fail(400,'Valid email and password of at least 12 characters required');
   if(!existsSync(tokenPath)||digest(str(b.token,128))!==digest(readFileSync(tokenPath,'utf8').trim()))fail(403,'Invalid setup token');
   const id=randomUUID();db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(id,e,hashPassword(pw),'owner');unlinkSync(tokenPath);session(res,id);return json(res,201,{ok:true});
  }
  if(m==='POST'&&p==='/api/login'){
   throttle(req,'login');const b=await body(req),u=db.prepare('SELECT * FROM users WHERE email=?').get(str(b.email).toLowerCase());
   if(!u||!verify(str(b.password,128),u.hash))fail(401,'Invalid email or password');
   session(res,u.id);return json(res,200,{ok:true});
  }
  if(m==='POST'&&p==='/api/logout'){
   if(cookie(req))db.prepare('DELETE FROM sessions WHERE token=?').run(digest(cookie(req)));
   res.setHeader('Set-Cookie','lw_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return json(res,200,{ok:true});
  }
  if(m==='POST'&&p==='/api/inquiries'){
   throttle(req,'inquiry');const b=await body(req),name=str(b.name,100),e=str(b.email).toLowerCase(),phone=str(b.phone,40);
   if(!name||!email(e))fail(400,'Name and valid email required');
   const item=put('inquiries',{name,email:e,phone,status:'new',source:'website',created:new Date().toISOString()});
   return json(res,201,{id:item.id});
  }
  if(m==='POST'&&p==='/api/appointments'){
   throttle(req,'booking');const b=await body(req),name=str(b.name,100),e=str(b.email).toLowerCase();
   if(!name||!email(e))fail(400,'Name and valid email required');
   const slot=slots(str(b.service),str(b.date,10)).find(s=>s.staff===b.staff&&s.time===b.time);
   if(!slot)fail(409,'That time is no longer available');
   const consent=get('consent','consent');
   if(consent?.enabled&&(!b.acknowledged||!str(b.signature,100)))fail(400,'Consent acknowledgment required');
   const item=put('appointments',{name,email:e,service:b.service,date:b.date,...slot,status:'requested',created:new Date().toISOString(),consent:consent?.enabled?{text:consent.text,signature:str(b.signature,100),at:new Date().toISOString()}:null});
   return json(res,201,{id:item.id,status:'requested'});
  }
  const actor=user(req);if(!actor)fail(401,'Sign in required');
  if(p==='/api/admin/users'||p.startsWith('/api/admin/users/')){
   if(actor.role!=='owner')fail(403,'Owner access required');
   const id=p.split('/')[4];
   if(m==='GET'&&!id)return json(res,200,{users:db.prepare('SELECT id,email,role FROM users').all()});
   if(m==='POST'&&!id){
    const b=await body(req),e=str(b.email).toLowerCase(),pw=str(b.password,128);
    if(!email(e)||pw.length<12)fail(400,'Valid email and 12-character password required');
    if(db.prepare('SELECT count(*) AS n FROM users').get().n>=3)fail(400,'Three staff accounts maximum');
    if(db.prepare('SELECT id FROM users WHERE email=?').get(e))fail(409,'Account already exists');
    const uid=randomUUID();db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(uid,e,hashPassword(pw),'staff');return json(res,201,{id:uid,email:e,role:'staff'});
   }
   if(m==='DELETE'&&id){
    const target=db.prepare('SELECT role FROM users WHERE id=?').get(id);
    if(!target||target.role==='owner')fail(400,'Cannot remove this account');
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);db.prepare('DELETE FROM users WHERE id=?').run(id);return json(res,200,{ok:true});
   }
   fail(405,'Method not allowed');
  }
  if(m==='GET'&&p==='/api/admin')return json(res,200,{settings:get('settings','settings'),services:list('services'),inquiries:list('inquiries'),appointments:list('appointments'),certificates:list('certificates'),posts:list('posts'),consent:get('consent','consent')||{id:'consent',enabled:false,text:''}});
  if(!p.startsWith('/api/admin/'))fail(404,'Not found');
  const [, , ,kind,id]=p.split('/');
  if(!['settings','services','inquiries','appointments','certificates','posts','consent'].includes(kind))fail(404,'Not found');
  if(m==='DELETE'&&id&&['services','posts'].includes(kind)){
   if(kind==='services'&&list('appointments').some(a=>a.service===id))fail(409,'Unpublish a service with existing appointments');
   del(kind,id);return json(res,200,{ok:true});
  }
  if(!['POST','PUT'].includes(m))fail(405,'Method not allowed');
  const b=await body(req),old=id?get(kind,id):null;
  if(id&&!old)fail(404,'Record not found');
  let obj;
  if(kind==='settings'){
   if(!str(b.name))fail(400,'Business name required');
   if(!number(b.buffer,0,120))fail(400,'Invalid buffer');
   const staff=Array.isArray(b.staff)?b.staff.map(x=>str(x,60)).filter(Boolean):[];
   if(!staff.length||staff.length>3||new Set(staff).size!==staff.length)fail(400,'Use 1–3 unique staff names');
   const hours={};for(let d=0;d<7;d++){const h=b.hours?.[d];if(h){if(minutes(h.start)<0||minutes(h.end)<=minutes(h.start))fail(400,'Invalid hours');hours[d]={start:h.start,end:h.end}}}
   obj={id:'settings',name:str(b.name),tagline:str(b.tagline),description:str(b.description,1000),location:str(b.location),phone:str(b.phone,40),reviewUrl:safeUrl(str(b.reviewUrl,500)),buffer:Number(b.buffer),staff,hours};
  }else if(kind==='services'){
   if(!str(b.name)||!number(b.duration,15,240)||!number(b.price,0,100000))fail(400,'Name, duration and price required');
   obj={id:old?.id,name:str(b.name),description:str(b.description,1000),duration:Number(b.duration),price:Number(b.price),published:!!b.published};
  }else if(kind==='inquiries'||kind==='appointments'){
   const valid=kind==='inquiries'?['new','contacted','closed']:['requested','confirmed','cancelled','completed'];
   if(!old||!valid.includes(b.status))fail(400,'Invalid status');
   if(kind==='appointments'&&['requested','confirmed'].includes(b.status)&&list(kind).some(a=>a.id!==id&&a.date===old.date&&a.staff===old.staff&&['requested','confirmed'].includes(a.status)&&old.startMinute<a.endMinute&&old.endMinute>a.startMinute))fail(409,'Time overlaps another request');
   obj={...old,status:b.status};
  }else if(kind==='consent'){
   if(b.enabled&&!str(b.text,6000))fail(400,'Approved consent text required');
   obj={id:'consent',enabled:!!b.enabled,text:str(b.text,6000)};
  }else if(kind==='certificates'){
   if(old){if(!['issued','redeemed','void'].includes(b.status))fail(400,'Invalid status');obj={...old,status:b.status}}
   else {if(!str(b.recipient,100)||!str(b.value,100))fail(400,'Recipient and value required');
    obj={code:randomBytes(5).toString('hex').toUpperCase(),recipient:str(b.recipient,100),value:str(b.value,100),terms:str(b.terms,1000),paid:!!b.paid,status:'issued',created:new Date().toISOString()}}
  }else if(kind==='posts'){
   if(!str(b.title)||!str(b.content,12000))fail(400,'Title and content required');
   obj={id:old?.id,title:str(b.title),content:str(b.content,12000),published:!!b.published,approvedAt:b.published?new Date().toISOString():null};
  }
  if(id&&!obj.id)obj.id=id;
  return json(res,200,put(kind,obj));
 }catch(e){if(!e.status)console.error('Request failed:',e.message);if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'Internal error'});else res.destroy()}
});
server.listen(Number(process.env.PORT||5567),process.env.BIND||'127.0.0.1',()=>console.log('Clinical Massage Works staging listening'));
