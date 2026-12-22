import {phone} from './core.js';

// Recuperação de vendas: poucas mensagens, em horário comercial, e parada imediata
// quando a pessoa paga, responde ou pede para não receber mais.

const MINUTE=60000,HOUR=60*MINUTE,DAY=24*HOUR,TIMEZONE=-3*HOUR;
export const PERSON_INTERVAL=7*DAY;
const DAILY_LIMIT=60,STALE=DAY,RETENTION=90*DAY,ATTRIBUTION=7*DAY;
const VARIABLES=new Set(['primeiro_nome','nome_cliente','nome_produto','link','codigo_pix']);
const text=(value,max=200)=>String(value??'').trim().slice(0,max);
const httpsUrl=value=>{try{const url=new URL(text(value,2000));return url.protocol==='https:'?url.href:'';}catch{return '';}};
const parse=(value,fallback)=>{try{return JSON.parse(value)??fallback;}catch{return fallback;}};

const STOP_LINE='Se mudou de ideia, tudo bem. É só responder PARAR que eu não mando mais mensagem.';
export const DEFAULT_SETTINGS={
 mode:'simulation',startHour:8,endHour:20,connectionKey:'',
 steps:[
  {enabled:true,waitMinutes:10,
   text:`Oi, {{primeiro_nome}}! Aqui é do suporte. 😊\n\nVi que você gerou o Pix de *{{nome_produto}}*, mas o pagamento ainda não caiu. Deu algum problema ou ficou alguma dúvida? Me responde por aqui que eu te ajudo.\n\nSe quiser concluir, é por este link:\n{{link}}\n\n${STOP_LINE}`,
   textCart:`Oi, {{primeiro_nome}}! Aqui é do suporte. 😊\n\nVi que você começou a compra de *{{nome_produto}}* e não terminou. Deu algum problema ou ficou alguma dúvida? Me responde por aqui que eu te ajudo.\n\nSe quiser concluir, é por este link:\n{{link}}\n\n${STOP_LINE}`},
  {enabled:true,waitMinutes:480,text:`Oi, {{primeiro_nome}}! Ficou alguma dúvida sobre *{{nome_produto}}*?\n\nPode me perguntar por aqui, eu mesmo te respondo.\n\nSe ainda quiser, o link continua este:\n{{link}}\n\n${STOP_LINE}`},
  {enabled:false,waitMinutes:2880,text:`Oi, {{primeiro_nome}}! Essa é a minha última mensagem sobre *{{nome_produto}}*, para não te incomodar.\n\nSe um dia quiser, o link é este:\n{{link}}\n\nQualquer dúvida, estou por aqui.`}
 ]
};

// O WhatsApp de muitos DDDs não usa o nono dígito: compara DDD + 8 últimos números.
export function phoneKey(value){const digits=String(value||'').split('@')[0].split(':')[0].replace(/\D/g,'');const local=digits.length>=12&&digits.startsWith('55')?digits.slice(2):digits;return local.length>=10?local.slice(0,2)+local.slice(-8):'';}

export function withinHours(time,{startHour,endHour},random=Math.random){
 const local=new Date(time+TIMEZONE),hour=local.getUTCHours();
 if(hour>=startHour&&hour<endHour)return time;
 const opening=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate()+(hour>=endHour?1:0),startHour)-TIMEZONE;
 return opening+Math.floor(random()*20*MINUTE);
}

