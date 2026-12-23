import test from 'node:test';
import assert from 'node:assert/strict';
import {store} from '../src/store.js';
import {normalizeWebhookPayload} from '../src/webhooks.js';
import {sendEvolution} from '../src/evolution.js';
import {createRecovery,normalizeRecovery,incomingReplies,isOptOut,withinHours,phoneKey,payloadShape,DEFAULT_FLOW,LIMITS} from '../src/recovery.js';

const MIN=60000,HOUR=60*MIN,DAY=24*HOUR,KEY='wiven_teste_123',WIAPY='wiapy_teste_123';
const at=(hour,day=22)=>Date.UTC(2026,11,day,hour+3); // horário de Brasília; 22/12/2026 é terça
const pix=(order='p1',extra={})=>({event:'TRANSACTION_CREATED',offerCode:'OFERTA',checkoutUrl:'https://pay.example.com/x?utm_source=FB',orderId:order,transaction:{id:'t'+order,status:'PENDING',paymentMethod:'PIX'},client:{name:'MARCOS silva',email:'M@example.com',phone:'79999887766'},...extra});
const person=(n,offer='OFERTA')=>pix('o'+n,{offerCode:offer,client:{name:'Pessoa '+n,email:`p${n}@example.com`,phone:'7999'+String(1000000+n)}});
const cart=(n=1,checkout='chk')=>({payment:null,customer:{name:'Ana',email:`c${n}@example.com`,mobile_phone:'(11) 9'+(80000000+n)},checkout:{id:checkout,title:'Calculadora',orderbump:null},products:null});
const paidEvent=(order,client={})=>normalizeWebhookPayload({...pix(order),event:'TRANSACTION_PAID',transaction:{id:'t'+order,status:'COMPLETED'},client:{...pix().client,...client},orderItems:[{product:{id:'i',name:'x'}}]});
const reply=(text,phone='557999887766')=>incomingReplies({event:'messages.upsert',data:{key:{fromMe:false,remoteJid:phone+'@s.whatsapp.net'},message:{conversation:text}}})[0];
const step=(waitMinutes,extra={})=>({waitMinutes,text:'Oi, {{primeiro_nome}}! Sobre *{{nome_produto}}*: {{link}}',image:'',...extra});
const JPEG=Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xe0]),Buffer.alloc(40,1)]);

function setup({mode='live',flow={},numbers=['rec'],random=()=>0,settings={}}={}){
 const st=store(':memory:',{defaultConnection:{key:'principal',name:'Entregas',instanceName:'principal',webhookKeyHash:'x'}});
 for(const [key,name] of [['calc','Calculadora'],['mapa','Mapa']])st.saveProduct({key,name,template:'Acesso ao produto aqui',active:true});
 for(const key of [KEY,WIAPY])st.saveIntegration({key,name:key,tokenHash:'a'.repeat(64),mappings:[{productKey:'calc',externalIds:['OFERTA']},{productKey:'mapa',externalIds:['MAPA']}]});
 for(const key of numbers){st.saveConnection({key,name:'Número '+key,instanceName:key});st.updateConnection(key,{name:'Número '+key,purpose:'recovery'});}
 const recovery=createRecovery(st,{random});
 const save=(change,key='calc')=>recovery.saveFlow(key,recovery.checkFlow({...structuredClone(DEFAULT_FLOW),enabled:true,...change}));
 save(flow);recovery.saveSettings({mode,...settings});
 return {st,recovery,save,one:()=>st.db.prepare('SELECT * FROM recoveries ORDER BY id DESC').get(),receive:(payload,now,key=KEY)=>recovery.receive(key,normalizeRecovery(payload),now)};
}
let mids=0;
const deliver=(recovery,now,result={})=>{const item=recovery.next(now);if(item)recovery.complete(item.row,item.index,{state:'accepted',mid:'mid'+(++mids),...result},now);return item;};

// ---------- Casos de uso ----------
test('caso: produto com uma única mensagem de Pix',()=>{
 const {recovery,one,receive}=setup({flow:{pix:{enabled:true,steps:[step(10)]},cart:{enabled:false,steps:[]}}});
 assert.equal(receive(pix(),at(9)),'scheduled');assert.equal(recovery.next(at(9)+9*MIN),null);
 const item=deliver(recovery,at(9)+10*MIN);assert.match(item.message_text,/^Oi, Marcos! Sobre \*Calculadora\*: https:\/\/pay\.example\.com\/x\?utm_source=FB&src=entregazap_recuperacao$/);
 assert.equal(item.connection_key,'rec');assert.equal(one().state,'finished');assert.equal(recovery.next(at(9)+20*DAY),null);
 assert.equal(receive(cart(),at(9),WIAPY),'kind_disabled');
});

