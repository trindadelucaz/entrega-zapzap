import {createHash} from 'node:crypto';
import {phone} from './core.js';

// Recuperação de vendas: poucas mensagens, em horário comercial, e parada imediata
// quando a pessoa paga, responde ou pede para não receber mais.

const MINUTE=60000,HOUR=60*MINUTE,DAY=24*HOUR,TIMEZONE=-3*HOUR;
export const PERSON_INTERVAL=7*DAY;
export const LIMITS={maxSteps:5,firstWait:5,nextWait:240,maxWait:43200,caption:1000,text:2000,imageBytes:1500000};
const RETENTION=90*DAY,ATTRIBUTION=7*DAY,WARMUP_START=10,WARMUP_STEP=5;
const VARIABLES=new Set(['primeiro_nome','nome_cliente','nome_produto','link','codigo_pix']);
const text=(value,max=200)=>String(value??'').trim().slice(0,max);
const httpsUrl=value=>{try{const url=new URL(text(value,2000));return url.protocol==='https:'?url.href:'';}catch{return '';}};
const parse=(value,fallback)=>{try{return JSON.parse(value)??fallback;}catch{return fallback;}};

const STOP_LINE='Se mudou de ideia, tudo bem. É só responder PARAR que eu não mando mais mensagem.';
const followUp=`Oi, {{primeiro_nome}}! Ficou alguma dúvida sobre *{{nome_produto}}*?\n\nPode me perguntar por aqui.\n\nSe ainda quiser, o link é este:\n{{link}}\n\n${STOP_LINE}`;
export const DEFAULT_SETTINGS={mode:'simulation',startHour:8,endHour:20,sunday:false,dailyMax:30,minGap:4,maxGap:12};
export const DEFAULT_FLOW={enabled:false,checkoutUrl:'',number:'auto',
 pix:{enabled:true,steps:[
  {waitMinutes:10,image:'',text:`Oi, {{primeiro_nome}}! Aqui é do suporte. 😊\n\nVi que você gerou o Pix de *{{nome_produto}}*, mas o pagamento ainda não caiu. Deu algum problema ou ficou alguma dúvida? Me responde por aqui que eu te ajudo.\n\nSe quiser concluir, é por este link:\n{{link}}\n\n${STOP_LINE}`},
  {waitMinutes:480,image:'',text:followUp}]},
 cart:{enabled:true,steps:[
  {waitMinutes:20,image:'',text:`Oi, {{primeiro_nome}}! Aqui é do suporte. 😊\n\nVi que você começou a compra de *{{nome_produto}}* e não terminou. Deu algum problema ou ficou alguma dúvida? Me responde por aqui que eu te ajudo.\n\nSe quiser concluir, é por este link:\n{{link}}\n\n${STOP_LINE}`}]}
};

// O WhatsApp de muitos DDDs não usa o nono dígito: compara DDD + 8 últimos números.
export function phoneKey(value){const digits=String(value||'').split('@')[0].split(':')[0].replace(/\D/g,'');const local=digits.length>=12&&digits.startsWith('55')?digits.slice(2):digits;return local.length>=10?local.slice(0,2)+local.slice(-8):'';}

export function withinHours(time,{startHour,endHour,sunday=true},random=Math.random){
 let local=new Date(time+TIMEZONE);
 const open=date=>sunday||date.getUTCDay()!==0;
 if(open(local)&&local.getUTCHours()>=startHour&&local.getUTCHours()<endHour)return time;
 let day=local.getUTCDate()+(local.getUTCHours()>=endHour?1:0),opening;
 do{opening=new Date(Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),day++,startHour));}while(!open(opening));
 // Espalha a abertura do dia para não sair tudo no mesmo minuto.
 return opening.getTime()-TIMEZONE+Math.floor(random()*45*MINUTE);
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

const imageType=data=>data.length>12&&data[0]===0xff&&data[1]===0xd8&&data[2]===0xff?'image/jpeg':data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WEBP'?'image/webp':'';

