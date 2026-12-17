import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {setTimeout as sleep} from 'node:timers/promises';
test('isolated staging workflow',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'cmw-test-'));
 const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));
 const proc=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,DATA_DIR:dir,PORT:String(port),BIND:'127.0.0.1',SECURE_COOKIES:'0'},stdio:'ignore'});
 const base='http://127.0.0.1:'+port;let cookie='';
 const req=async(p,method='GET',body,auth=true)=>fetch(base+p,{method,headers:{...(method==='GET'?{}:{'Content-Type':'application/json','X-LaunchWorks-Request':'1',Origin:base}),...(auth&&cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
 const post=async(p,b)=>{const r=await req(p,'POST',b);return [r,await r.json()]};
 try{
  for(let i=0;i<60;i++){try{if((await req('/healthz')).ok)break}catch{}await sleep(100)}
  assert.equal((await req('/api/admin')).status,401);
  assert.equal((await fetch(base+'/api/login',{method:'POST',body:'{}'})).status,403);
  const token=readFileSync(path.join(dir,'setup-token'),'utf8');
  let [r]=await post('/api/setup',{token,email:'owner@example.test',password:'test-password-12345'});assert.equal(r.status,201);cookie=r.headers.get('set-cookie').split(';')[0];assert.equal(existsSync(path.join(dir,'setup-token')),false);
  let [,service]=await post('/api/admin/services',{name:'Sample service',description:'Sample description',duration:60,price:80,published:true});
  assert.ok(service.id);assert.equal((await req('/services/'+service.id)).status,200);
  let settings={name:'Clinical Massage Works',tagline:'Sample',description:'Sample',staff:['Staff A'],buffer:15,hours:{0:{start:'09:00',end:'17:00'},1:{start:'09:00',end:'17:00'},2:{start:'09:00',end:'17:00'},3:{start:'09:00',end:'17:00'},4:{start:'09:00',end:'17:00'},5:{start:'09:00',end:'17:00'},6:{start:'09:00',end:'17:00'}}};
  assert.equal((await post('/api/admin/settings',settings))[0].status,200);
  const date=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
  const slot=(await (await req('/api/slots?'+new URLSearchParams({service:service.id,date}))).json()).slots[0];assert.ok(slot);
  const booking={service:service.id,date,...slot,name:'Sample Person',email:'sample@example.test'};
  assert.equal((await post('/api/appointments',booking))[0].status,201);
  assert.equal((await post('/api/appointments',booking))[0].status,409);
  await post('/api/admin/posts',{title:'Draft',content:'Sample',published:false});
  const pub=await (await req('/api/public','GET',undefined,false)).json();assert.equal(pub.services.length,1);assert.equal(pub.posts.length,0);assert.equal(pub.inquiries,undefined);
  await post('/api/admin/consent',{enabled:true,text:'Approved sample wording'});
  assert.equal((await post('/api/appointments',{...booking,time:'11:00'}))[0].status,400);
  assert.equal((await post('/api/admin/users',{email:'staff@example.test',password:'test-password-67890'}))[0].status,201);
  await post('/api/logout',{});assert.equal((await req('/api/admin')).status,401);
  assert.equal((await post('/api/login',{email:'owner@example.test',password:'test-password-12345'}))[0].status,200);
 }finally{proc.kill();await new Promise(r=>proc.once('exit',r));rmSync(dir,{recursive:true,force:true})}
});