test('caso: uma mensagem agora e outra depois de 7 dias',()=>{
 const {recovery,one,receive}=setup({flow:{pix:{enabled:true,steps:[step(10),step(7*1440)]}}}),start=at(9);receive(pix(),start);
 assert.ok(deliver(recovery,start+10*MIN));assert.equal(recovery.next(start+6*DAY),null);assert.ok(deliver(recovery,start+10*MIN+7*DAY));assert.equal(one().sent,2);assert.equal(one().state,'finished');
});

test('caso: produto que só recupera checkout abandonado, e produto sem recuperação',()=>{
 const {recovery,receive}=setup({flow:{checkoutUrl:'https://checkout.example.com/c',pix:{enabled:false,steps:[]},cart:{enabled:true,steps:[step(20)]}}});
 assert.equal(receive(pix(),at(9)),'kind_disabled');assert.equal(receive(cart(),at(9),WIAPY),'scheduled');assert.match(deliver(recovery,at(10)).message_text,/checkout\.example\.com\/c/);
 assert.equal(receive(person(1,'MAPA'),at(9)),'product_disabled');
});

test('caso: um produto usa número de recuperação e outro usa o mesmo da entrega',()=>{
 const {recovery,save,receive}=setup();save({number:'delivery'},'mapa');receive(person(1),at(9));receive(person(2,'MAPA'),at(9));
 assert.deepEqual([deliver(recovery,at(10)).connection_key,deliver(recovery,at(10)).connection_key].sort(),['principal','rec']);assert.deepEqual(recovery.numbersInUse().sort(),['principal','rec']);
});

test('caso: dois números de recuperação dividem as pessoas e cada uma continua no mesmo número',()=>{
 const {st,recovery,receive}=setup({numbers:['rec1','rec2']});for(let n=1;n<=4;n++)receive(person(n),at(9));
 for(let minute=0;minute<30;minute++)deliver(recovery,at(10)+minute*MIN);
 const first=st.db.prepare('SELECT id,connection_key FROM recoveries').all();assert.deepEqual(first.map(row=>row.connection_key).sort(),['rec1','rec1','rec2','rec2']);
 for(let minute=0;minute<60;minute++)deliver(recovery,at(18)+30*MIN+minute*MIN);
 assert.deepEqual(st.db.prepare('SELECT id,connection_key FROM recoveries WHERE sent=2').all(),first);
});

test('caso: mensagem com imagem sai como foto com legenda',async()=>{
 const {recovery,save,receive}=setup(),{id}=recovery.addImage(JPEG);save({pix:{enabled:true,steps:[step(10,{image:id})]}});receive(pix(),at(9));
 const item=deliver(recovery,at(10));assert.equal(item.image.mime,'image/jpeg');let sent;
 const mock=async(url,options)=>({ok:true,json:async()=>url.includes('connectionState')?{instance:{state:'open'}}:url.includes('whatsappNumbers')?[{exists:true}]:(sent={url,body:JSON.parse(options.body)},{key:{id:'x'}})});
 assert.equal((await sendEvolution(item,{provider:'evolution',evolutionUrl:'https://example.com',instance:'rec',evolutionKey:'k'},mock)).state,'accepted');
 assert.match(sent.url,/sendMedia\/rec$/);assert.equal(sent.body.mediatype,'image');assert.equal(sent.body.caption,item.message_text);assert.deepEqual(Buffer.from(sent.body.media,'base64'),JPEG);
 assert.throws(()=>recovery.addImage(Buffer.from('<svg onload=alert(1)>'.repeat(3))),/invalid_image/);assert.throws(()=>recovery.addImage(Buffer.alloc(LIMITS.imageBytes+1)),/image_too_large/);
 assert.throws(()=>save({pix:{enabled:true,steps:[step(10,{image:id,text:'a'.repeat(1001)})]}}),/caption_too_long/);assert.throws(()=>save({pix:{enabled:true,steps:[step(10,{image:'nao-existe'})]}}),/image_not_found/);
 const extra=recovery.addImage(Buffer.concat([JPEG,Buffer.from([9])]));recovery.prune(Date.now()+2*DAY);assert.ok(recovery.image(id));assert.equal(recovery.image(extra.id),undefined);
});

