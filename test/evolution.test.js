import test from 'node:test';
import assert from 'node:assert/strict';
import {send} from '../src/core.js';
import {statuses,connection,whatsappDetails,connectWhatsapp,logoutWhatsapp,createWhatsappInstance} from '../src/evolution.js';
import {store} from '../src/store.js';
const cfg={provider:'evolution',dry:false,evolutionUrl:'https://example.com',instance:'test',evolutionKey:'fake-key',productsAccessToken:'fake-access'};
const row={id:'order',phone:'5579999990000',kind:'combo'};
const response=data=>({ok:true,json:async()=>data});
test('Evolution verifica conexão e número antes de enviar combo',async()=>{
 const calls=[];const mock=async(url,options)=>{calls.push([url,options]);if(url.includes('connectionState'))return response({instance:{state:'open'}});if(url.includes('whatsappNumbers'))return response([{exists:true}]);return response({key:{id:'message-id'}});};
 assert.deepEqual(await send(row,cfg,mock),{state:'accepted',mid:'message-id'});assert.equal(calls.length,3);const body=JSON.parse(calls[2][1].body);assert.equal(body.number,row.phone);assert.match(body.text,/fake-access/);assert.match(body.text,/precocerto-gilt/);assert.equal(calls[2][1].headers.apikey,'fake-key');
});
test('número sem WhatsApp falha sem POST de mensagem; desconexão aguarda',async()=>{
 let n=0;assert.equal((await send(row,cfg,async url=>{n++;return response(url.includes('connectionState')?{instance:{state:'open'}}:[{exists:false}]);})).error,'whatsapp_not_found');assert.equal(n,2);
 assert.equal((await send(row,cfg,async()=>response({instance:{state:'close'}}))).state,'retry');
 assert.equal((await send(row,{...cfg,dry:true},()=>{throw Error('não chamar');})).state,'simulated');
});
test('timeout após POST é incerto, consulta inválida não envia',async()=>{
 const mock=async url=>{if(url.includes('connectionState'))return response({instance:{state:'open'}});if(url.includes('whatsappNumbers'))return response([{exists:true}]);throw Error('timeout');};assert.equal((await send(row,cfg,mock)).state,'uncertain');
 assert.equal((await send(row,cfg,async url=>response(url.includes('connectionState')?{instance:{state:'open'}}:{}))).state,'retry');
 assert.equal((await connection(cfg,async()=>{throw Error();})).state,'unavailable');
});
test('painel consulta o número e controla QR e logout sem expor a chave',async()=>{
 const calls=[];const qr='a'.repeat(200);const mock=async(url,options={})=>{calls.push([url,options]);if(url.includes('connectionState'))return response({instance:{state:'open'}});if(url.includes('fetchInstances'))return response([{name:'test',ownerJid:'5579999990000@s.whatsapp.net',profileName:'Entregas'}]);if(url.includes('/connect/'))return response({count:1,base64:qr});if(url.includes('/logout/'))return response({status:'SUCCESS'});throw Error('unexpected');};
 const details=await whatsappDetails(cfg,mock);assert.equal(details.state,'connected');assert.equal(details.phone,'5579999990000');assert.equal(details.profileName,'Entregas');const connected=await connectWhatsapp(cfg,mock);assert.equal(connected.state,'connecting');assert.equal(connected.qr,'data:image/png;base64,'+qr);assert.deepEqual(await logoutWhatsapp(cfg,mock),{ok:true});assert.equal(calls.find(([url])=>url.includes('/connect/'))[1].method,'GET');assert.equal(calls.find(([url])=>url.includes('/logout/'))[1].method,'DELETE');assert.ok(calls.every(([,options])=>options.headers.apikey==='fake-key'));
});
test('nova instância recebe token próprio, webhook e QR Code',async()=>{
 const qr='b'.repeat(200);let sent;const result=await createWhatsappInstance(cfg,{instanceName:'entrega-bob',token:'token-proprio',callbackUrl:'https://entrega.example.com/webhooks/evolution'},async(url,options)=>{sent={url,options,body:JSON.parse(options.body)};return response({qrcode:{base64:qr}});});assert.equal(sent.url,'https://example.com/instance/create');assert.equal(sent.options.headers.apikey,'fake-key');assert.equal(sent.body.instanceName,'entrega-bob');assert.equal(sent.body.token,'token-proprio');assert.equal(sent.body.integration,'WHATSAPP-BAILEYS');assert.equal(sent.body.webhookUrl,'https://entrega.example.com/webhooks/evolution');assert.deepEqual(sent.body.webhookEvents,['MESSAGES_UPDATE','MESSAGES_UPSERT']);assert.equal(result.qr,'data:image/png;base64,'+qr);
});
test('callback antecipado Evolution é reaplicado e não regride leitura',()=>{
 const st=store(':memory:');st.add({...row,name:'Teste',email:'test@example.com'});const r=st.next();
 const p={event:'messages.update',data:{keyId:'mid',fromMe:true,status:'DELIVERY_ACK'}};for(const s of statuses(p))st.status(s);st.finish(r,{state:'accepted',mid:'mid'});assert.equal(st.list()[0].state,'delivered');
 for(const s of statuses({...p,data:{...p.data,status:'READ'}}))st.status(s);for(const s of statuses(p))st.status(s);assert.equal(st.list()[0].state,'read');assert.equal(statuses({...p,data:{...p.data,fromMe:false}}).length,0);st.db.close();
});

test('teste isolado não entra na fila e repetir ID não reenvia',()=>{const st=store(':memory:');const r={...row,id:'test:example'};assert.equal(st.addTest(r),1);assert.equal(st.next(),undefined);assert.equal(st.addTest(r),0);st.finish({...r,attempts:0},{state:'accepted',mid:'test-mid'});assert.equal(st.list()[0].attempts,1);assert.equal(st.list()[0].state,'accepted');st.db.close();});

test('teste de telefone inválido fica salvo como falha sem entrar na fila',()=>{const st=store(':memory:');st.addTest({...row,id:'test:invalid',phone:'',raw_phone:'123',error:'invalid_phone'});assert.equal(st.next(),undefined);assert.equal(st.list()[0].state,'failed');assert.equal(st.list()[0].attempts,0);st.db.close();});