export function normalizeRecovery(payload){
 if(!payload||typeof payload!=='object')return null;
 // Wiapy: carrinho abandonado chega sem pagamento e sem link.
 if(payload.payment===null&&payload.customer&&payload.checkout?.id){
  const contact={name:text(payload.customer.name),email:text(payload.customer.email,254).toLowerCase(),phone:text(payload.customer.mobile_phone,80)};
  return {kind:'cart',orderId:'',checkoutId:text(payload.checkout.id,160),checkoutTitle:text(payload.checkout.title),productIds:[],customer:contact,link:'',pixUrl:'',pixCode:''};
 }
 // Wiapy: Pix gerado nasce com status "unpaid".
 if(payload.payment?.id&&payload.customer&&String(payload.payment.status).toLowerCase()==='unpaid'){
  if(String(payload.payment.payment_method).toLowerCase()!=='pix')return null;
  const contact={name:text(payload.customer.name),email:text(payload.customer.email,254).toLowerCase(),phone:text(payload.customer.mobile_phone||payload.customer.phone,80)};
  return {kind:'pix',orderId:text(payload.payment.id,100),checkoutId:text(payload.checkout?.id,160),checkoutTitle:text(payload.checkout?.title),productIds:(Array.isArray(payload.products)?payload.products:[]).map(item=>text(item?.id,160)).filter(Boolean),customer:contact,link:'',pixUrl:httpsUrl(payload.payment.pix_boleto?.url),pixCode:text(payload.payment.pix_boleto?.code,1000)};
 }
 // Wiven: mesmo formato da venda aprovada, com outro evento.
 if(payload.event==='TRANSACTION_CREATED'&&payload.transaction&&payload.client){
  if(!/pix/i.test(String(payload.transaction.paymentMethod||'')))return null;
  if(['COMPLETED','FAILED','REFUNDED','CANCELED'].includes(String(payload.transaction.status||'').toUpperCase()))return null;
  const contact={name:text(payload.client.name),email:text(payload.client.email,254).toLowerCase(),phone:text(payload.client.phone,80)};
  return {kind:'pix',orderId:text(payload.orderId||payload.transaction.id,100),checkoutId:'',checkoutTitle:'',productIds:[text(payload.offerCode,160)].filter(Boolean),customer:contact,link:httpsUrl(payload.checkoutUrl),pixUrl:'',pixCode:''};
 }
 return null;
}

// Só os nomes dos campos, sem valores: ajuda a adaptar formatos novos sem guardar dados pessoais.
export function payloadShape(value,prefix='',depth=0){
 if(!value||typeof value!=='object'||depth>3)return [];
 const source=Array.isArray(value)?value[0]:value;if(!source||typeof source!=='object')return [];
 return Object.keys(source).slice(0,40).flatMap(key=>{const path=prefix+key;return [path,...payloadShape(source[key],path+'.',depth+1)];}).slice(0,120);
}

// Mensagens recebidas: usadas apenas para saber quem respondeu. O texto não é guardado.
export function incomingReplies(payload){
 if(String(payload?.event).replace(/[.-]/g,'_').toUpperCase()!=='MESSAGES_UPSERT')return [];
 return (Array.isArray(payload.data)?payload.data:[payload.data]).filter(item=>item?.key?.fromMe===false&&item.message).map(item=>{
  const jids=[item.key.remoteJidAlt,item.key.senderPn,item.key.remoteJid].filter(value=>typeof value==='string');
  if(jids.some(value=>/@(g\.us|broadcast|newsletter)$/.test(value)))return null;
  const body=text(item.message.conversation||item.message.extendedTextMessage?.text,300);
  return {phoneKey:phoneKey(jids.find(value=>value.endsWith('@s.whatsapp.net'))||''),jids,optOut:isOptOut(body)};
 }).filter(Boolean);
}
export function isOptOut(message){
 const clean=message.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z\s]/g,' ').replace(/\s+/g,' ').trim();
 return /^(parar|pare|sair|stop|cancelar|remover?|descadastrar)\b/.test(clean)&&clean.length<=30||clean==='para'
  ||/\bnao (me )?(mande|mandem|envie|enviem|perturbe|incomode)\b/.test(clean)||/\bpara de (me )?(mandar|enviar|perturbar|incomodar)\b/.test(clean)
  ||/\bnao (tenho interesse|quero (mais )?(receber|mensage))/.test(clean);
}