// ---------- Proteção do número ----------
test('nunca manda duas ao mesmo tempo: respeita o intervalo sorteado por número',()=>{
 const {recovery,receive}=setup({settings:{minGap:4,maxGap:12}});receive(person(1),at(9));receive(person(2),at(9));
 assert.ok(deliver(recovery,at(10)));assert.equal(recovery.next(at(10)+4*MIN-1),null);assert.ok(deliver(recovery,at(10)+4*MIN));
});

test('número novo começa com 10 pessoas por dia e sobe aos poucos até o teto',()=>{
 const {recovery,receive}=setup({settings:{dailyMax:14,minGap:3,maxGap:5},flow:{pix:{enabled:true,steps:[step(10)]}}});
 const run=day=>{let sent=0;for(let time=at(9,day);time<at(19,day);time+=MIN)if(deliver(recovery,time)){sent++;recovery.status({id:'mid'+mids,status:'delivered'});}return sent;};
 for(let n=1;n<=30;n++)receive(person(n),at(8));assert.equal(run(22),10);
 for(let n=31;n<=60;n++)receive(person(n),at(8,24));assert.equal(run(24),14);
});

test('pausa o número sozinho quando há sinais de rejeição, e só volta se alguém mandar',()=>{
 for(const signal of ['optouts','failures','undelivered']){
  const {st,recovery,receive}=setup({settings:{minGap:3,maxGap:5}});for(let n=1;n<=8;n++)receive(person(n),at(9));let time=at(10);
  for(let n=1;n<=5;n++){deliver(recovery,time,{mid:signal+n});time+=5*MIN;
   if(signal==='optouts'&&n<=3)recovery.reply({optOut:true,jids:[],phoneKey:phoneKey('7999'+String(1000000+n))},time);
   if(signal==='failures'&&n<=3)recovery.status({id:signal+n,status:'failed'},time);}
  if(signal==='undelivered')time+=4*HOUR;
  assert.equal(recovery.next(time),null,signal);assert.equal(recovery.numbers().find(item=>item.key==='rec').paused,signal);
  recovery.resumeNumber('rec',time+1);assert.ok(recovery.next(time+HOUR),signal);st.db.close();
 }
});

test('mensagens entregues não pausam; número pausado não trava o outro',()=>{
 let {recovery,receive}=setup({settings:{minGap:3,maxGap:5}});for(let n=1;n<=8;n++)receive(person(n),at(9));
 for(let n=0;n<6;n++){deliver(recovery,at(10)+n*5*MIN,{mid:'ok'+n});recovery.status({id:'ok'+n,status:'delivered'});}assert.ok(recovery.next(at(16)));
 let st;({st,recovery,receive}=setup({numbers:['rec1','rec2']}));st.db.prepare("INSERT INTO settings VALUES('recovery_paused:rec1','failures')").run();receive(person(1),at(9));assert.equal(deliver(recovery,at(10)).connection_key,'rec2');
});

test('horário comercial, domingo e abertura do dia espalhada',()=>{
 const hours={startHour:8,endHour:20,sunday:false};assert.equal(withinHours(at(23),hours,()=>0),at(8,23));assert.equal(withinHours(at(3),hours,()=>0),at(8));assert.equal(withinHours(at(20),hours,()=>0),at(8,23));assert.equal(withinHours(at(19),hours),at(19));
 assert.equal(withinHours(at(21,26),hours,()=>0),at(8,28));assert.equal(withinHours(at(10,27),hours,()=>0),at(8,28));assert.equal(withinHours(at(10,27),{...hours,sunday:true}),at(10,27));assert.equal(withinHours(at(23),hours,()=>0.5),at(8,23)+22.5*MIN);
});

// ---------- Paradas ----------
test('compra aprovada para tudo, inclusive em outro pedido ou com telefone sem o nono dígito',()=>{
 for(const client of [{},{email:'outro@example.com',phone:'7999887766'},{phone:''}]){const {recovery,one,receive}=setup();receive(pix('a'),at(9));recovery.paid(KEY,paidEvent('b',client),at(9)+MIN);assert.equal(one().state,'paid');assert.equal(recovery.next(at(10)),null);assert.equal(recovery.list({from:0}).total,0);}
 const {recovery,one,receive}=setup();receive(pix('a'),at(9));deliver(recovery,at(10));recovery.paid(KEY,paidEvent('a'),at(11));assert.equal(one().state,'recovered');assert.equal(recovery.list({from:0}).indicators.recovered,1);
});

