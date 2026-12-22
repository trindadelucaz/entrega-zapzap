import test from 'node:test';
import assert from 'node:assert/strict';
import {store} from '../src/store.js';
import {normalizeWebhookPayload} from '../src/webhooks.js';
import {createRecovery,normalizeRecovery,incomingReplies,isOptOut,withinHours,phoneKey,payloadShape,DEFAULT_SETTINGS} from '../src/recovery.js';

const MIN=60000,HOUR=60*MIN,DAY=24*HOUR,KEY='wiven_teste_123',WIAPY='wiapy_teste_123';
const at=(hour,day=22)=>Date.UTC(2026,11,day,hour+3); // horário de Brasília
const pix=(order='p1',extra={})=>({event:'TRANSACTION_CREATED',offerCode:'OFERTA',checkoutUrl:'https://pay.example.com/x?utm_source=FB',orderId:order,transaction:{id:'t'+order,status:'PENDING',paymentMethod:'PIX'},client:{name:'MARCOS silva',email:'M@example.com',phone:'79999887766'},...extra});
const paidEvent=(order,client={})=>normalizeWebhookPayload({...pix(order),event:'TRANSACTION_PAID',transaction:{id:'t'+order,status:'COMPLETED'},client:{...pix().client,...client},orderItems:[{product:{id:'i',name:'x'}}]});
const reply=(text,phone='557999887766')=>incomingReplies({event:'messages.upsert',data:{key:{fromMe:false,remoteJid:phone+'@s.whatsapp.net'},message:{conversation:text}}})[0];

function setup(mode='live',change={}){
 const st=store(':memory:',{defaultConnection:{key:'principal',name:'Principal',instanceName:'principal',webhookKeyHash:'x'}});
 st.saveProduct({key:'calc',name:'Calculadora',template:'Acesso ao produto aqui',active:true});
 for(const key of [KEY,WIAPY])st.saveIntegration({key,name:key,tokenHash:'a'.repeat(64),mappings:[{productKey:'calc',externalIds:['OFERTA']}]});
 const recovery=createRecovery(st,{random:()=>0});recovery.saveSettings({...structuredClone(DEFAULT_SETTINGS),mode,...change});
 return {st,recovery,one:()=>st.db.prepare('SELECT * FROM recoveries ORDER BY id DESC').get()};
}
const deliver=(recovery,now,result={state:'accepted',mid:'m'})=>{const item=recovery.next(now);if(item)recovery.complete(item.row,item.index,result,now);return item;};

test('Pix não pago: duas mensagens, link rastreado e sequência encerrada',()=>{
 const {recovery,one}=setup(),start=at(9);assert.equal(recovery.receive(KEY,normalizeRecovery(pix()),start),'scheduled');
 assert.equal(recovery.next(start+9*MIN),null);
 const first=deliver(recovery,start+10*MIN);assert.match(first.message_text,/^Oi, Marcos!/);assert.match(first.message_text,/src=entregazap_recuperacao/);assert.match(first.message_text,/utm_source=FB/);assert.equal(first.connection_key,'principal');
 assert.equal(recovery.next(start+10*MIN+8*HOUR-1),null);assert.ok(deliver(recovery,start+10*MIN+8*HOUR));
 assert.equal(one().state,'finished');assert.equal(one().sent,2);assert.equal(recovery.next(start+20*DAY),null);
});

test('fora do horário espera a abertura do dia seguinte',()=>{
 const hours={startHour:8,endHour:20};assert.equal(withinHours(at(23),hours,()=>0),at(8,23));assert.equal(withinHours(at(3),hours,()=>0),at(8));assert.equal(withinHours(at(20),hours,()=>0),at(8,23));assert.equal(withinHours(at(19),hours),at(19));
 const {recovery,one}=setup();recovery.receive(KEY,normalizeRecovery(pix()),at(22));assert.equal(one().due,at(8,23));
});

test('compra aprovada para tudo, inclusive paga em outro pedido ou com telefone sem o nono dígito',()=>{
 for(const client of [{},{email:'outro@example.com',phone:'7999887766'},{phone:''}]){
  const {recovery,one}=setup();recovery.receive(KEY,normalizeRecovery(pix('a')),at(9));recovery.paid(KEY,paidEvent('b',client),at(9)+MIN);
  assert.equal(one().state,'paid');assert.equal(recovery.next(at(10)),null);
 }
 const {recovery,one}=setup();recovery.receive(KEY,normalizeRecovery(pix('a')),at(9));deliver(recovery,at(10));recovery.paid(KEY,paidEvent('a'),at(11));assert.equal(one().state,'recovered');assert.equal(recovery.list({from:0}).indicators.recovered,1);
});

