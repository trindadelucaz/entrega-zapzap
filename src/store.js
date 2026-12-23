import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {DEFAULT_PRODUCTS} from './core.js';
const arrays=value=>{try{const parsed=JSON.parse(value||'[]');return Array.isArray(parsed)?parsed:[];}catch{return [];}};
const productRow=row=>row&&({...row,active:!!row.active,hidden:!!row.hidden,autoWrapper:!!row.auto_wrapper,productType:row.product_type==='addon'?'addon':'primary',deliveryMode:row.delivery_mode==='deferred'?'deferred':'immediate',requiresKey:row.requires_key||'',connectionKey:row.connection_key||'',externalIds:arrays(row.external_ids),plans:arrays(row.plans),accessUrl:row.access_url||'',tutorialUrl:row.tutorial_url||'',accessToken:row.access_token||'',template:row.template||''});
const connectionRow=row=>row&&({key:row.key,name:row.name,instanceName:row.instance_name,profileName:row.profile_name||'',active:!!row.active,isDefault:!!row.is_default,purpose:row.purpose||'delivery',webhookKeyHash:row.webhook_key_hash||'',phone:row.phone||'',state:row.state||'not_checked',checkedAt:row.checked_at||null,disconnectedSince:row.disconnected_since||null,lastConnectedAt:row.last_connected_at||null,created:row.created,updated:row.updated});
const integrationRow=row=>row&&({key:row.key,name:row.name,provider:row.provider||'custom',active:!!row.active,tokenOrigin:row.token_origin==='gateway'?'gateway':'entrega_zap',tokenHint:row.token_hint||'',payloadFormat:row.payload_format||'automatic',legacyPath:row.legacy_path||'',lastReceivedAt:row.last_received_at||null,lastResult:row.last_result||'waiting',lastError:row.last_error||'',receivedCount:Number(row.received_count)||0,created:row.created,updated:row.updated});
export function store(path,options={}){
 mkdirSync(dirname(path),{recursive:true});const db=new DatabaseSync(path);
 db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS deliveries(id TEXT PRIMARY KEY,phone TEXT,kind TEXT,state TEXT,mid TEXT,attempts INTEGER DEFAULT 0,due INTEGER DEFAULT 0,error TEXT,created INTEGER);
 CREATE TABLE IF NOT EXISTS events(mid TEXT,status TEXT,timestamp INTEGER,PRIMARY KEY(mid,status,timestamp));`);
 db.exec(`CREATE TABLE IF NOT EXISTS delivery_history(seq INTEGER PRIMARY KEY,id TEXT,phone TEXT,mid TEXT,state TEXT,error TEXT,attempts INTEGER,created INTEGER);
 CREATE TABLE IF NOT EXISTS admin_actions(request_id TEXT PRIMARY KEY,delivery_id TEXT);
 CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);
 CREATE TABLE IF NOT EXISTS products(key TEXT PRIMARY KEY,name TEXT NOT NULL,external_ids TEXT NOT NULL DEFAULT '[]',access_url TEXT NOT NULL DEFAULT '',tutorial_url TEXT NOT NULL DEFAULT '',access_token TEXT NOT NULL DEFAULT '',template TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,auto_wrapper INTEGER NOT NULL DEFAULT 0,product_type TEXT NOT NULL DEFAULT 'primary',requires_key TEXT NOT NULL DEFAULT '',connection_key TEXT NOT NULL DEFAULT '',position INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,updated INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS whatsapp_connections(key TEXT PRIMARY KEY,name TEXT NOT NULL,instance_name TEXT NOT NULL UNIQUE,phone TEXT NOT NULL DEFAULT '',profile_name TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 1,is_default INTEGER NOT NULL DEFAULT 0,webhook_key_hash TEXT NOT NULL DEFAULT '',state TEXT NOT NULL DEFAULT 'not_checked',checked_at INTEGER,disconnected_since INTEGER,last_connected_at INTEGER,created INTEGER NOT NULL,updated INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS orders(payment_id TEXT PRIMARY KEY,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS login_attempts(address TEXT PRIMARY KEY,started INTEGER NOT NULL,count INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS revoked_sessions(token_hash TEXT PRIMARY KEY,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS webhook_integrations(key TEXT PRIMARY KEY,name TEXT NOT NULL,token_hash TEXT NOT NULL,token_origin TEXT NOT NULL DEFAULT 'entrega_zap',token_hint TEXT NOT NULL DEFAULT '',payload_format TEXT NOT NULL DEFAULT 'automatic',legacy_path TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 1,last_received_at INTEGER,last_result TEXT NOT NULL DEFAULT 'waiting',last_error TEXT NOT NULL DEFAULT '',received_count INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,updated INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS integration_products(integration_key TEXT NOT NULL,product_key TEXT NOT NULL,external_id TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(integration_key,external_id),FOREIGN KEY(integration_key) REFERENCES webhook_integrations(key),FOREIGN KEY(product_key) REFERENCES products(key));`);
 const eventColumns=new Set(db.prepare('PRAGMA table_info(events)').all().map(c=>c.name));
 if(!eventColumns.has('error'))db.exec('ALTER TABLE events ADD COLUMN error TEXT');
 const columns=new Set(db.prepare('PRAGMA table_info(deliveries)').all().map(c=>c.name));
 for(const [name,type] of [['name','TEXT'],['email','TEXT'],['raw_phone','TEXT'],['updated','INTEGER'],['resolved','INTEGER DEFAULT 0'],['product_keys','TEXT'],['access_label','TEXT'],['message_text','TEXT'],['payment_id','TEXT'],['connection_key','TEXT'],['integration_key','TEXT'],['event_data','TEXT'],['pending_items','TEXT']])if(!columns.has(name))db.exec(`ALTER TABLE deliveries ADD COLUMN ${name} ${type}`);
 const productColumns=new Set(db.prepare('PRAGMA table_info(products)').all().map(c=>c.name));if(!productColumns.has('auto_wrapper')){db.exec('ALTER TABLE products ADD COLUMN auto_wrapper INTEGER NOT NULL DEFAULT 1');db.exec("UPDATE products SET auto_wrapper=0 WHERE key NOT IN ('carne','proprios')");}const needsProductType=!productColumns.has('product_type')||!productColumns.has('requires_key');if(!productColumns.has('product_type'))db.exec("ALTER TABLE products ADD COLUMN product_type TEXT NOT NULL DEFAULT 'primary'");if(!productColumns.has('requires_key'))db.exec("ALTER TABLE products ADD COLUMN requires_key TEXT NOT NULL DEFAULT ''");if(!productColumns.has('connection_key'))db.exec("ALTER TABLE products ADD COLUMN connection_key TEXT NOT NULL DEFAULT ''");if(needsProductType)db.exec("UPDATE products SET product_type='addon',requires_key='carne' WHERE key='proprios'");
 if(!productColumns.has('plans'))db.exec("ALTER TABLE products ADD COLUMN plans TEXT NOT NULL DEFAULT '[]'");
 if(!productColumns.has('hidden'))db.exec('ALTER TABLE products ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0');
 if(!productColumns.has('delivery_mode'))db.exec("ALTER TABLE products ADD COLUMN delivery_mode TEXT NOT NULL DEFAULT 'immediate'");
 const mappingColumns=new Set(db.prepare('PRAGMA table_info(integration_products)').all().map(c=>c.name));if(!mappingColumns.has('plan_key'))db.exec("ALTER TABLE integration_products ADD COLUMN plan_key TEXT NOT NULL DEFAULT ''");
 const integrationColumns=new Set(db.prepare('PRAGMA table_info(webhook_integrations)').all().map(c=>c.name));if(!integrationColumns.has('provider')){db.exec("ALTER TABLE webhook_integrations ADD COLUMN provider TEXT NOT NULL DEFAULT 'custom'");db.exec("UPDATE webhook_integrations SET provider='wiapy' WHERE legacy_path='/webhooks/wiapy'");db.exec("UPDATE webhook_integrations SET provider='wiven' WHERE legacy_path='' AND (lower(name) LIKE '%wiven%' OR key LIKE 'wiven_%')");}
 const now=Date.now();
 const legacyIntegration=options.legacyIntegration?.tokenHash?{key:options.legacyIntegration.key||'checkout_principal',name:options.legacyIntegration.name||'Checkout principal',tokenHash:options.legacyIntegration.tokenHash,tokenHint:options.legacyIntegration.tokenHint||'',legacyPath:options.legacyIntegration.legacyPath||'/webhooks/wiapy'}:null;
 let legacyCreated=false;if(legacyIntegration){legacyCreated=!!db.prepare("INSERT OR IGNORE INTO webhook_integrations(key,name,provider,token_hash,token_origin,token_hint,payload_format,legacy_path,active,created,updated) VALUES(?,?,'wiapy',?,'entrega_zap',?,'automatic',?,1,?,?)").run(legacyIntegration.key,legacyIntegration.name,legacyIntegration.tokenHash,legacyIntegration.tokenHint,legacyIntegration.legacyPath,now,now).changes;db.prepare("UPDATE webhook_integrations SET token_hash=?,token_hint=?,provider='wiapy' WHERE key=? AND legacy_path=?").run(legacyIntegration.tokenHash,legacyIntegration.tokenHint,legacyIntegration.key,legacyIntegration.legacyPath);}
 const defaultConnection=options.defaultConnection?.instanceName?{key:options.defaultConnection.key||'principal',name:options.defaultConnection.name||'Entregas principal',instanceName:options.defaultConnection.instanceName,webhookKeyHash:options.defaultConnection.webhookKeyHash||''}:null;
 if(!db.prepare('PRAGMA table_info(whatsapp_connections)').all().some(c=>c.name==='purpose'))db.exec("ALTER TABLE whatsapp_connections ADD COLUMN purpose TEXT NOT NULL DEFAULT 'delivery'");
 if(defaultConnection)db.prepare('INSERT OR IGNORE INTO whatsapp_connections(key,name,instance_name,active,is_default,webhook_key_hash,created,updated) VALUES(?,?,?,1,1,?,?,?)').run(defaultConnection.key,defaultConnection.name,defaultConnection.instanceName,defaultConnection.webhookKeyHash,now,now);
 const defaultKey=defaultConnection?.key||db.prepare('SELECT key FROM whatsapp_connections WHERE is_default=1 ORDER BY created LIMIT 1').get()?.key||'';
 for(const item of DEFAULT_PRODUCTS){const token=item.key==='proprios'?(options.productsAccessToken||item.accessToken):item.accessToken;const connectionKey=item.productType==='addon'?'':defaultKey;db.prepare('INSERT OR IGNORE INTO products(key,name,external_ids,access_url,tutorial_url,access_token,template,active,auto_wrapper,product_type,requires_key,connection_key,position,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(item.key,item.name,JSON.stringify(item.externalIds),item.accessUrl,item.tutorialUrl,token,item.template,item.active?1:0,item.autoWrapper?1:0,item.productType,item.requiresKey,connectionKey,item.position,now,now);}
 if(defaultKey){db.prepare("UPDATE products SET connection_key=? WHERE connection_key='' AND product_type='primary'").run(defaultKey);db.prepare("UPDATE deliveries SET connection_key=? WHERE connection_key IS NULL OR connection_key='' ").run(defaultKey);}
 if(options.productsAccessToken)db.prepare("UPDATE products SET access_token=? WHERE key='proprios' AND access_token='' ").run(options.productsAccessToken);
 if(legacyIntegration){if(legacyCreated){const insertMapping=db.prepare('INSERT OR IGNORE INTO integration_products(integration_key,product_key,external_id,created) VALUES(?,?,?,?)');for(const product of db.prepare('SELECT key,external_ids FROM products').all())for(const externalId of arrays(product.external_ids))insertMapping.run(legacyIntegration.key,product.key,externalId,now);}db.prepare("UPDATE deliveries SET integration_key=? WHERE (integration_key IS NULL OR integration_key='') AND id NOT LIKE 'test:%'").run(legacyIntegration.key);}
 db.exec("UPDATE deliveries SET product_keys=CASE WHEN kind='combo' THEN '[\"carne\",\"proprios\"]' ELSE '[\"carne\"]' END WHERE product_keys IS NULL; UPDATE deliveries SET access_label=CASE WHEN kind='combo' THEN 'Calculadora de Precificação de Carnes + Calculadora de Produtos Próprios' ELSE 'Calculadora de Precificação de Carnes' END WHERE access_label IS NULL; UPDATE deliveries SET payment_id=id WHERE payment_id IS NULL;");
 db.exec("INSERT OR IGNORE INTO orders(payment_id,created) SELECT payment_id,created FROM deliveries WHERE id NOT LIKE 'test:%' AND payment_id IS NOT NULL;");
 if(legacyIntegration)db.prepare("INSERT OR IGNORE INTO orders(payment_id,created) SELECT ? || ':' || payment_id,created FROM deliveries WHERE id NOT LIKE 'test:%' AND payment_id IS NOT NULL").run(legacyIntegration.key);
 db.exec(`CREATE INDEX IF NOT EXISTS deliveries_mid ON deliveries(mid); CREATE INDEX IF NOT EXISTS deliveries_created ON deliveries(created); CREATE INDEX IF NOT EXISTS deliveries_integration ON deliveries(integration_key); CREATE INDEX IF NOT EXISTS revoked_sessions_expires ON revoked_sessions(expires); CREATE INDEX IF NOT EXISTS integration_products_product ON integration_products(product_key);
 UPDATE deliveries SET state='uncertain',error='restart_during_send',updated=${Date.now()} WHERE state='sending';`);
 return {db,
 loginAttempt(address,success=false,now=Date.now()){
  db.prepare('DELETE FROM login_attempts WHERE started<=?').run(now-600000);
  if(success){db.prepare('DELETE FROM login_attempts WHERE address=?').run(address);return {allowed:true};}
  const current=db.prepare('SELECT started,count FROM login_attempts WHERE address=?').get(address);
  if(current&&now-current.started<600000&&current.count>=6)return {allowed:false,retryAfter:Math.max(1,Math.ceil((current.started+600000-now)/1000))};
  const started=current&&now-current.started<600000?current.started:now;const count=current&&now-current.started<600000?current.count+1:1;
  db.prepare('INSERT INTO login_attempts(address,started,count) VALUES(?,?,?) ON CONFLICT(address) DO UPDATE SET started=excluded.started,count=excluded.count').run(address,started,count);
  return {allowed:true,remaining:Math.max(0,6-count)};
 },
 revokeSession(tokenHash,expires,now=Date.now()){
  db.prepare('DELETE FROM revoked_sessions WHERE expires<=?').run(now);
  if(!tokenHash||!Number.isFinite(expires)||expires<=now)return false;
  db.prepare('INSERT INTO revoked_sessions(token_hash,expires) VALUES(?,?) ON CONFLICT(token_hash) DO UPDATE SET expires=excluded.expires').run(tokenHash,expires);return true;
 },
 sessionRevoked(tokenHash,now=Date.now()){
  return !!db.prepare('SELECT 1 FROM revoked_sessions WHERE token_hash=? AND expires>?').get(tokenHash,now);
 },
 get(id){return db.prepare('SELECT * FROM deliveries WHERE id=?').get(id);},
 history(id){return db.prepare('SELECT * FROM delivery_history WHERE id=? ORDER BY seq DESC').all(id);},
 requeue(id,newPhone,requestId,updated,acknowledged){
 db.exec('BEGIN IMMEDIATE');try{
 const previous=db.prepare('SELECT * FROM admin_actions WHERE request_id=?').get(requestId);
 if(previous){db.exec('COMMIT');return {duplicate:true,id:previous.delivery_id};}
 const r=this.get(id);if(!r)throw Error('not_found');
 if(!['failed','uncertain','simulated'].includes(r.state)||r.updated!==updated)throw Error('state_changed');
 // Sem mensagem montada não há o que reenviar: primeiro é preciso vincular o produto.
 if(!r.message_text&&r.event_data)throw Error('still_unmapped');
 if(r.state==='uncertain'&&!acknowledged)throw Error('uncertain_requires_confirmation');
 db.prepare('INSERT INTO delivery_history(id,phone,mid,state,error,attempts,created) VALUES(?,?,?,?,?,?,?)').run(id,r.phone,r.mid,r.state,r.error,r.attempts,Date.now());
 db.prepare("UPDATE deliveries SET phone=?,state='queued',mid=NULL,error=NULL,attempts=0,due=0,resolved=0,updated=? WHERE id=?").run(newPhone,Date.now(),id);
 db.prepare('INSERT INTO admin_actions VALUES(?,?)').run(requestId,id);db.exec('COMMIT');return {id,queued:true};
 }catch(e){db.exec('ROLLBACK');throw e;}
 },
 observeConnection(info){
 const old=JSON.parse(db.prepare("SELECT value FROM settings WHERE key='connection'").get()?.value||'{}');const now=Date.now();
 const state=info.state;const outage=state==='disconnected'?(old.disconnectedSince||now):state==='connected'?null:(old.disconnectedSince||null);
 const value={...info,checkedAt:now,disconnectedSince:outage,lastConnectedAt:state==='connected'?now:old.lastConnectedAt||null};
 db.prepare("INSERT INTO settings VALUES('connection',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(value));return value;
 },
 connections(includeInactive=true){return db.prepare(`SELECT * FROM whatsapp_connections${includeInactive?'':' WHERE active=1'} ORDER BY is_default DESC,created,name`).all().map(connectionRow);},
 connection(key){return connectionRow(db.prepare('SELECT * FROM whatsapp_connections WHERE key=?').get(String(key||'')));},
 defaultConnection(){return connectionRow(db.prepare("SELECT * FROM whatsapp_connections WHERE active=1 AND purpose<>'recovery' ORDER BY is_default DESC,created LIMIT 1").get());},
 // Número de recuperação nunca entrega compra; por isso não pode ser o padrão nem ter produto vinculado.
 updateConnection(key,{name,purpose}){
  const current=this.connection(key),clean=String(name||'').trim();if(!current)throw Error('connection_not_found');
  if(clean.length<3||clean.length>80||!['delivery','recovery'].includes(purpose))throw Error('invalid_connection');
  if(purpose==='recovery'&&current.isDefault)throw Error('connection_is_default');
  if(purpose==='recovery'&&db.prepare('SELECT 1 FROM products WHERE connection_key=? LIMIT 1').get(key))throw Error('connection_in_use');
  db.prepare('UPDATE whatsapp_connections SET name=?,purpose=?,updated=? WHERE key=?').run(clean,purpose,Date.now(),key);return this.connection(key);
 },
 saveConnection(input){const key=String(input.key||'').trim();const name=String(input.name||'').trim();const instanceName=String(input.instanceName||'').trim();if(!/^[a-z0-9][a-z0-9_-]{2,49}$/.test(key)||name.length<3||name.length>80||!/^[a-zA-Z0-9_-]{3,100}$/.test(instanceName))throw Error('invalid_connection');const now=Date.now();if(input.isDefault)db.exec('UPDATE whatsapp_connections SET is_default=0');try{db.prepare('INSERT INTO whatsapp_connections(key,name,instance_name,active,is_default,webhook_key_hash,state,created,updated) VALUES(?,?,?,1,?,?,\'connecting\',?,?)').run(key,name,instanceName,input.isDefault?1:0,String(input.webhookKeyHash||''),now,now);}catch(e){if(String(e.message).includes('UNIQUE'))throw Error('duplicate_connection');throw e;}return this.connection(key);},
 deleteConnection(key){if(db.prepare('SELECT 1 FROM products WHERE connection_key=? LIMIT 1').get(key))throw Error('connection_in_use');return db.prepare('DELETE FROM whatsapp_connections WHERE key=? AND is_default=0').run(key).changes;},
 observeWhatsappConnection(key,info){const current=this.connection(key);if(!current)return null;const now=Date.now();const state=info.state||'unavailable';const disconnectedSince=state==='disconnected'?(current.disconnectedSince||now):state==='connected'?null:current.disconnectedSince;const lastConnectedAt=state==='connected'?now:current.lastConnectedAt;const phone=info.phone||current.phone||'';const profileName=info.profileName||current.profileName||'';db.prepare('UPDATE whatsapp_connections SET phone=?,profile_name=?,state=?,checked_at=?,disconnected_since=?,last_connected_at=?,updated=? WHERE key=?').run(phone,profileName,state,now,disconnectedSince,lastConnectedAt,now,key);return this.connection(key);},
 setConnectionCallbackHash(key,tokenHash){db.prepare('UPDATE whatsapp_connections SET webhook_key_hash=? WHERE key=?').run(tokenHash,key);},
 markCallback(key,now=Date.now()){db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('callback:'+key,String(now));},
 lastCallback(key){return Number(db.prepare('SELECT value FROM settings WHERE key=?').get('callback:'+key)?.value)||null;},
 productLinks(){
  const links=new Map();
  for(const item of this.integrations(true))for(const mapping of item.mappings){
   if(!links.has(mapping.productKey))links.set(mapping.productKey,[]);
   links.get(mapping.productKey).push({integrationKey:item.key,integrationName:item.name,integrationActive:item.active,planKey:mapping.planKey,externalId:mapping.externalId});
  }
  return links;
 },
 // Aceita "produto" ou "produto:plano", para testar exatamente a mensagem que o cliente recebe.
 testSelection(keys){
  const catalog=new Map(this.products(false).map(product=>[product.key,product])),selected=new Map();
  for(const value of Array.isArray(keys)?keys:[]){
   const [key,planKey]=String(value).split(':'),product=catalog.get(key),plan=product?.plans.find(item=>item.key===planKey);
   if(!product||planKey&&!plan)return [];
   selected.set(String(value),plan?{...product,...plan,key,name:product.name+' — '+plan.name}:product);
  }
  return [...selected.values()];
 },
 effectiveConnectionKey(product,catalog=this.products(true)){if(product.connectionKey)return product.connectionKey;if(product.productType==='addon'&&product.requiresKey)return catalog.find(p=>p.key===product.requiresKey)?.connectionKey||this.defaultConnection()?.key||'';return this.defaultConnection()?.key||'';},
 deliveryGroups(products){const immediate=products.filter(p=>p.deliveryMode!=='deferred');if(!immediate.length)throw Error('no_immediate_delivery');const available=this.connections(false);if(!available.length)return [{connection:{key:'',instanceName:''},products}];const catalog=this.products(true),groups=new Map();for(const product of immediate){const connectionKey=this.effectiveConnectionKey(product,catalog);const connection=this.connection(connectionKey);if(!connection?.active)throw Error('invalid_connection');if(!groups.has(connectionKey))groups.set(connectionKey,{connection,products:[]});groups.get(connectionKey).products.push(product);}for(const product of products.filter(p=>p.deliveryMode==='deferred')){const parent=[...groups.values()].find(group=>group.products.some(p=>p.key===product.requiresKey));if(!parent)throw Error('invalid_parent');parent.products.push(product);}return [...groups.values()];},
 add(r){const now=Date.now();return db.prepare('INSERT OR IGNORE INTO deliveries(id,payment_id,connection_key,integration_key,phone,raw_phone,name,email,kind,product_keys,access_label,message_text,event_data,pending_items,state,error,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(r.id,r.payment_id||r.id,r.connection_key||'',r.integration_key||'',r.phone,r.raw_phone||r.phone,r.name||'',r.email||'',r.kind,r.product_keys||null,r.access_label||null,r.message_text||null,r.event_data||null,r.pending_items||null,r.error?'failed':'queued',r.error||null,now,now).changes;},
 addSales(paymentId,rows){db.exec('BEGIN IMMEDIATE');try{if(!db.prepare('INSERT OR IGNORE INTO orders(payment_id,created) VALUES(?,?)').run(paymentId,Date.now()).changes){db.exec('COMMIT');return {duplicate:true,inserted:0};}let inserted=0;for(const row of rows)inserted+=this.add(row);db.exec('COMMIT');return {duplicate:false,inserted};}catch(e){db.exec('ROLLBACK');throw e;}},
 replaceDelivery(old,rows){
  db.exec('BEGIN IMMEDIATE');
  try{
   db.prepare('DELETE FROM deliveries WHERE id=?').run(old.id);
   for(const row of rows){this.add(row);db.prepare('UPDATE deliveries SET created=? WHERE id=?').run(old.created,row.id);}
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
 },
 completePending(row,rows,deferred,pendingItems){
  const keys=[...arrays(row.product_keys),...deferred.map(product=>product.key)];
  const label=[row.access_label,...deferred.map(product=>product.name)].join(' + ');
  db.exec('BEGIN IMMEDIATE');
  try{
   for(const item of rows)this.add(item);
   db.prepare('UPDATE deliveries SET pending_items=?,product_keys=?,access_label=?,updated=? WHERE id=?').run(pendingItems,JSON.stringify(keys),label,Math.max(Date.now(),row.updated+1),row.id);
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
 },
 deliveredKeys(integrationKey,paymentId){
  const rows=db.prepare('SELECT product_keys FROM deliveries WHERE integration_key=? AND payment_id=?').all(integrationKey,paymentId);
  return new Set(rows.flatMap(row=>arrays(row.product_keys)));
 },
 unmappedIds(integrationKey,ids){
  const active=new Set(this.products(false).map(product=>product.key));
  const known=new Set(this.integrationMappings(integrationKey).filter(item=>active.has(item.productKey)).map(item=>item.externalId));
  return ids.filter(id=>!known.has(id));
 },
 addTest(r){db.exec('BEGIN IMMEDIATE');try{const added=this.add(r);if(added&&!r.error)db.prepare("UPDATE deliveries SET state='sending',attempts=1 WHERE id=?").run(r.id);db.exec('COMMIT');return added;}catch(e){db.exec('ROLLBACK');throw e;}},
 next(){const r=db.prepare("SELECT * FROM deliveries WHERE state IN ('queued','retry') AND due<=? ORDER BY created LIMIT 1").get(Date.now());if(r)db.prepare("UPDATE deliveries SET state='sending',attempts=attempts+1,updated=? WHERE id=?").run(Date.now(),r.id);return r;},
 finish(r,result){
  // WhatsApp desconectado não gasta tentativa: o pedido espera e sai quando o número voltar.
  const waiting=result.state==='retry'&&result.error==='evolution_disconnected';
  const due=Date.now()+(waiting?60000:60000*2**r.attempts);
  db.prepare("UPDATE deliveries SET state=?,mid=COALESCE(?,mid),error=?,due=?,attempts=CASE WHEN ? THEN ? ELSE attempts END,updated=? WHERE id=? AND state='sending'").run(result.state,result.mid||null,result.error||null,due,waiting?1:0,r.attempts,Date.now(),r.id);
  if(result.mid)for(const event of db.prepare('SELECT * FROM events WHERE mid=? ORDER BY timestamp').all(result.mid))this.status({id:event.mid,status:event.status,timestamp:event.timestamp,error:event.error});},
 pruneEvents(now=Date.now()){return db.prepare('DELETE FROM events WHERE timestamp>1000000000000 AND timestamp<?').run(now-172800000).changes;},
 status(s){if(!['sent','delivered','read','failed'].includes(s.status)||typeof s.id!=='string')return;
 db.prepare('INSERT OR IGNORE INTO events(mid,status,timestamp,error) VALUES(?,?,?,?)').run(s.id,s.status,Number(s.timestamp)||0,s.error||(s.status==='failed'?(s.error||`meta_${s.errors?.[0]?.code||'delivery_failed'}`):null));
 const archived=db.prepare('SELECT * FROM delivery_history WHERE mid=?').get(s.id);
 if(archived){const rank={sent:1,failed:1,delivered:2,read:3};if(!(archived.state==='failed'&&s.status==='sent')&&(rank[s.status]||0)>=(rank[archived.state]||0))db.prepare('UPDATE delivery_history SET state=?,error=? WHERE mid=?').run(s.status,s.status==='failed'?(s.error||'delivery_failed'):null,s.id);return;}
 const r=db.prepare('SELECT * FROM deliveries WHERE mid=? OR (id=? AND state IN (\'sending\',\'accepted\',\'uncertain\',\'sent\'))').get(s.id,s.biz_opaque_callback_data||'');if(!r)return;
 const ranks={accepted:0,sending:0,uncertain:0,sent:1,failed:1,delivered:2,read:3};
 // Falha é terminal, exceto quando a entrega/leitura é confirmada depois.
 if(r.state==='failed'&&s.status==='sent')return;
 if((ranks[s.status]||0)>=(ranks[r.state]||0))db.prepare('UPDATE deliveries SET state=?,mid=?,error=?,updated=? WHERE id=?').run(s.status,s.id,s.status==='failed'?(s.error||`meta_${s.errors?.[0]?.code||'delivery_failed'}`):null,Date.now(),r.id);
 },
 resolve(id,value){return db.prepare('UPDATE deliveries SET resolved=?,updated=? WHERE id=?').run(value?1:0,Date.now(),id).changes;},
 products(includeInactive=true){const rows=db.prepare(`SELECT * FROM products${includeInactive?'':' WHERE active=1'} ORDER BY position,name`).all();return rows.map(productRow);},
 productsByKeys(keys,includeInactive=false){const wanted=new Set(Array.isArray(keys)?keys:[]);return this.products(true).filter(p=>wanted.has(p.key)&&(includeInactive||p.active));},
 integrations(includeInactive=true){return db.prepare(`SELECT * FROM webhook_integrations${includeInactive?'':' WHERE active=1'} ORDER BY created,name`).all().map(integrationRow).map(item=>({...item,mappings:this.integrationMappings(item.key)}));},
 integration(key){const row=integrationRow(db.prepare('SELECT * FROM webhook_integrations WHERE key=?').get(String(key||'')));return row&&({...row,mappings:this.integrationMappings(row.key)});},
 integrationSecret(key){const row=db.prepare('SELECT token_hash FROM webhook_integrations WHERE key=?').get(String(key||''));return row?.token_hash||'';},
 integrationMappings(key){return db.prepare('SELECT product_key AS productKey,plan_key AS planKey,external_id AS externalId FROM integration_products WHERE integration_key=? ORDER BY product_key,plan_key,external_id').all(String(key||''));},
 saveIntegration(input){
  const key=String(input.key||'').trim();const name=String(input.name||'').trim();const tokenHash=String(input.tokenHash||'').trim();const tokenOrigin=input.tokenOrigin==='gateway'?'gateway':'entrega_zap';const tokenHint=String(input.tokenHint||'').slice(-4);const old=db.prepare('SELECT * FROM webhook_integrations WHERE key=?').get(key);const now=Date.now();
  if(!/^[a-z0-9][a-z0-9_-]{5,63}$/.test(key)||name.length<3||name.length>100||(!old&&!/^[a-f0-9]{64}$/.test(tokenHash)))throw Error('invalid_integration');
  if(old&&Number.isSafeInteger(input.expectedUpdated)&&old.updated!==input.expectedUpdated)throw Error('state_changed');
  const normalized=[];const seen=new Set();if(Array.isArray(input.mappings))for(const mapping of input.mappings){const productKey=String(mapping?.productKey||'').trim(),planKey=String(mapping?.planKey||'').trim();const product=this.products(true).find(p=>p.key===productKey);if(!product||planKey&&!product.plans.some(p=>p.key===planKey))throw Error('invalid_product');for(const value of Array.isArray(mapping?.externalIds)?mapping.externalIds:[]){const externalId=String(value||'').trim();if(!externalId||externalId.length>160||seen.has(externalId))throw Error(seen.has(externalId)?'duplicate_external_id':'invalid_external_id');seen.add(externalId);normalized.push({productKey,planKey,externalId});}}
  db.exec('BEGIN IMMEDIATE');try{
   const provider=old?.legacy_path?'wiapy':['wiapy','wiven','custom'].includes(input.provider)?input.provider:(old?.provider||'custom');
   if(old)db.prepare('UPDATE webhook_integrations SET name=?,provider=?,token_hash=?,token_origin=?,token_hint=?,active=?,updated=? WHERE key=?').run(name,provider,tokenHash||old.token_hash,old.token_origin,tokenHash?tokenHint:old.token_hint,input.active===false?0:1,Math.max(now,old.updated+1),key);else db.prepare("INSERT INTO webhook_integrations(key,name,provider,token_hash,token_origin,token_hint,payload_format,active,created,updated) VALUES(?,?,?,?,?,?,'automatic',?,?,?)").run(key,name,provider,tokenHash,tokenOrigin,tokenHint,input.active===false?0:1,now,now);
   if(Array.isArray(input.mappings)){db.prepare('DELETE FROM integration_products WHERE integration_key=?').run(key);const insert=db.prepare('INSERT INTO integration_products(integration_key,product_key,plan_key,external_id,created) VALUES(?,?,?,?,?)');for(const item of normalized)insert.run(key,item.productKey,item.planKey,item.externalId,now);}
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  return this.integration(key);
 },
 saveIntegrationMappings(key,mappings){
  if(!this.integration(key))throw Error('integration_not_found');const normalized=[];const seen=new Set();for(const mapping of mappings){const productKey=String(mapping?.productKey||'').trim(),planKey=String(mapping?.planKey||'').trim();const product=this.products(true).find(p=>p.key===productKey);if(!product||planKey&&!product.plans.some(p=>p.key===planKey))throw Error('invalid_product');for(const value of Array.isArray(mapping?.externalIds)?mapping.externalIds:[]){const externalId=String(value||'').trim();if(!externalId||externalId.length>160||seen.has(externalId))throw Error(seen.has(externalId)?'duplicate_external_id':'invalid_external_id');seen.add(externalId);normalized.push({productKey,planKey,externalId});}}
  db.exec('BEGIN IMMEDIATE');try{db.prepare('DELETE FROM integration_products WHERE integration_key=?').run(key);const insert=db.prepare('INSERT INTO integration_products(integration_key,product_key,plan_key,external_id,created) VALUES(?,?,?,?,?)');for(const item of normalized)insert.run(key,item.productKey,item.planKey,item.externalId,Date.now());db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}return this.integrationMappings(key);
 },
 toggleIntegration(key,active,expectedUpdated){const current=this.integration(key);if(!current)throw Error('integration_not_found');if(current.updated!==expectedUpdated)throw Error('state_changed');const updated=Math.max(Date.now(),current.updated+1);db.prepare('UPDATE webhook_integrations SET active=?,updated=? WHERE key=?').run(active?1:0,updated,key);return this.integration(key);},
 observeIntegration(key,result,error=''){const now=Date.now();db.prepare('UPDATE webhook_integrations SET last_received_at=?,last_result=?,last_error=?,received_count=received_count+1 WHERE key=?').run(now,String(result||'received').slice(0,40),String(error||'').slice(0,160),key);return this.integration(key);},
 resolveIntegrationProducts(key,externalIds){const ids=[...new Set((Array.isArray(externalIds)?externalIds:[]).map(x=>String(x||'').trim()).filter(Boolean))];if(!ids.length)return {matched:[],missing:[]};const placeholders=ids.map(()=>'?').join(',');const rows=db.prepare(`SELECT DISTINCT p.* FROM products p JOIN integration_products m ON m.product_key=p.key WHERE m.integration_key=? AND m.external_id IN (${placeholders}) AND p.active=1 ORDER BY p.position,p.name`).all(key,...ids).map(productRow);const keys=new Set(rows.map(p=>p.key));const missing=rows.filter(p=>p.productType==='addon'&&(!p.requiresKey||!keys.has(p.requiresKey)));return {matched:rows,missing};},
 resolveStandardOrder(key,event){
  const mapping=new Map(this.integrationMappings(key).map(item=>[item.externalId,item]));const catalog=new Map(this.products(true).map(item=>[item.key,item]));
  const offer=mapping.get(event.offerCode),primary=catalog.get(offer?.productKey);
  if(!primary||!primary.active||primary.productType!=='primary')return {matched:[],unmapped:[event.offerCode],missing:[]};
  const plan=primary.plans.find(p=>p.key===offer.planKey);
  if(primary.plans.length&&!plan)return {matched:[],unmapped:[event.offerCode],missing:[]};
  // O primeiro item da Wiven é o produto principal. Seu ID pode ser igual nos dois planos;
  // a oferta, e não o preço nem o ID do item, determina qual acesso principal liberar.
  const first=event.items[0];if(!first||mapping.has(first.id)&&mapping.get(first.id).productKey!==primary.key)return {matched:[],unmapped:[first?.id||'item_principal_ausente'],missing:[]};
  const matched=[plan?{...primary,...plan,key:primary.key,name:primary.name+' — '+plan.name,plans:primary.plans}:primary],unmapped=[];
  for(const item of event.items.slice(1)){
   const product=catalog.get(mapping.get(item.id)?.productKey);
   if(!product||!product.active||product.productType!=='addon'||product.requiresKey!==primary.key){unmapped.push(item.id);continue;}
   if(!matched.some(p=>p.key===product.key))matched.push(product);
  }
  return {matched,unmapped,missing:[]};
 },
 resolveProducts(payload){const ids=new Set([...(payload?.products||[]).map(x=>String(x?.id||'')),...(payload?.checkout?.orderbump||[]).map(x=>String(x?.id||''))].filter(Boolean));const matched=this.products(false).filter(p=>p.externalIds.some(id=>ids.has(id)));const keys=new Set(matched.map(p=>p.key));const missing=matched.filter(p=>p.productType==='addon'&&(!p.requiresKey||!keys.has(p.requiresKey)));return {matched,missing};},
 matchProducts(payload){const result=this.resolveProducts(payload);return result.missing.length?[]:result.matched;},
 saveProduct(input){
  const now=Date.now();const key=String(input.key||'').trim();const name=String(input.name||'').trim();const template=String(input.template||'').trim();const externalIds=[...new Set((Array.isArray(input.externalIds)?input.externalIds:[]).map(x=>String(x).trim()).filter(Boolean))];
  const deliveryMode=input.deliveryMode==='deferred'?'deferred':'immediate';
  if(!/^[a-z0-9][a-z0-9_-]{1,49}$/.test(key)||name.length<3||name.length>120||externalIds.some(x=>x.length>120)||(deliveryMode==='immediate'&&template.length<10)||template.length>4000)throw Error('invalid_product');
  const allowed=new Set(['nome_cliente','email_cliente','nome_produto','link_acesso','link_tutoriais','token_acesso']);for(const match of template.matchAll(/{{\s*([a-z_]+)\s*}}/g))if(!allowed.has(match[1]))throw Error('invalid_variable');
  const url=value=>{const v=String(value||'').trim();if(v&&!/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:[/?#][^\s]*)?$/.test(v))throw Error('invalid_url');return v.slice(0,500);};
  const plans=[];const seenPlans=new Set();for(const raw of Array.isArray(input.plans)?input.plans:[]){const plan={key:String(raw.key||'').trim(),name:String(raw.name||'').trim(),accessUrl:url(raw.accessUrl),tutorialUrl:url(raw.tutorialUrl),accessToken:String(raw.accessToken||'').slice(0,500),template:String(raw.template||'').trim()};if(!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(plan.key)||seenPlans.has(plan.key)||plan.name.length<2||plan.name.length>80||plan.template.length<10||plan.template.length>4000)throw Error('invalid_product');for(const match of plan.template.matchAll(/{{\s*([a-z_]+)\s*}}/g))if(!allowed.has(match[1]))throw Error('invalid_variable');seenPlans.add(plan.key);plans.push(plan);}
  for(const p of this.products(true))if(p.key!==key&&p.externalIds.some(id=>externalIds.includes(id)))throw Error('duplicate_external_id');
  const old=db.prepare('SELECT * FROM products WHERE key=?').get(key);if(old&&Number.isSafeInteger(input.expectedUpdated)&&old.updated!==input.expectedUpdated)throw Error('state_changed');const productType=input.productType==='addon'?'addon':'primary';const requiresKey=productType==='addon'?String(input.requiresKey||'').trim():'';const catalog=this.products(true);if(productType==='addon'){const parent=catalog.find(p=>p.key===requiresKey);if(!parent||parent.key===key||parent.productType!=='primary')throw Error('invalid_parent');if(input.active!==false&&!parent.active)throw Error('inactive_parent');}if(old&&productType==='addon'&&catalog.some(p=>p.requiresKey===key))throw Error('product_has_dependents');if(old&&productType==='primary'&&input.active===false&&catalog.some(p=>p.active&&p.requiresKey===key))throw Error('product_has_active_dependents');const requestedConnection=String(input.connectionKey||'').trim();const connectionKey=productType==='addon'&&!requestedConnection?'':(requestedConnection||this.defaultConnection()?.key||'');const hasConnections=this.connections(true).length>0;if(connectionKey&&this.connection(connectionKey)?.purpose==='recovery')throw Error('invalid_connection');if(hasConnections&&((connectionKey&&!this.connection(connectionKey)?.active)||(!connectionKey&&productType==='primary')))throw Error('invalid_connection');
  if(productType==='addon'&&plans.length||deliveryMode==='deferred'&&(productType!=='addon'||plans.length))throw Error('invalid_product');
  if(old){const linked=this.integrations(true).flatMap(i=>i.mappings).filter(m=>m.productKey===key&&m.planKey);if(linked.some(m=>!seenPlans.has(m.planKey)))throw Error('plan_in_use');}
  const values=[name,JSON.stringify(externalIds),url(input.accessUrl),url(input.tutorialUrl),String(input.accessToken||'').slice(0,500),template,input.active===false?0:1,input.autoWrapper===true?1:0,productType,requiresKey,connectionKey,Math.max(0,Math.min(9999,Number(input.position)||100)),JSON.stringify(plans),deliveryMode,now];
  if(old)db.prepare('UPDATE products SET name=?,external_ids=?,access_url=?,tutorial_url=?,access_token=?,template=?,active=?,auto_wrapper=?,product_type=?,requires_key=?,connection_key=?,position=?,plans=?,delivery_mode=?,updated=? WHERE key=?').run(...values,key);else db.prepare('INSERT INTO products(name,external_ids,access_url,tutorial_url,access_token,template,active,auto_wrapper,product_type,requires_key,connection_key,position,plans,delivery_mode,updated,key,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...values,key,now);
  return productRow(db.prepare('SELECT * FROM products WHERE key=?').get(key));
 },
 toggleProduct(key,active,expectedUpdated){const current=productRow(db.prepare('SELECT * FROM products WHERE key=?').get(String(key||'')));if(!current)throw Error('not_found');if(current.updated!==expectedUpdated)throw Error('state_changed');const catalog=this.products(true);if(active&&current.productType==='addon'){const parent=catalog.find(p=>p.key===current.requiresKey);if(!parent?.active)throw Error('inactive_parent');}if(!active&&current.productType==='primary'&&catalog.some(p=>p.active&&p.requiresKey===current.key))throw Error('product_has_active_dependents');const updated=Math.max(Date.now(),current.updated+1);db.prepare('UPDATE products SET active=?,updated=? WHERE key=?').run(active?1:0,updated,current.key);return productRow(db.prepare('SELECT * FROM products WHERE key=?').get(current.key));},
 setProductHidden(key,hidden,expectedUpdated){const current=productRow(db.prepare('SELECT * FROM products WHERE key=?').get(String(key||'')));if(!current)throw Error('not_found');if(current.updated!==expectedUpdated)throw Error('state_changed');const updated=Math.max(Date.now(),current.updated+1);db.prepare('UPDATE products SET hidden=?,updated=? WHERE key=?').run(hidden?1:0,updated,current.key);return productRow(db.prepare('SELECT * FROM products WHERE key=?').get(current.key));},
 list(filters){const enrich=rows=>{const connections=new Map(this.connections(true).map(c=>[c.key,c])),integrations=new Map(this.integrations(true).map(i=>[i.key,i]));return rows.map(({event_data,...row})=>({...row,pending_items:arrays(row.pending_items),reprocessable:!!event_data&&(!row.message_text||arrays(row.pending_items).length>0),connection_name:connections.get(row.connection_key)?.name||'',connection_phone:connections.get(row.connection_key)?.phone||'',integration_name:integrations.get(row.integration_key)?.name||''}));};if(!filters)return enrich(db.prepare('SELECT * FROM deliveries ORDER BY created DESC LIMIT 100').all());
 const clauses=[],args=[];
 if(filters.source==='sales')clauses.push("id NOT LIKE 'test:%'");
 if(filters.source==='tests')clauses.push("id LIKE 'test:%'");
 if(filters.q){
  const q=String(filters.q).slice(0,200).trim().toLowerCase(),digits=q.replace(/\D/g,'');
  const fields=['lower(name)','lower(email)','raw_phone','lower(id)','phone'].map(field=>`instr(${field},?)>0`);
  args.push(q,q,q,q,q);
  if(digits.length>=4&&/^[\d\s()+-]+$/.test(q)){fields.push('instr(phone,?)>0');args.push(digits);}
  clauses.push('('+fields.join(' OR ')+')');
 }
 if(filters.product){clauses.push('instr(product_keys,?)>0');args.push(JSON.stringify(String(filters.product)));}
 if(filters.integration){clauses.push('integration_key=?');args.push(String(filters.integration));}
 for(const [key,operator] of [['from','>='],['to','<']])if(Number.isFinite(filters[key])){clauses.push(`created ${operator} ?`);args.push(filters[key]);}
 const pending="COALESCE(pending_items,'[]')<>'[]'",stuck=`(state='retry' AND created<${Date.now()-900000})`;
 const groups={
  attention:`resolved=0 AND (state IN ('failed','uncertain') OR ${pending} OR ${stuck})`,
  unmapped:pending,
  confirmed:"state IN ('delivered','read')",
  dispatched:"state IN ('accepted','sent','delivered','read')"
 };
 const where=items=>items.length?' WHERE '+items.join(' AND '):'';
 const count=extra=>db.prepare('SELECT COUNT(*) AS n FROM deliveries'+where([...clauses,...extra])).get(...args).n;
 // Os indicadores ignoram o filtro de status, para continuarem servindo de atalho.
 const orders=db.prepare("SELECT COUNT(DISTINCT COALESCE(integration_key,'')||':'||COALESCE(payment_id,id)) AS n FROM deliveries"+where(clauses)).get(...args).n;
 const indicators={all:orders,dispatched:count([groups.dispatched]),confirmed:count([groups.confirmed]),failed:count(["state='failed'"]),attention:count([groups.attention])};
 const summary=db.prepare('SELECT state,COUNT(*) AS n FROM deliveries'+where(clauses)+' GROUP BY state').all(...args);
 if(groups[filters.state])clauses.push(groups[filters.state]);
 else if(filters.state){clauses.push('state=?');args.push(filters.state);}
 const total=db.prepare('SELECT COUNT(*) AS n FROM deliveries'+where(clauses)).get(...args).n;
 const page=Math.max(1,Math.min(100000,Number(filters.page)||1));
 const rows=db.prepare('SELECT * FROM deliveries'+where(clauses)+' ORDER BY created DESC,id LIMIT 50 OFFSET ?').all(...args,(page-1)*50);
 return {rows:enrich(rows),total,page,summary,indicators};
 }
 };
}