test('pagamento ou resposta durante o envio não é sobrescrito',()=>{
 const {recovery,one,receive}=setup();receive(pix('a'),at(9));const item=recovery.next(at(10));recovery.paid(KEY,paidEvent('a'),at(10));recovery.complete(item.row,item.index,{state:'accepted',mid:'corrida'},at(10));assert.equal(one().state,'paid');assert.equal(recovery.next(at(19)),null);
});

test('resposta interrompe; pedido para parar vale para sempre',()=>{
 let {recovery,one,receive}=setup();receive(pix(),at(9));recovery.reply(reply('oi'),at(9));assert.equal(one().state,'active');
 deliver(recovery,at(10));recovery.reply(reply('Quanto custa?'),at(11));assert.equal(one().state,'replied');assert.equal(recovery.next(at(19)),null);
 ({recovery,one,receive}=setup());receive(pix(),at(9));deliver(recovery,at(10));recovery.reply(reply('PARAR'),at(11));assert.equal(one().state,'opted_out');assert.equal(receive(pix('z'),at(9)+30*DAY),'opted_out');
});

test('resposta identificada pelo LID devolvido no envio',()=>{
 const {recovery,one,receive}=setup();receive(pix(),at(9));deliver(recovery,at(10),{jid:'123@lid'});
 recovery.reply(incomingReplies({event:'MESSAGES_UPSERT',data:[{key:{fromMe:false,remoteJid:'123@lid'},message:{conversation:'opa'}}]})[0],at(11));assert.equal(one().state,'replied');
});

test('reconhece pedidos para parar sem confundir com dúvidas',()=>{
 for(const value of ['parar','Pare!','PARAR por favor','não quero receber mais','para de mandar mensagem','não me mande mais','não tenho interesse'])assert.equal(isOptOut(value),true,value);
 for(const value of ['quero parar de perder dinheiro na precificação','não consegui pagar','para que serve?','não recebi o link','não me enviaram o acesso'])assert.equal(isOptOut(value),false,value);
});

test('uma pessoa não recebe duas sequências, nem de produtos diferentes',()=>{
 const {st,recovery,save,one,receive}=setup();save({},'mapa');receive(pix('a'),at(9));
 assert.equal(receive(pix('b',{checkoutUrl:'https://pay.example.com/novo'}),at(9)+5*MIN),'merged');assert.equal(st.db.prepare('SELECT COUNT(*) AS n FROM recoveries').get().n,1);assert.equal(recovery.next(at(9)+10*MIN),null);assert.match(deliver(recovery,at(9)+15*MIN).message_text,/novo/);
 assert.equal(receive(pix('m',{offerCode:'MAPA'}),at(11)),'recently_contacted');deliver(recovery,at(18));assert.equal(one().state,'finished');
 assert.equal(receive(pix('c'),at(9,24)),'recently_contacted');assert.equal(receive(pix('d'),at(9)+8*DAY),'scheduled');
});

test('quem já comprou o produto não entra, nem aviso atrasado de pedido pago',()=>{
 const {st,receive}=setup();st.add({id:'v',payment_id:'pago',phone:'557999887766',email:'x@example.com',kind:'catalog',product_keys:'["calc"]',message_text:'ok'});
 assert.equal(receive(pix(),at(9)),'already_bought');assert.equal(receive(pix('pago',{client:{name:'O',email:'o@example.com',phone:'11988887777'}}),at(9)),'already_bought');
});

test('Wiapy: Pix usa o próprio link só na primeira mensagem; checkout aprende o produto',()=>{
 const unpaid={payment:{id:'w1',status:'unpaid',payment_method:'pix',pix_boleto:{code:'000201',url:'https://wiapy.com/pix'}},customer:{name:'Bia',email:'b@example.com',mobile_phone:'(11) 98888-7777'},checkout:{id:'chk2',title:'Outro nome',orderbump:[]},products:[{id:'OFERTA'}]};
 const abandoned={...cart(7,'chk2'),checkout:{id:'chk2',title:'Outro nome',orderbump:null}};
 const {recovery,save,one,receive}=setup();assert.equal(receive(abandoned,at(9),WIAPY),'unknown_product');
 assert.equal(receive(unpaid,at(9),WIAPY),'scheduled');assert.match(deliver(recovery,at(10)).message_text,/wiapy\.com\/pix/);assert.equal(recovery.next(at(19)),null);assert.equal(one().reason,'missing_link');
 save({checkoutUrl:'https://checkout.example.com/c'});assert.equal(receive(abandoned,at(9,23),WIAPY),'scheduled');assert.match(deliver(recovery,at(10,23)).message_text,/começou a compra[\s\S]*checkout\.example\.com\/c/);
 assert.equal(normalizeRecovery({...unpaid,payment:{...unpaid.payment,payment_method:'credit_card'}}),null);assert.equal(normalizeRecovery({...unpaid,payment:{...unpaid.payment,status:'paid'}}),null);
});