test('resposta interrompe; pedido para parar vale para sempre',()=>{
 let {recovery,one}=setup();recovery.receive(KEY,normalizeRecovery(pix()),at(9));recovery.reply(reply('oi'),at(9));assert.equal(one().state,'active');
 deliver(recovery,at(10));recovery.reply(reply('Quanto custa?'),at(11));assert.equal(one().state,'replied');assert.equal(recovery.next(at(19)),null);
 ({recovery,one}=setup());recovery.receive(KEY,normalizeRecovery(pix()),at(9));deliver(recovery,at(10));recovery.reply(reply('PARAR'),at(11));assert.equal(one().state,'opted_out');
 assert.equal(recovery.receive(KEY,normalizeRecovery(pix('z')),at(9)+30*DAY),'opted_out');
});

test('resposta identificada pelo LID devolvido no envio',()=>{
 const {recovery,one}=setup();recovery.receive(KEY,normalizeRecovery(pix()),at(9));deliver(recovery,at(10),{state:'accepted',jid:'123@lid'});
 recovery.reply(incomingReplies({event:'MESSAGES_UPSERT',data:[{key:{fromMe:false,remoteJid:'123@lid'},message:{conversation:'opa'}}]})[0],at(11));assert.equal(one().state,'replied');
});

test('reconhece pedidos para parar sem confundir com dúvidas',()=>{
 for(const value of ['parar','Pare!','PARAR por favor','não quero receber mais','para de mandar mensagem','não me mande mais','não tenho interesse'])assert.equal(isOptOut(value),true,value);
 for(const value of ['quero parar de perder dinheiro na precificação','não consegui pagar','para que serve?','não recebi o link','não me enviaram o acesso'])assert.equal(isOptOut(value),false,value);
});

test('uma pessoa não recebe duas sequências; Pix novo só atualiza o link',()=>{
 const {st,recovery,one}=setup();recovery.receive(KEY,normalizeRecovery(pix('a')),at(9));
 assert.equal(recovery.receive(KEY,normalizeRecovery(pix('b',{checkoutUrl:'https://pay.example.com/novo'})),at(9)+5*MIN),'merged');
 assert.equal(st.db.prepare('SELECT COUNT(*) AS n FROM recoveries').get().n,1);assert.equal(recovery.next(at(9)+10*MIN),null);assert.match(deliver(recovery,at(9)+15*MIN).message_text,/novo/);
 deliver(recovery,at(18));assert.equal(one().state,'finished');assert.equal(recovery.receive(KEY,normalizeRecovery(pix('c')),at(9,24)),'recently_contacted');
 assert.equal(recovery.receive(KEY,normalizeRecovery(pix('d')),at(9)+8*DAY),'scheduled');
});

test('quem já comprou o produto não entra, nem aviso atrasado de pedido pago',()=>{
 const {st,recovery}=setup();st.add({id:'v',payment_id:'pago',phone:'557999887766',email:'x@example.com',kind:'catalog',product_keys:'["calc"]',message_text:'ok'});
 assert.equal(recovery.receive(KEY,normalizeRecovery(pix()),at(9)),'already_bought');
 assert.equal(recovery.receive(KEY,normalizeRecovery(pix('pago',{client:{name:'O',email:'o@example.com',phone:'11988887777'}})),at(9)),'already_bought');
});

test('simulação não devolve envio e trocar de modo não dispara atrasados',()=>{
 const {recovery,one}=setup('simulation');recovery.receive(KEY,normalizeRecovery(pix()),at(9));assert.equal(recovery.next(at(10)),null);assert.equal(one().sent,1);
 recovery.saveSettings({...recovery.settings(),mode:'live'});assert.equal(one().state,'stopped');assert.equal(recovery.next(at(19)),null);
 assert.equal(recovery.receive(KEY,normalizeRecovery(pix('n')),at(9)),'scheduled');
});