export function createRecovery(st,{random=Math.random}={}){
 const db=st.db;
 db.exec(`CREATE TABLE IF NOT EXISTS recoveries(id INTEGER PRIMARY KEY,integration_key TEXT NOT NULL,kind TEXT NOT NULL,order_id TEXT NOT NULL DEFAULT '',product_key TEXT NOT NULL,connection_key TEXT NOT NULL DEFAULT '',name TEXT,email TEXT,phone TEXT,phone_key TEXT,jid TEXT NOT NULL DEFAULT '',link TEXT NOT NULL DEFAULT '',pix_url TEXT NOT NULL DEFAULT '',pix_code TEXT NOT NULL DEFAULT '',state TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',simulated INTEGER NOT NULL DEFAULT 0,step INTEGER NOT NULL DEFAULT 0,sent INTEGER NOT NULL DEFAULT 0,due INTEGER,last_sent INTEGER,paid_at INTEGER,created INTEGER NOT NULL,updated INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS recovery_log(id INTEGER PRIMARY KEY,recovery_id INTEGER NOT NULL,event TEXT NOT NULL,detail TEXT NOT NULL DEFAULT '',mid TEXT,status TEXT NOT NULL DEFAULT '',connection_key TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS recovery_optouts(phone_key TEXT PRIMARY KEY,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS recovery_flows(product_key TEXT PRIMARY KEY,config TEXT NOT NULL,updated INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS recovery_images(id TEXT PRIMARY KEY,mime TEXT NOT NULL,data BLOB NOT NULL,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS recovery_checkouts(integration_key TEXT NOT NULL,checkout_id TEXT NOT NULL,product_key TEXT NOT NULL,PRIMARY KEY(integration_key,checkout_id));
 CREATE INDEX IF NOT EXISTS recoveries_person ON recoveries(phone_key,created); CREATE INDEX IF NOT EXISTS recoveries_due ON recoveries(state,due); CREATE INDEX IF NOT EXISTS recovery_log_parent ON recovery_log(recovery_id); CREATE INDEX IF NOT EXISTS recovery_log_mid ON recovery_log(mid); CREATE INDEX IF NOT EXISTS recovery_log_number ON recovery_log(connection_key,created);`);
 const get=id=>db.prepare('SELECT * FROM recoveries WHERE id=?').get(id);
 const log=(row,event,detail='',{mid=null,status='',connection=row.connection_key||''}={},now=Date.now())=>db.prepare('INSERT INTO recovery_log(recovery_id,event,detail,mid,status,connection_key,created) VALUES(?,?,?,?,?,?,?)').run(row.id,event,detail,mid,status,connection,now);
 const close=(row,state,reason='',now=Date.now())=>{db.prepare('UPDATE recoveries SET state=?,reason=?,due=NULL,updated=? WHERE id=?').run(state,reason,now,row.id);log(row,state,reason,{},now);};
 const setting=key=>db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value;
 const saveSetting=(key,value)=>db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,String(value));
 const clearSetting=key=>db.prepare('DELETE FROM settings WHERE key=?').run(key);
 const optedOut=key=>!!key&&!!db.prepare('SELECT 1 FROM recovery_optouts WHERE phone_key=?').get(key);
 const optOut=(key,now)=>{if(key)db.prepare('INSERT OR IGNORE INTO recovery_optouts VALUES(?,?)').run(key,now);};
 // Se o serviço caiu no meio de um envio, não dá para saber se a mensagem saiu: não repete.
 for(const row of db.prepare("SELECT * FROM recoveries WHERE state='sending'").all())close(row,'stopped','restart_during_send');

 const settings=()=>({...DEFAULT_SETTINGS,...parse(setting('recovery'),{})});
 const flow=key=>parse(db.prepare('SELECT config FROM recovery_flows WHERE product_key=?').get(key)?.config,null);
 const stepsOf=(config,kind)=>config?.enabled&&config[kind]?.enabled?config[kind].steps:[];
 // Cada pessoa recebe em um minuto diferente, mesmo com a mesma regra.
 const schedule=(step,base,index)=>withinHours(base+step.waitMinutes*MINUTE+Math.floor(random()*(index?45:4)*MINUTE),settings(),random);

 // ---------- Números ----------
 const recoveryNumbers=()=>st.connections(false).filter(item=>item.purpose==='recovery');
 const paused=key=>setting('recovery_paused:'+key)||'';
 function usage(key,now=Date.now()){
  const first=db.prepare("SELECT MIN(created) AS at FROM recovery_log WHERE event='sent' AND connection_key=?").get(key).at;
  const today=db.prepare("SELECT COUNT(*) AS n FROM recovery_log WHERE event='sent' AND connection_key=? AND created>?").get(key,now-DAY).n;
  // Aquecimento: começa com poucas pessoas por dia e sobe aos poucos até o teto escolhido.
  const limit=Math.min(settings().dailyMax,WARMUP_START+WARMUP_STEP*(first?Math.floor((now-first)/DAY):0));
  return {today,limit,paused:paused(key),nextAt:Number(setting('recovery_next:'+key))||0};
 }
 function checkHealth(key,now=Date.now()){
  if(paused(key))return;
  const since=Number(setting('recovery_since:'+key))||0;
  const recent=db.prepare("SELECT status,created FROM recovery_log WHERE event='sent' AND connection_key=? AND created>? ORDER BY id DESC LIMIT 20").all(key,since);
  const from=recent.at(-1)?.created??now;
  const optouts=db.prepare("SELECT COUNT(*) AS n FROM recovery_log WHERE event='opted_out' AND detail='' AND connection_key=? AND created>=?").get(key,from).n;
  const settled=recent.filter(item=>item.created<now-3*HOUR).slice(0,5);
  let reason='';
  if(optouts>=3)reason='optouts';
  else if(recent.slice(0,10).filter(item=>item.status==='failed').length>=3)reason='failures';
  else if(settled.length===5&&settled.every(item=>!['delivered','read'].includes(item.status)))reason='undelivered';
  if(reason)saveSetting('recovery_paused:'+key,reason);
 }
 // Quem já recebeu de um número continua nele: trocar no meio da conversa parece golpe.
 function numberFor(product,config,row,now){
  const sticky=row?.sent&&st.connection(row.connection_key);if(sticky?.active)return sticky.key;
  if(config.number==='delivery')return st.effectiveConnectionKey(product);
  if(config.number!=='auto')return st.connection(config.number)?.active?config.number:'';
  return recoveryNumbers().map(item=>({key:item.key,off:item.state!=='connected'&&item.state!=='not_checked'?1:0,...usage(item.key,now)})).sort((a,b)=>(a.paused?1:0)-(b.paused?1:0)||a.off-b.off||a.today/a.limit-b.today/b.limit)[0]?.key||'';
 }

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
 function cleanSteps(input,name){
  const list=Array.isArray(input?.steps)?input.steps:[];
  if(list.length>LIMITS.maxSteps||input?.enabled===true&&!list.length)throw Error('invalid_steps');
  return {enabled:input?.enabled===true,steps:list.map((step,index)=>{
   const waitMinutes=Number(step.waitMinutes),body=text(step.text,LIMITS.text+1),image=text(step.image,64);
   if(!Number.isInteger(waitMinutes)||waitMinutes<(index?LIMITS.nextWait:LIMITS.firstWait)||waitMinutes>LIMITS.maxWait)throw Error('invalid_wait');
   if(body.length<10||body.length>LIMITS.text)throw Error('invalid_steps');
   if(image&&body.length>LIMITS.caption)throw Error('caption_too_long');
   if(image&&!db.prepare('SELECT 1 FROM recovery_images WHERE id=?').get(image))throw Error('image_not_found');
   for(const match of body.matchAll(/{{\s*([^}]*?)\s*}}/g))if(!VARIABLES.has(match[1]))throw Error('invalid_variable');
   if(/{{\s*codigo_pix\s*}}/.test(body)&&(name!=='pix'||index))throw Error('invalid_pix_code');
   return {waitMinutes,text:body,image};
  })};
 }
 function compose(product,config,kind,index,contact){
  const step=stepsOf(config,kind)[index],checkout=tracked(config.checkoutUrl||contact.link);
  // O link do Pix vence: só serve na primeira mensagem. Depois, sempre o link do checkout.
  const link=checkout||(index===0?contact.pix_url:'')||'';
  if(/{{\s*link\s*}}/.test(step.text)&&!link||/{{\s*codigo_pix\s*}}/.test(step.text)&&!contact.pix_code)return null;
  const message=renderRecovery(step.text,{primeiro_nome:firstName(contact.name),nome_cliente:contact.name,nome_produto:product.name,link,codigo_pix:contact.pix_code||''}).replace(/^(Oi|Olá|Opa),? ?!/,'$1!');
  const picture=step.image&&db.prepare('SELECT mime,data FROM recovery_images WHERE id=?').get(step.image);
  return {message_text:message,...(picture?{image:{mime:picture.mime,base64:Buffer.from(picture.data).toString('base64')}}:{})};
 }

 return {
  settings,flow,
  products(){return st.products(true).filter(product=>product.productType==='primary'&&!product.hidden).map(product=>({key:product.key,name:product.name,active:product.active,flow:flow(product.key)}));},
  numbers(){return st.connections(false).map(({key,name,phone,state,purpose,isDefault})=>({key,name,phone,state,purpose,isDefault,...usage(key)}));},
  // Números que os produtos ligados vão usar. Devolve null se algum não tem número.
  numbersInUse(extra){
   const keys=new Set();
   for(const product of st.products(false).filter(item=>item.productType==='primary')){
    const config=extra?.key===product.key?extra.flow:flow(product.key);if(!config?.enabled)continue;
    if(config.number==='auto'){const list=recoveryNumbers();if(!list.length)return null;for(const item of list)keys.add(item.key);}
    else{const key=numberFor(product,config);if(!key)return null;keys.add(key);}
   }
   return [...keys];
  },
  observeShape(integrationKey,payload){saveSetting('shape:'+integrationKey,JSON.stringify({at:Date.now(),event:text(payload?.event||payload?.payment?.status,60),fields:payloadShape(payload)}));},
  shapes(){return db.prepare("SELECT key,value FROM settings WHERE key LIKE 'shape:%'").all().map(row=>({integrationKey:row.key.slice(6),...parse(row.value,{})}));},

  addImage(data,now=Date.now()){
   if(!data.length||data.length>LIMITS.imageBytes)throw Error('image_too_large');
   const mime=imageType(data);if(!mime)throw Error('invalid_image');
   const id=createHash('sha256').update(data).digest('hex').slice(0,40);
   db.prepare('INSERT INTO recovery_images VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET created=excluded.created').run(id,mime,data,now);return {id};
  },
  image(id){return db.prepare('SELECT mime,data FROM recovery_images WHERE id=?').get(text(id,64));},

  checkFlow(input){
   const url=text(input.checkoutUrl,1000);if(url&&!httpsUrl(url))throw Error('invalid_url');
   const number=text(input.number,60)||'auto';if(!['auto','delivery'].includes(number)&&!st.connection(number)?.active)throw Error('invalid_connection');
   const config={enabled:input.enabled===true,checkoutUrl:url,number,pix:cleanSteps(input.pix,'pix'),cart:cleanSteps(input.cart,'cart')};
   if(config.enabled&&!config.pix.enabled&&!config.cart.enabled)throw Error('nothing_enabled');
   return config;
  },
  saveFlow(key,config,now=Date.now()){
   const product=st.products(true).find(item=>item.key===key&&item.productType==='primary');if(!product)throw Error('not_found');
   db.prepare('INSERT INTO recovery_flows VALUES(?,?,?) ON CONFLICT(product_key) DO UPDATE SET config=excluded.config,updated=excluded.updated').run(key,JSON.stringify(config),now);
   return config;
  },
  saveSettings(input,now=Date.now()){
   const current=settings(),mode=['off','simulation','live'].includes(input.mode)?input.mode:current.mode,number=(key,min,max,error)=>{const value=Number(input[key]??current[key]);if(!Number.isInteger(value)||value<min||value>max)throw Error(error);return value;};
   const startHour=number('startHour',7,17,'invalid_hours'),endHour=number('endHour',11,21,'invalid_hours');if(endHour-startHour<4)throw Error('invalid_hours');
   const minGap=number('minGap',3,60,'invalid_gap'),maxGap=number('maxGap',5,120,'invalid_gap');if(maxGap<minGap+2)throw Error('invalid_gap');
   const next={mode,startHour,endHour,sunday:(input.sunday??current.sunday)===true,dailyMax:number('dailyMax',5,80,'invalid_daily'),minGap,maxGap};
   db.exec('BEGIN IMMEDIATE');
   try{
    saveSetting('recovery',JSON.stringify(next));
    // Trocar de modo encerra o que estava andando: quem só foi simulado não recebe mensagem atrasada.
    if(mode!==current.mode)for(const row of db.prepare("SELECT * FROM recoveries WHERE state='active'").all())close(row,'stopped','mode_changed',now);
    db.exec('COMMIT');
   }catch(error){db.exec('ROLLBACK');throw error;}
   return settings();
  },
  resumeNumber(key,now=Date.now()){if(!paused(key))throw Error('state_changed');clearSetting('recovery_paused:'+key);saveSetting('recovery_since:'+key,now);},

  // Pix gerado ou checkout abandonado.
  receive(integrationKey,event,now=Date.now()){
   const config=settings();if(config.mode==='off')return 'off';
   const product=resolveProduct(integrationKey,event);if(!product)return 'unknown_product';
   const choice=flow(product.key),first=stepsOf(choice,event.kind)[0];
   if(!product.active||!choice?.enabled)return 'product_disabled';if(!first)return 'kind_disabled';
   let number='';try{number=phone(event.customer.phone);}catch{}
   // DDD 55 com celular sem o 9 é número cortado no checkout: pode ser de outra pessoa.
   if(/^5555[^9]\d{8}$/.test(number))number='';
   const key=phoneKey(number),email=event.customer.email;
   if(alreadyBought(event,key,product.key))return 'already_bought';
   if(optedOut(key))return 'opted_out';
   if(!key&&!email)return 'no_contact';
   const person=samePerson(key,email),recent=db.prepare(`SELECT * FROM recoveries WHERE ${person.where} AND (state IN ('active','sending') OR (created>? AND sent>0 AND simulated=?)) ORDER BY created DESC LIMIT 1`).get(...person.args,now-PERSON_INTERVAL,config.mode==='simulation'?1:0);
   const due=schedule(first,now,0);
   if(recent){
    // Mesma pessoa gerou outro Pix: continua a mesma sequência, com o link mais novo.
    if(recent.state!=='active')return 'recently_contacted';
    if(recent.sent&&(recent.product_key!==product.key||recent.kind!==event.kind))return 'recently_contacted';
    db.prepare('UPDATE recoveries SET kind=?,order_id=?,product_key=?,link=?,pix_url=?,pix_code=?,due=CASE WHEN sent=0 THEN ? ELSE due END,updated=? WHERE id=?').run(event.kind,event.orderId||recent.order_id,product.key,event.link||(recent.product_key===product.key?recent.link:''),event.pixUrl,event.pixCode,due,now,recent.id);
    log(recent,'updated',event.kind,{},now);return 'merged';
   }
   const {lastInsertRowid}=db.prepare("INSERT INTO recoveries(integration_key,kind,order_id,product_key,name,email,phone,phone_key,link,pix_url,pix_code,state,simulated,due,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,'active',?,?,?,?)").run(integrationKey,event.kind,event.orderId,product.key,event.customer.name,email,number||event.customer.phone,key,event.link,event.pixUrl,event.pixCode,config.mode==='simulation'?1:0,due,now,now);
   const row=get(lastInsertRowid);log(row,'received',event.kind,{},now);
   if(!number){close(row,'failed','invalid_phone',now);return 'invalid_phone';}
   return 'scheduled';
  },

  // Qualquer compra aprovada da pessoa encerra a recuperação, mesmo que tenha pago outro Pix.
  paid(integrationKey,event,now=Date.now()){
   const checkoutId=text(event.raw?.checkout?.id,160);if(checkoutId)resolveProduct(integrationKey,{productIds:event.productIds,checkoutId,checkoutTitle:''});
   const person=samePerson(phoneKey(event.customer.phone),text(event.customer.email,254).toLowerCase());
   const rows=db.prepare(`SELECT * FROM recoveries WHERE (order_id=? AND order_id<>'' OR ${person.where}) AND paid_at IS NULL AND created>?`).all(event.paymentId,...person.args,now-60*DAY);
   for(const row of rows){
    const after=row.sent>0&&!row.simulated&&row.last_sent&&now-row.last_sent<=ATTRIBUTION;
    if(row.state!=='active'&&row.state!=='sending'&&!after)continue;
    db.prepare("UPDATE recoveries SET state=?,reason='',due=NULL,paid_at=?,updated=? WHERE id=?").run(after?'recovered':'paid',now,now,row.id);log(row,after?'recovered':'paid','',{},now);
   }
   return rows.length;
  },

  reply(message,now=Date.now()){
   if(message.optOut)optOut(message.phoneKey,now);
   const jids=message.jids.length?message.jids:[''];
   for(const row of db.prepare(`SELECT * FROM recoveries WHERE sent>0 AND state IN ('active','finished') AND ((?<>'' AND phone_key=?) OR (jid<>'' AND jid IN (${jids.map(()=>'?').join(',')})))`).all(message.phoneKey,message.phoneKey,...jids)){
    if(message.optOut)optOut(row.phone_key,now);
    close(row,message.optOut?'opted_out':'replied','',now);
    if(message.optOut)checkHealth(row.connection_key,now);
   }
  },
  // Entregue, lida ou recusada pelo WhatsApp: alimenta a proteção do número.
  status({id,status},now=Date.now()){
   const rank={sent:1,delivered:2,read:3,failed:4},row=db.prepare('SELECT * FROM recovery_log WHERE mid=?').get(id);
   if(!row||!rank[status]||(rank[status]<=(rank[row.status]||0)))return false;
   if(status==='failed'&&['delivered','read'].includes(row.status))return false;
   db.prepare('UPDATE recovery_log SET status=? WHERE id=?').run(status,row.id);if(status==='failed')checkHealth(row.connection_key,now);return true;
  },

  stop(id,permanent,now=Date.now()){
   const row=get(id);if(!row)throw Error('not_found');
   if(permanent){optOut(row.phone_key,now);close(row,'opted_out','manual',now);}else if(row.state==='active')close(row,'stopped','manual',now);else throw Error('state_changed');
   return get(id);
  },

  // Reserva o próximo envio. Devolve null quando não há nada para mandar agora.
  next(now=Date.now()){
   const config=settings();if(config.mode==='off')return null;
   const checked=new Set();
   for(const row of db.prepare("SELECT * FROM recoveries WHERE state='active' AND due<=? ORDER BY due LIMIT 200").all(now)){
    const allowed=withinHours(now,config,random);
    if(allowed!==now){db.prepare('UPDATE recoveries SET due=? WHERE id=?').run(allowed,row.id);continue;}
    const choice=flow(row.product_key),product=st.products(false).find(item=>item.key===row.product_key),steps=stepsOf(choice,row.kind);
    if(!product||!choice?.enabled){close(row,'stopped','product_disabled',now);continue;}
    if(row.step>=steps.length){close(row,'finished','',now);continue;}
    if(optedOut(row.phone_key)){close(row,'opted_out','manual',now);continue;}
    if(now-row.due>(row.step?3:1)*DAY){close(row,'stopped','stale',now);continue;}
    const content=compose(product,choice,row.kind,row.step,row);
    if(!content){close(row,'failed','missing_link',now);continue;}
    if(row.simulated){this.complete(row,row.step,{state:'accepted'},now);continue;}
    const number=numberFor(product,choice,row,now);if(!number)continue;
    if(!checked.has(number)){checkHealth(number,now);checked.add(number);}
    const state=usage(number,now);if(state.paused||state.nextAt>now||state.today>=state.limit)continue;
    db.prepare("UPDATE recoveries SET state='sending',connection_key=?,updated=? WHERE id=?").run(number,now,row.id);
    return {row:get(row.id),index:row.step,id:'recovery:'+row.id,phone:row.phone,connection_key:number,...content};
   }
   return null;
  },

  complete(row,index,result,now=Date.now()){
   const current=get(row.id);if(!current)return;
   const sent=['accepted','uncertain'].includes(result.state),number=current.connection_key,config=settings();
   if(!row.simulated&&number)saveSetting('recovery_next:'+number,now+(sent?Math.round((config.minGap+random()*(config.maxGap-config.minGap))*MINUTE):result.state==='retry'?5*MINUTE:MINUTE));
   if(result.state==='retry'){db.prepare("UPDATE recoveries SET state='active' WHERE id=? AND state='sending'").run(row.id);return;}
   if(result.state==='failed'){if(['active','sending'].includes(current.state))close(current,'failed',result.error||'',now);return;}
   log(current,row.simulated?'simulated':'sent',String(index+1)+(result.state==='uncertain'?' uncertain':''),{mid:result.mid||null},now);
   // A confirmação pode chegar antes desta gravação.
   if(result.mid)for(const event of db.prepare('SELECT status FROM events WHERE mid=?').all(result.mid))this.status({id:result.mid,status:event.status},now);
   const next=stepsOf(flow(row.product_key),row.kind)[index+1],open=['active','sending'].includes(current.state);
   // Se a pessoa pagou ou respondeu durante o envio, o estado final dela é mantido.
   db.prepare('UPDATE recoveries SET state=?,step=?,sent=sent+1,last_sent=?,due=?,jid=?,updated=? WHERE id=?').run(open?next?'active':'finished':current.state,index+1,now,open&&next?schedule(next,now,index+1):null,result.jid||current.jid,now,row.id);
  },

  // Mensagem de teste, com o rascunho que está na tela.
  testMessage(productKey,config,kind,index,number){
   const product=st.products(true).find(item=>item.key===productKey);if(!product)throw Error('not_found');
   const draft={...config,enabled:true,[kind]:{...config[kind],enabled:true}};if(!stepsOf(draft,kind)[index])throw Error('invalid_steps');
   const content=compose(product,draft,kind,index,{name:'Teste',link:'https://exemplo.com/link-do-checkout',pix_url:'',pix_code:'codigo-pix-de-exemplo'}),connection=numberFor(product,draft);
   if(!connection)throw Error('no_recovery_number');
   return {id:'recovery-test',phone:phone(number),connection_key:connection,...content};
  },

  list({state='',page=1,product='',from=Date.now()-30*DAY}={}){
   const groups={waiting:"state IN ('active','sending')",replied:"state='replied'",recovered:"state='recovered'",problem:"state='failed'",closed:"state IN ('finished','stopped','opted_out')"};
   // Quem pagou sozinho em seguida não interessa aqui: é a maioria dos Pix gerados.
   const base="WHERE created>? AND state<>'paid' AND (?='' OR product_key=?)",args=[from,product,product],where=base+(groups[state]?' AND '+groups[state]:'');
   const total=db.prepare('SELECT COUNT(*) AS n FROM recoveries '+where).get(...args).n,offset=(Math.max(1,Number(page)||1)-1)*50;
   const names=new Map(st.products(true).map(item=>[item.key,item.name])),origins=new Map(st.integrations(true).map(item=>[item.key,item.name])),numbers=new Map(st.connections(true).map(item=>[item.key,item.name]));
   const rows=db.prepare('SELECT * FROM recoveries '+where+' ORDER BY created DESC,id DESC LIMIT 50 OFFSET ?').all(...args,offset).map(({pix_code,pix_url,jid,phone_key,...row})=>({...row,queued:row.state==='active'&&row.due<=Date.now(),total_steps:stepsOf(flow(row.product_key),row.kind).length,product_name:names.get(row.product_key)||row.product_key,integration_name:origins.get(row.integration_key)||'',connection_name:numbers.get(row.connection_key)||'',log:db.prepare('SELECT event,detail,status,created FROM recovery_log WHERE recovery_id=? ORDER BY id').all(row.id)}));
   const count=extra=>db.prepare('SELECT COUNT(*) AS n FROM recoveries '+base+' AND '+extra).get(...args).n;
   return {rows,total,indicators:{received:count("NOT (state='active' AND sent=0)"),waiting:count(groups.waiting),contacted:count('simulated=0 AND sent>0'),replied:count("simulated=0 AND (state='replied' OR id IN (SELECT recovery_id FROM recovery_log WHERE event='replied'))"),recovered:count("simulated=0 AND state='recovered'")}};
  },
  prune(now=Date.now()){
   const used=new Set(db.prepare('SELECT config FROM recovery_flows').all().flatMap(row=>{const config=parse(row.config,{});return [...(config.pix?.steps||[]),...(config.cart?.steps||[])].map(step=>step.image);}));
   for(const {id} of db.prepare('SELECT id FROM recovery_images WHERE created<?').all(now-DAY))if(!used.has(id))db.prepare('DELETE FROM recovery_images WHERE id=?').run(id);
   db.prepare("DELETE FROM recovery_log WHERE recovery_id IN (SELECT id FROM recoveries WHERE updated<? AND state NOT IN ('active','sending'))").run(now-RETENTION);
   return db.prepare("DELETE FROM recoveries WHERE updated<? AND state NOT IN ('active','sending')").run(now-RETENTION).changes;
  }
 };
}
const firstName=name=>{const first=text(name).split(/\s+/)[0]||'';return first.length>1?first[0].toUpperCase()+first.slice(1).toLowerCase():'';};
// Marca a origem para a venda recuperada aparecer separada na Utmify.
function tracked(link){if(!link)return '';const url=new URL(link);url.searchParams.set('src','entregazap_recuperacao');return url.href;}