test('simulação não envia e trocar de modo não dispara atrasados',()=>{
 const {recovery,one,receive}=setup({mode:'simulation',numbers:[]});receive(pix(),at(9));assert.equal(recovery.next(at(10)),null);assert.equal(one().sent,1);
 recovery.saveSettings({mode:'live'});assert.equal(one().state,'stopped');assert.equal(recovery.next(at(19)),null);assert.equal(recovery.numbersInUse(),null);
});

test('WhatsApp desconectado adia; atrasada demais é descartada; número cortado não recebe',()=>{
 const {recovery,one,receive}=setup();receive(pix(),at(9));deliver(recovery,at(10),{state:'retry',error:'evolution_disconnected'});assert.equal(one().state,'active');assert.equal(one().sent,0);assert.equal(recovery.next(at(10)+MIN),null);
 assert.equal(recovery.next(at(10,25)),null);assert.equal(one().reason,'stale');
 for(const number of ['123','(55) 62998-1134'])assert.equal(receive(pix('i'+number,{client:{name:'I',email:number.length+'@example.com',phone:number}}),at(9)),'invalid_phone');
});

test('configuração recusa insistência, excesso e variável desconhecida',()=>{
 const {recovery,save}=setup(),steps=list=>()=>save({pix:{enabled:true,steps:list}});
 assert.throws(steps([step(10),step(30)]),/invalid_wait/);assert.throws(steps([step(1)]),/invalid_wait/);assert.throws(steps(Array.from({length:6},()=>step(300))),/invalid_steps/);assert.throws(steps([]),/invalid_steps/);assert.throws(steps([step(10,{text:'Oi, aqui vai {{senha}}'})]),/invalid_variable/);assert.throws(steps([step(10),step(300,{text:'Pix de novo: {{codigo_pix}}'})]),/invalid_pix_code/);
 assert.throws(()=>save({checkoutUrl:'http://inseguro.com'}),/invalid_url/);assert.throws(()=>save({number:'nao_existe'}),/invalid_connection/);assert.throws(()=>save({pix:{enabled:false,steps:[]},cart:{enabled:false,steps:[]}}),/nothing_enabled/);
 assert.throws(()=>recovery.saveSettings({endHour:23}),/invalid_hours/);assert.throws(()=>recovery.saveSettings({dailyMax:500}),/invalid_daily/);assert.throws(()=>recovery.saveSettings({minGap:1}),/invalid_gap/);
});

test('número de recuperação nunca entrega compra',()=>{
 const {st}=setup();assert.equal(st.defaultConnection().key,'principal');assert.throws(()=>st.saveProduct({key:'novo',name:'Produto novo',template:'Acesso ao produto aqui',active:true,connectionKey:'rec'}),/invalid_connection/);
 assert.throws(()=>st.updateConnection('principal',{name:'Entregas',purpose:'recovery'}),/connection_is_default/);
 st.saveConnection({key:'extra',name:'Extra',instanceName:'extra'});st.saveProduct({key:'novo',name:'Produto novo',template:'Acesso ao produto aqui',active:true,connectionKey:'extra'});assert.throws(()=>st.updateConnection('extra',{name:'Extra',purpose:'recovery'}),/connection_in_use/);
});

test('diagnóstico guarda só nomes de campos e telefone é comparado sem o nono dígito',()=>{
 assert.deepEqual(payloadShape({client:{name:'Segredo'},items:[{id:1}]}),['client','client.name','items','items.id']);
 assert.equal(phoneKey('5579999887766'),phoneKey('557999887766@s.whatsapp.net'));assert.equal(phoneKey('(79) 99988-7766'),phoneKey('5579999887766'));assert.equal(phoneKey('123@lid'),'');
});
