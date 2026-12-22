import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {store} from '../src/store.js';
import {normalizeWebhookPayload} from '../src/webhooks.js';
import {buildSaleRows,reprocessSale} from '../src/sales.js';
import {callbackStatus,setCallbackWebhook,CALLBACK_HEADER} from '../src/evolution.js';

const hash=value=>createHash('sha256').update(value).digest('hex');
const KEY='wiven_teste_123';
const addon=(key,extra={})=>({key,name:'Bônus '+key,productType:'addon',requiresKey:'mapa',template:'Acesso ao bônus aqui',active:true,...extra});

function setup(){
 const st=store(':memory:',{defaultConnection:{key:'principal',name:'Principal',instanceName:'principal',webhookKeyHash:'x'}});
 st.saveProduct({key:'mapa',name:'Mapa',template:'Acesso ao mapa aqui',active:true});
 st.saveProduct(addon('kit'));
 link(st,{mapa:'OFERTA',kit:'KIT'});
 return st;
}
function link(st,codes){st.saveIntegration({key:KEY,name:'Wiven',tokenHash:hash('t'),mappings:Object.entries(codes).map(([productKey,code])=>({productKey,externalIds:[code]}))});}
function sell(st,{order='1',offer='OFERTA',items=[],phone='79999990000',paused=false}={}){
 const event=normalizeWebhookPayload({event:'TRANSACTION_PAID',orderId:order,offerCode:offer,transaction:{id:'t'+order,status:'COMPLETED'},client:{name:'Cliente',email:'c@example.com',phone},orderItems:[{product:{id:'principal',name:'Mapa'}},...items.map(id=>({product:{id,name:'Item '+id}}))]});
 st.addSales(`${KEY}:${order}`,buildSaleRows(st,st.integration(KEY),event,{paused}));
 return st.get(`${KEY}:${order}`);
}

test('adicional desconhecido não bloqueia o produto principal e pode ser entregue depois',()=>{
 const st=setup(),row=sell(st,{items:['KIT','NOVO']});
 assert.equal(row.state,'queued');assert.deepEqual(JSON.parse(row.product_keys),['mapa','kit']);
 assert.deepEqual(JSON.parse(row.pending_items),[{id:'NOVO',name:'Item NOVO'}]);
 assert.equal(st.list({state:'attention'}).total,1);
 assert.throws(()=>reprocessSale(st,row.id,row.updated),/still_unmapped/);
 st.saveProduct(addon('novo'));link(st,{mapa:'OFERTA',kit:'KIT',novo:'NOVO'});
 assert.deepEqual(reprocessSale(st,row.id,row.updated),{queued:1});
 const rows=st.list({}).rows,extra=rows.find(item=>item.id!==row.id);
 assert.deepEqual(JSON.parse(extra.product_keys),['novo']);assert.doesNotMatch(extra.message_text,/mapa/);
 assert.equal(st.list({state:'attention'}).total,0);assert.equal(st.list({}).indicators.all,1);
 assert.throws(()=>reprocessSale(st,row.id,st.get(row.id).updated),/not_reprocessable/);st.db.close();
});

test('oferta não cadastrada aparece no relatório, não é enviada e sai após o vínculo',()=>{
 const st=setup(),row=sell(st,{offer:'NOVA',items:['KIT']});
 assert.equal(row.state,'failed');assert.equal(row.error,'product_not_mapped');assert.equal(row.message_text,null);assert.equal(row.name,'Cliente');
 assert.equal(st.next(),undefined);
 // Reenviar sem mensagem cairia no texto padrão de outro produto.
 assert.throws(()=>st.requeue(row.id,'5579999990000','r',row.updated,true),/still_unmapped/);
 link(st,{mapa:'NOVA',kit:'KIT'});
 assert.deepEqual(reprocessSale(st,row.id,row.updated),{queued:1});
 const done=st.get(row.id);assert.equal(done.state,'queued');assert.equal(done.created,row.created);assert.match(done.message_text,/Acesso ao mapa/);
 assert.throws(()=>reprocessSale(st,row.id,done.updated),/not_reprocessable/);st.db.close();
});

test('adicional pausado vira pendência; integração pausada registra sem enviar',()=>{
 const st=setup(),kit=st.products().find(product=>product.key==='kit');st.toggleProduct('kit',false,kit.updated);
 const partial=sell(st,{items:['KIT']});assert.equal(partial.state,'queued');assert.equal(JSON.parse(partial.pending_items)[0].id,'KIT');
 const paused=sell(st,{order:'2',paused:true});assert.equal(paused.state,'failed');assert.equal(paused.error,'integration_paused');assert.match(paused.message_text,/Acesso ao mapa/);st.db.close();
});

test('benefício sem mensagem vinculado depois apenas encerra a pendência',()=>{
 const st=setup(),row=sell(st,{items:['FUTURO']});
 st.saveProduct(addon('futuro',{deliveryMode:'deferred',template:''}));link(st,{mapa:'OFERTA',futuro:'FUTURO'});
 assert.deepEqual(reprocessSale(st,row.id,row.updated),{queued:0});
 assert.equal(st.list({}).total,1);assert.deepEqual(JSON.parse(st.get(row.id).product_keys),['mapa','futuro']);st.db.close();
});

test('desconexão não gasta tentativas e receber venda não invalida edição da integração',()=>{
 const st=setup();sell(st);const row=st.next();st.finish(row,{state:'retry',error:'evolution_disconnected'});
 const after=st.get(row.id);assert.equal(after.attempts,0);assert.equal(after.state,'retry');assert.ok(after.due-Date.now()<=60000);
 const before=st.integration(KEY).updated;st.observeIntegration(KEY,'queued');assert.equal(st.integration(KEY).updated,before);st.db.close();
});

test('teste de envio usa a mensagem do plano escolhido',()=>{
 const st=setup();st.saveProduct({key:'planos',name:'Curso',template:'Mensagem geral aqui',plans:[{key:'pro',name:'Pro',template:'Mensagem do plano Pro'}],active:true});
 assert.equal(st.testSelection(['planos:pro'])[0].template,'Mensagem do plano Pro');assert.deepEqual(st.testSelection(['planos:x']),[]);st.db.close();
});

test('confirmação de entrega: configura header próprio e reconhece cada situação',async()=>{
 const cfg={evolutionUrl:'https://example.com',instance:'i',evolutionKey:'k'},url='https://painel.example.com/webhooks/evolution';let saved=null;
 const mock=async(path,options)=>{if(path.includes('/webhook/set/'))saved=JSON.parse(options.body).webhook;return {ok:true,json:async()=>saved};};
 const status=()=>callbackStatus(cfg,{url,isCurrentToken:token=>token==='segredo'},mock);
 assert.equal((await status()).state,'missing');
 await setCallbackWebhook(cfg,{url,token:'segredo'},mock);assert.equal(saved.headers[CALLBACK_HEADER],'segredo');assert.equal((await status()).state,'active');
 saved.headers={};assert.equal((await status()).state,'outdated');
 saved.url='https://outro.example.com/x';assert.deepEqual(await status(),{state:'other',host:'outro.example.com'});
 assert.equal((await callbackStatus(cfg,{url,isCurrentToken:()=>true},async()=>{throw Error();})).state,'unavailable');
});