export function renderRecovery(template,values){return template.replace(/{{\s*([a-z_]+)\s*}}/g,(all,key)=>VARIABLES.has(key)?values[key]||'':all).replace(/\n{3,}/g,'\n\n').trim();}

export function createRecovery(st,{random=Math.random}={}){
 const db=st.db;
 db.exec(`CREATE TABLE IF NOT EXISTS recoveries(id INTEGER PRIMARY KEY,integration_key TEXT NOT NULL,kind TEXT NOT NULL,order_id TEXT NOT NULL DEFAULT '',product_key TEXT NOT NULL,name TEXT,email TEXT,phone TEXT,phone_key TEXT,jid TEXT NOT NULL DEFAULT '',link TEXT NOT NULL DEFAULT '',pix_url TEXT NOT NULL DEFAULT '',pix_code TEXT NOT NULL DEFAULT '',state TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',simulated INTEGER NOT NULL DEFAULT 0,step INTEGER NOT NULL DEFAULT 0,sent INTEGER NOT NULL DEFAULT 0,due INTEGER,last_sent INTEGER,paid_at INTEGER,created INTEGER NOT NULL,updated INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS recovery_log(id INTEGER PRIMARY KEY,recovery_id INTEGER NOT NULL,event TEXT NOT NULL,detail TEXT NOT NULL DEFAULT '',mid TEXT,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS recovery_optouts(phone_key TEXT PRIMARY KEY,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS recovery_products(product_key TEXT PRIMARY KEY,enabled INTEGER NOT NULL,checkout_url TEXT NOT NULL DEFAULT '');
 CREATE TABLE IF NOT EXISTS recovery_checkouts(integration_key TEXT NOT NULL,checkout_id TEXT NOT NULL,product_key TEXT NOT NULL,PRIMARY KEY(integration_key,checkout_id));
 CREATE INDEX IF NOT EXISTS recoveries_person ON recoveries(phone_key,created); CREATE INDEX IF NOT EXISTS recoveries_due ON recoveries(state,due); CREATE INDEX IF NOT EXISTS recovery_log_parent ON recovery_log(recovery_id); CREATE INDEX IF NOT EXISTS recovery_log_mid ON recovery_log(mid);`);
 const get=id=>db.prepare('SELECT * FROM recoveries WHERE id=?').get(id);
 const log=(id,event,detail='',mid=null,now=Date.now())=>db.prepare('INSERT INTO recovery_log(recovery_id,event,detail,mid,created) VALUES(?,?,?,?,?)').run(id,event,detail,mid,now);
 const close=(row,state,reason='',now=Date.now())=>{db.prepare('UPDATE recoveries SET state=?,reason=?,due=NULL,updated=? WHERE id=?').run(state,reason,now,row.id);log(row.id,state,reason,null,now);};
 const setting=key=>db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value;
 const saveSetting=(key,value)=>db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value);
 // Se o serviço caiu no meio de um envio, não dá para saber se a mensagem saiu: não repete.
 for(const row of db.prepare("SELECT * FROM recoveries WHERE state='sending'").all())close(row,'stopped','restart_during_send');

 const settings=()=>({...structuredClone(DEFAULT_SETTINGS),...parse(setting('recovery'),{})});
 const options=key=>{const row=db.prepare('SELECT * FROM recovery_products WHERE product_key=?').get(key);return {enabled:row?!!row.enabled:true,checkoutUrl:row?.checkout_url||''};};
 const nextStep=(config,from)=>config.steps.findIndex((step,index)=>index>=from&&step.enabled);
 const schedule=(config,base,index)=>withinHours(base+config.steps[index].waitMinutes*MINUTE,config,random);

 function resolveProduct(integrationKey,event){
  const catalog=new Map(st.products(true).map(product=>[product.key,product]));
  const mapped=st.integrationMappings(integrationKey).filter(item=>event.productIds.includes(item.externalId)).map(item=>catalog.get(item.productKey));
  const found=mapped.find(product=>product?.productType==='primary');
  if(found){
   if(event.checkoutId)db.prepare('INSERT INTO recovery_checkouts VALUES(?,?,?) ON CONFLICT(integration_key,checkout_id) DO UPDATE SET product_key=excluded.product_key').run(integrationKey,event.checkoutId,found.key);
   return found;
  }
  const learned=event.checkoutId&&db.prepare('SELECT product_key FROM recovery_checkouts WHERE integration_key=? AND checkout_id=?').get(integrationKey,event.checkoutId);
  if(learned)return catalog.get(learned.product_key);
  const title=event.checkoutTitle.toLowerCase();
  return title?[...catalog.values()].find(product=>product.productType==='primary'&&product.name.trim().toLowerCase()===title):undefined;
 }
 const samePerson=(key,email)=>({where:"((?<>'' AND phone_key=?) OR (?<>'' AND email=?))",args:[key,key,email,email]});
 function alreadyBought(event,key,productKey){
  if(event.orderId&&db.prepare("SELECT 1 FROM deliveries WHERE payment_id=? AND id NOT LIKE 'test:%' LIMIT 1").get(event.orderId))return true;
  const rows=db.prepare("SELECT product_keys FROM deliveries WHERE id NOT LIKE 'test:%' AND ((?<>'' AND lower(email)=?) OR (?<>'' AND substr(phone,3,2)||substr(phone,-8)=?))").all(event.customer.email,event.customer.email,key,key);
  return rows.some(row=>parse(row.product_keys,[]).includes(productKey));
 }

 return {
  settings,
  productOptions(){return st.products(true).filter(product=>product.productType==='primary'&&!product.hidden).map(product=>({key:product.key,name:product.name,active:product.active,...options(product.key)}));},
  observeShape(integrationKey,payload){saveSetting('shape:'+integrationKey,JSON.stringify({at:Date.now(),event:text(payload?.event||payload?.payment?.status,60),fields:payloadShape(payload)}));},
  shapes(){return db.prepare("SELECT key,value FROM settings WHERE key LIKE 'shape:%'").all().map(row=>({integrationKey:row.key.slice(6),...parse(row.value,{})}));},

  saveSettings(input,now=Date.now()){
   const current=settings(),mode=['off','simulation','live'].includes(input.mode)?input.mode:current.mode;
   const startHour=Number(input.startHour),endHour=Number(input.endHour);
   if(!Number.isInteger(startHour)||!Number.isInteger(endHour)||startHour<7||endHour>21||endHour-startHour<4)throw Error('invalid_hours');
   if(!Array.isArray(input.steps)||input.steps.length!==3)throw Error('invalid_steps');
   const checkText=value=>{const clean=text(value,2000);if(clean.length<10)throw Error('invalid_steps');for(const match of clean.matchAll(/{{\s*([^}]*?)\s*}}/g))if(!VARIABLES.has(match[1]))throw Error('invalid_variable');return clean;};
   const steps=input.steps.map((step,index)=>{
    const waitMinutes=Number(step.waitMinutes);
    // Da segunda em diante há um descanso mínimo, para a sequência nunca virar insistência.
    if(!Number.isInteger(waitMinutes)||waitMinutes<(index?240:5)||waitMinutes>10080)throw Error('invalid_wait');
    return {enabled:index===0||step.enabled===true,waitMinutes,text:checkText(step.text),...(index===0?{textCart:checkText(step.textCart)}:{})};
   });
   const connectionKey=text(input.connectionKey,60);if(connectionKey&&!st.connection(connectionKey)?.active)throw Error('invalid_connection');
   const products=(Array.isArray(input.products)?input.products:[]).map(item=>{const url=text(item.checkoutUrl,1000);if(url&&!httpsUrl(url))throw Error('invalid_url');return {key:text(item.key,60),enabled:item.enabled!==false,url};});
   db.exec('BEGIN IMMEDIATE');
   try{
    saveSetting('recovery',JSON.stringify({mode,startHour,endHour,connectionKey,steps}));
    for(const item of products)db.prepare('INSERT INTO recovery_products VALUES(?,?,?) ON CONFLICT(product_key) DO UPDATE SET enabled=excluded.enabled,checkout_url=excluded.checkout_url').run(item.key,item.enabled?1:0,item.url);
    // Trocar de modo encerra o que estava andando: quem só foi simulado não recebe mensagem atrasada.
    if(mode!==current.mode)for(const row of db.prepare("SELECT * FROM recoveries WHERE state='active'").all())close(row,'stopped','mode_changed',now);
    db.exec('COMMIT');
   }catch(error){db.exec('ROLLBACK');throw error;}
   return settings();
  },

  // Pix gerado ou checkout abandonado.
  receive(integrationKey,event,now=Date.now()){
   const config=settings();if(config.mode==='off')return 'off';
   const product=resolveProduct(integrationKey,event);if(!product)return 'unknown_product';
   if(!product.active||!options(product.key).enabled)return 'product_disabled';
   let number='';try{number=phone(event.customer.phone);}catch{}
   // DDD 55 com celular sem o 9 é número cortado no checkout: pode ser de outra pessoa.
   if(/^5555[^9]\d{8}$/.test(number))number='';
   const key=phoneKey(number),email=event.customer.email;
   if(alreadyBought(event,key,product.key))return 'already_bought';
   if(key&&db.prepare('SELECT 1 FROM recovery_optouts WHERE phone_key=?').get(key))return 'opted_out';
   if(!key&&!email)return 'no_contact';
   const person=samePerson(key,email),recent=db.prepare(`SELECT * FROM recoveries WHERE ${person.where} AND created>? AND (state IN ('active','sending') OR (sent>0 AND simulated=?)) ORDER BY created DESC LIMIT 1`).get(...person.args,now-PERSON_INTERVAL,config.mode==='simulation'?1:0);
   const due=schedule(config,now,0);
   if(recent){
    // Mesma pessoa gerou outro Pix: continua a mesma sequência, com o link mais novo.
    if(recent.state!=='active')return 'recently_contacted';
    db.prepare('UPDATE recoveries SET kind=?,order_id=?,product_key=?,link=?,pix_url=?,pix_code=?,due=CASE WHEN sent=0 THEN ? ELSE due END,updated=? WHERE id=?').run(event.kind,event.orderId||recent.order_id,product.key,event.link||recent.link,event.pixUrl,event.pixCode,due,now,recent.id);
    log(recent.id,'updated',event.kind,null,now);return 'merged';
   }
   const {lastInsertRowid}=db.prepare("INSERT INTO recoveries(integration_key,kind,order_id,product_key,name,email,phone,phone_key,link,pix_url,pix_code,state,simulated,due,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,'active',?,?,?,?)").run(integrationKey,event.kind,event.orderId,product.key,event.customer.name,email,number||event.customer.phone,key,event.link,event.pixUrl,event.pixCode,config.mode==='simulation'?1:0,due,now,now);
   log(lastInsertRowid,'received',event.kind,null,now);
   if(!number){close(get(lastInsertRowid),'failed','invalid_phone',now);return 'invalid_phone';}
   return 'scheduled';
  },

  // Qualquer compra aprovada da pessoa encerra a recuperação, mesmo que tenha pago outro Pix.
  paid(integrationKey,event,now=Date.now()){
   const checkoutId=text(event.raw?.checkout?.id,160);if(checkoutId)resolveProduct(integrationKey,{productIds:event.productIds,checkoutId,checkoutTitle:''});
   const person=samePerson(phoneKey(event.customer.phone),text(event.customer.email,254).toLowerCase());
   const rows=db.prepare(`SELECT * FROM recoveries WHERE (order_id=? AND order_id<>'' OR ${person.where}) AND paid_at IS NULL AND created>?`).all(event.paymentId,...person.args,now-30*DAY);
   for(const row of rows){
    const after=row.sent>0&&!row.simulated&&row.last_sent&&now-row.last_sent<=ATTRIBUTION;
    if(row.state!=='active'&&row.state!=='sending'&&!after)continue;
    db.prepare("UPDATE recoveries SET state=?,reason='',due=NULL,paid_at=?,updated=? WHERE id=?").run(after?'recovered':'paid',now,now,row.id);log(row.id,after?'recovered':'paid','',null,now);
   }
   return rows.length;
  },

  reply(message,now=Date.now()){
   if(message.optOut&&message.phoneKey)db.prepare('INSERT OR IGNORE INTO recovery_optouts VALUES(?,?)').run(message.phoneKey,now);
   const jids=message.jids.length?message.jids:[''];
   for(const row of db.prepare(`SELECT * FROM recoveries WHERE sent>0 AND state IN ('active','finished') AND ((?<>'' AND phone_key=?) OR (jid<>'' AND jid IN (${jids.map(()=>'?').join(',')})))`).all(message.phoneKey,message.phoneKey,...jids)){
    if(message.optOut&&row.phone_key)db.prepare('INSERT OR IGNORE INTO recovery_optouts VALUES(?,?)').run(row.phone_key,now);
    close(row,message.optOut?'opted_out':'replied','',now);
   }
  },

  stop(id,optOut,now=Date.now()){
   const row=get(id);if(!row)throw Error('not_found');
   if(optOut&&row.phone_key)db.prepare('INSERT OR IGNORE INTO recovery_optouts VALUES(?,?)').run(row.phone_key,now);
   if(optOut)close(row,'opted_out','manual',now);else if(row.state==='active')close(row,'stopped','manual',now);else throw Error('state_changed');
   return get(id);
  },

  // Reserva o próximo envio. Devolve null quando não há nada para mandar agora.
  next(now=Date.now()){
   const config=settings();if(config.mode==='off')return null;
   const row=db.prepare("SELECT * FROM recoveries WHERE state='active' AND due<=? ORDER BY due LIMIT 1").get(now);if(!row)return null;
   const allowed=withinHours(now,config,random);
   if(allowed!==now){db.prepare('UPDATE recoveries SET due=? WHERE id=?').run(allowed,row.id);return null;}
   const index=nextStep(config,row.step),product=st.products(false).find(item=>item.key===row.product_key),choice=options(row.product_key);
   if(index<0){close(row,'finished','',now);return null;}
   if(!product||!choice.enabled){close(row,'stopped','product_disabled',now);return null;}
   if(now-row.due>STALE){close(row,'stopped','stale',now);return null;}
   if(db.prepare('SELECT 1 FROM recovery_optouts WHERE phone_key=?').get(row.phone_key)){close(row,'opted_out','',now);return null;}
   const today=db.prepare("SELECT COUNT(*) AS n FROM recovery_log WHERE event='sent' AND created>?").get(now-DAY).n;
   if(today>=DAILY_LIMIT){db.prepare('UPDATE recoveries SET due=? WHERE id=?').run(now+HOUR,row.id);return null;}
   const step=config.steps[index],template=index===0&&row.kind==='cart'?step.textCart:step.text;
   // O link do Pix vence: só serve na primeira mensagem. Depois, sempre o link do checkout.
   const checkout=tracked(choice.checkoutUrl||row.link),link=checkout||(index===0?row.pix_url:'');
   if(/{{\s*link\s*}}/.test(template)&&!link||/{{\s*codigo_pix\s*}}/.test(template)&&(index>0||!row.pix_code)){close(row,'failed','missing_link',now);return null;}
   const message=renderRecovery(template,{primeiro_nome:firstName(row.name),nome_cliente:row.name,nome_produto:product.name,link,codigo_pix:row.pix_code}).replace(/^(Oi|Olá), !/,'$1!');
   const connection=config.connectionKey||st.effectiveConnectionKey(product);
   if(row.simulated){this.complete(row,index,{state:'accepted'},now);return null;}
   db.prepare("UPDATE recoveries SET state='sending',updated=? WHERE id=?").run(now,row.id);
   return {row,index,id:'recovery:'+row.id,phone:row.phone,message_text:message,connection_key:connection};
  },

  complete(row,index,result,now=Date.now()){
   const current=get(row.id);if(!current||!['active','sending'].includes(current.state))return;
   if(result.state==='retry'){db.prepare("UPDATE recoveries SET state='active',due=?,updated=? WHERE id=?").run(now+5*MINUTE,now,row.id);return;}
   if(result.state==='failed'){close(current,'failed',result.error||'',now);return;}
   const config=settings(),next=nextStep(config,index+1);
   log(row.id,row.simulated?'simulated':'sent',String(index+1)+(result.state==='uncertain'?' uncertain':''),result.mid||null,now);
   db.prepare('UPDATE recoveries SET state=?,step=?,sent=sent+1,last_sent=?,due=?,jid=?,updated=? WHERE id=?').run(next<0?'finished':'active',index+1,now,next<0?null:schedule(config,now,next),result.jid||current.jid,now,row.id);
  },

  list({state='',page=1,from=Date.now()-30*DAY}={}){
   const groups={waiting:"state IN ('active','sending')",replied:"state='replied'",recovered:"state='recovered'",closed:"state NOT IN ('active','sending','replied','recovered')"};
   // Quem pagou sozinho em seguida não interessa aqui: é a maioria dos Pix gerados.
   const where="WHERE created>? AND state<>'paid'"+(groups[state]?' AND '+groups[state]:'');
   const total=db.prepare('SELECT COUNT(*) AS n FROM recoveries '+where).get(from).n,offset=(Math.max(1,Number(page)||1)-1)*50;
   const names=new Map(st.products(true).map(product=>[product.key,product.name])),origins=new Map(st.integrations(true).map(item=>[item.key,item.name]));
   const rows=db.prepare('SELECT * FROM recoveries '+where+' ORDER BY created DESC,id DESC LIMIT 50 OFFSET ?').all(from,offset).map(({pix_code,pix_url,jid,phone_key,...row})=>({...row,product_name:names.get(row.product_key)||row.product_key,integration_name:origins.get(row.integration_key)||'',log:db.prepare('SELECT event,detail,created FROM recovery_log WHERE recovery_id=? ORDER BY id').all(row.id)}));
   const count=extra=>db.prepare('SELECT COUNT(*) AS n FROM recoveries WHERE created>? AND simulated=0 AND '+extra).get(from).n;
   return {rows,total,indicators:{received:db.prepare("SELECT COUNT(*) AS n FROM recoveries WHERE created>? AND state<>'paid' AND NOT (state='active' AND sent=0)").get(from).n,contacted:count('sent>0'),replied:count("(state='replied' OR id IN (SELECT recovery_id FROM recovery_log WHERE event='replied'))"),recovered:count("state='recovered'")}};
  },
  prune(now=Date.now()){
   db.prepare("DELETE FROM recovery_log WHERE recovery_id IN (SELECT id FROM recoveries WHERE updated<? AND state NOT IN ('active','sending'))").run(now-RETENTION);
   return db.prepare("DELETE FROM recoveries WHERE updated<? AND state NOT IN ('active','sending')").run(now-RETENTION).changes;
  }
 };
}
const firstName=name=>{const first=text(name).split(/\s+/)[0]||'';return first.length>1?first[0].toUpperCase()+first.slice(1).toLowerCase():'';};
// Marca a origem para a venda recuperada aparecer separada na Utmify.
function tracked(link){if(!link)return '';const url=new URL(link);url.searchParams.set('src','entregazap_recuperacao');return url.href;}