test('Wiapy: Pix usa o próprio link só na primeira mensagem; carrinho aprende o produto do checkout',()=>{
 const customer={name:'Ana',email:'ana@example.com',mobile_phone:'(11) 98888-7777'},checkout={id:'chk',title:'Outro nome',orderbump:[]};
 const unpaid={payment:{id:'w1',status:'unpaid',payment_method:'pix',pix_boleto:{code:'000201',url:'https://wiapy.com/pix'}},customer,checkout,products:[{id:'OFERTA'}]},cart={payment:null,customer:{...customer,email:'b@example.com',mobile_phone:'(11) 97777-6666'},checkout:{id:'chk',title:'Outro nome',orderbump:null},products:null};
 const {recovery,one}=setup();assert.equal(recovery.receive(WIAPY,normalizeRecovery(cart),at(9)),'unknown_product');
 assert.equal(recovery.receive(WIAPY,normalizeRecovery(unpaid),at(9)),'scheduled');assert.match(deliver(recovery,at(10)).message_text,/wiapy\.com\/pix/);
 assert.equal(recovery.next(at(19)),null);assert.equal(one().reason,'missing_link');
 recovery.saveSettings({...recovery.settings(),products:[{key:'calc',enabled:true,checkoutUrl:'https://checkout.example.com/c'}]});
 assert.equal(recovery.receive(WIAPY,normalizeRecovery(cart),at(9)),'scheduled');assert.match(deliver(recovery,at(10)).message_text,/começou a compra[\s\S]*checkout\.example\.com\/c/);
 assert.equal(normalizeRecovery({...unpaid,payment:{...unpaid.payment,payment_method:'credit_card'}}),null);assert.equal(normalizeRecovery({...unpaid,payment:{...unpaid.payment,status:'paid'}}),null);
});

test('WhatsApp desconectado adia; envio antigo demais é descartado; telefone inválido não envia',()=>{
 const {recovery,one}=setup();recovery.receive(KEY,normalizeRecovery(pix()),at(9));deliver(recovery,at(10),{state:'retry',error:'evolution_disconnected'});assert.equal(one().state,'active');assert.equal(one().sent,0);
 assert.equal(recovery.next(at(10,25)),null);assert.equal(one().reason,'stale');
 assert.equal(recovery.receive(KEY,normalizeRecovery(pix('i',{client:{name:'I',email:'i@example.com',phone:'123'}})),at(9)),'invalid_phone');
});

test('configuração recusa insistência, horário ruim e variável desconhecida',()=>{
 const {recovery}=setup(),base=recovery.settings(),edit=change=>{const copy=structuredClone(base);change(copy);return copy;};
 assert.throws(()=>recovery.saveSettings(edit(x=>{x.steps[1].waitMinutes=30;})),/invalid_wait/);assert.throws(()=>recovery.saveSettings(edit(x=>{x.endHour=23;})),/invalid_hours/);assert.throws(()=>recovery.saveSettings(edit(x=>{x.steps[0].text+=' {{senha}}';})),/invalid_variable/);
 assert.throws(()=>recovery.saveSettings({...base,products:[{key:'calc',checkoutUrl:'http://inseguro.com'}]}),/invalid_url/);
});

test('diagnóstico guarda só nomes de campos e telefone é comparado sem o nono dígito',()=>{
 assert.deepEqual(payloadShape({client:{name:'Segredo'},items:[{id:1}]}),['client','client.name','items','items.id']);
 assert.equal(phoneKey('5579999887766'),phoneKey('557999887766@s.whatsapp.net'));assert.equal(phoneKey('(79) 99988-7766'),phoneKey('5579999887766'));assert.equal(phoneKey('123@lid'),'');
});

test('Pix pago sozinho fica fora da lista e número cortado não recebe mensagem',()=>{
 const {recovery,one}=setup();recovery.receive(KEY,normalizeRecovery(pix()),at(9));assert.equal(recovery.list({from:0}).indicators.received,0);assert.equal(recovery.list({from:0}).total,1);
 recovery.paid(KEY,paidEvent('p1'),at(9)+MIN);assert.equal(recovery.list({from:0}).total,0);
 assert.equal(recovery.receive(KEY,normalizeRecovery(pix('c',{client:{name:'C',email:'c@example.com',phone:'(55) 62998-1134'}})),at(9)),'invalid_phone');assert.equal(one().state,'failed');
});
