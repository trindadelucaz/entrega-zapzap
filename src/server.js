import {whatsappDetails,connectWhatsapp,logoutWhatsapp,createWhatsappInstance,statuses,suggestPhone,setCallbackWebhook,callbackStatus,CALLBACK_HEADER} from './evolution.js';
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {isIP} from 'node:net';
import {equal,signature,sale,send,phone,renderDeliveryMessage} from './core.js';
import {store} from './store.js';
import {normalizeWebhookPayload} from './webhooks.js';
import {createRecovery,normalizeRecovery,incomingReplies,DEFAULT_FLOW,LIMITS} from './recovery.js';
import {buildSaleRows,reprocessSale} from './sales.js';
const env=process.env;
for(const key of ['WIAPY_SECRET','ADMIN_TOKEN'])if(!env[key]||env[key].length<24)throw Error(`Configure ${key} com pelo menos 24 caracteres`);
const cfg={provider:env.WHATSAPP_PROVIDER||'meta',evolutionUrl:env.EVOLUTION_URL?.replace(/\/$/,''),instance:env.EVOLUTION_INSTANCE,evolutionKey:env.EVOLUTION_API_KEY,productsAccessToken:env.PRODUCTS_ACCESS_TOKEN,dry:env.DRY_RUN!=='false',token:env.META_TOKEN,number:env.META_PHONE_NUMBER_ID,version:env.META_GRAPH_VERSION,carne:env.TEMPLATE_CARNE||'acesso_calculadora_carnes',combo:env.TEMPLATE_COMBO||'acesso_combo_calculadoras'};
if(!['meta','evolution'].includes(cfg.provider))throw Error('WHATSAPP_PROVIDER inválido');
if(cfg.evolutionUrl&&!/^https:\/\//.test(cfg.evolutionUrl))throw Error('EVOLUTION_URL deve usar HTTPS');
if(!cfg.dry&&cfg.provider==='evolution')for(const key of ['EVOLUTION_URL','EVOLUTION_INSTANCE','EVOLUTION_API_KEY','PRODUCTS_ACCESS_TOKEN'])if(!env[key])throw Error(`Configure ${key}`);
if(!cfg.dry&&cfg.provider==='meta')for(const key of ['META_TOKEN','META_PHONE_NUMBER_ID','META_GRAPH_VERSION','META_APP_SECRET','META_VERIFY_TOKEN'])if(!env[key])throw Error(`Configure ${key}`);
if(!cfg.dry&&cfg.provider==='meta'&&!/^v\d+\.0$/.test(cfg.version))throw Error('Versão Graph inválida');
const enabled=env.DELIVERY_ENABLED==='true';
const mode=()=>!enabled?'paused':cfg.dry?'simulation':'live';
const hash=value=>createHash('sha256').update(String(value||'')).digest('hex');
let connectionCache;let connectionChecked=0;let connectionPending;let lastWhatsappAction=0;
const safeConnection=connection=>connection&&(({webhookKeyHash,...safe})=>safe)(connection);
const connectionCfg=connection=>({...cfg,instance:connection.instanceName});
const deliveryCfg=row=>{const connection=st.connection(row.connection_key)||st.defaultConnection();return connection?connectionCfg(connection):cfg;};
async function inspectConnection(connection,force=false){if(!connection)return {provider:'evolution',state:'not_configured'};if(!force&&connection.checkedAt&&Date.now()-connection.checkedAt<30000)return safeConnection(connection);const info=await whatsappDetails(connectionCfg(connection));return safeConnection(st.observeWhatsappConnection(connection.key,info));}
async function connectionInfo(force=false){if(connectionPending)return connectionPending;if(force||Date.now()-connectionChecked>30000||!connectionCache){connectionPending=inspectConnection(st.defaultConnection(),force).then(info=>{connectionCache=st.observeConnection(info);connectionChecked=Date.now();return info;}).finally(()=>{connectionPending=null;});return connectionPending;}return connectionCache;}
const panelAssets=['style.css','app.js','steps.js','products.js','integration-steps.js','whatsapp.js','recovery.js','wiapy.webp','wiven.png'];
const assets=Object.fromEntries(['index.html',...panelAssets,'login.html','login.css','login.js'].map(name=>[name,readFileSync(new URL('./public/'+name,import.meta.url))]));
const st=store(env.DB_PATH||'./data/deliveries.sqlite',{productsAccessToken:cfg.productsAccessToken,legacyIntegration:{key:'checkout_principal',name:env.LEGACY_INTEGRATION_NAME||'Checkout principal',tokenHash:hash(env.WIAPY_SECRET),tokenHint:env.WIAPY_SECRET.slice(-4),legacyPath:'/webhooks/wiapy'},defaultConnection:cfg.provider==='evolution'&&cfg.instance?{key:'principal',name:env.EVOLUTION_CONNECTION_NAME||'Entregas Açougue',instanceName:cfg.instance,webhookKeyHash:hash(cfg.evolutionKey)}:null});
const recovery=createRecovery(st);
const reply=(res,status,data)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data));};
async function body(req,max=262144){let total=0;const parts=[];for await(const chunk of req){total+=chunk.length;if(total>max)throw Error('too_large');parts.push(chunk);}return Buffer.concat(parts);}
const cookieValue=(req,name)=>{for(const part of String(req.headers.cookie||'').split(';')){const [key,...value]=part.trim().split('=');if(key===name)return decodeURIComponent(value.join('='));}return '';};
const sessionSignature=payload=>createHmac('sha256',env.ADMIN_TOKEN).update('entrega-zap-admin-session-v1:'+payload).digest('base64url');
const createSessionToken=remember=>{const payload=`${Date.now()+(remember?604800000:43200000)}.${randomBytes(24).toString('base64url')}`;return `${payload}.${sessionSignature(payload)}`;};
function validSession(token){const parts=String(token||'').split('.');if(parts.length!==3)return false;const payload=`${parts[0]}.${parts[1]}`,expires=Number(parts[0]),tokenHash=hash(token),now=Date.now();return Number.isSafeInteger(expires)&&expires>now&&expires<=now+604900000&&!st.sessionRevoked(tokenHash,now)&&equal(parts[2],sessionSignature(payload));}
const authorized=req=>validSession(cookieValue(req,'entrega_zap_session'))||equal(req.headers.authorization,`Bearer ${env.ADMIN_TOKEN}`);
const secureRequest=req=>String(req.headers['x-forwarded-proto']||'').split(',')[0].trim()==='https'||req.socket.encrypted===true;
const sessionCookie=(req,token,remember=false)=>`entrega_zap_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict${secureRequest(req)?'; Secure':''}${remember?'; Max-Age=604800':''}`;
const clearSessionCookie=req=>`entrega_zap_session=; Path=/; HttpOnly; SameSite=Strict${secureRequest(req)?'; Secure':''}; Max-Age=0`;
const redirect=(res,location)=>{res.writeHead(302,{location});res.end();};
const normalizedIp=value=>{let ip=String(value||'').trim();if(ip.startsWith('::ffff:'))ip=ip.slice(7);return isIP(ip)?ip:'unknown';};
const loginAddress=req=>normalizedIp(req.headers['x-real-ip']||req.socket.remoteAddress);
const loginLimit=(req,success=false)=>st.loginAttempt(loginAddress(req),success);
const publicOrigin=req=>{if(env.PUBLIC_URL&&/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(env.PUBLIC_URL.replace(/\/$/,'')))return env.PUBLIC_URL.replace(/\/$/,'');const host=String(req.headers['x-forwarded-host']||req.headers.host||'').split(',')[0].trim();const proto=String(req.headers['x-forwarded-proto']||'https').split(',')[0].trim();if(!/^[A-Za-z0-9.-]+(?::\d+)?$/.test(host)||!['http','https'].includes(proto))throw Error('invalid_origin');return `${proto}://${host}`;};
const connectionKey=name=>{const base=String(name||'whatsapp').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,32)||'whatsapp';return `${base}_${randomBytes(3).toString('hex')}`;};
const integrationKey=name=>{const base=String(name||'integracao').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,38)||'integracao';return `${base}_${randomBytes(4).toString('hex')}`;};
const integrationToken=(req,payload,url)=>{const authorization=String(req.headers.authorization||'').trim();if(/^Bearer\s+/i.test(authorization))return authorization.replace(/^Bearer\s+/i,'').trim();const header=authorization||req.headers['x-webhook-token']||req.headers.token||req.headers['x-token']||req.headers['webhook-token']||req.headers['x-api-key']||req.headers['api-key']||req.headers.apikey||req.headers['x-auth-token'];const query=url?.searchParams?.get('token')||url?.searchParams?.get('secret')||url?.searchParams?.get('key');const fromBody=payload?.token||payload?.webhook_token||payload?.webhookToken||payload?.secret||payload?.api_key||payload?.apiKey;return String(header||query||fromBody||'').trim();};
const authDiagnostic=req=>{const names=Object.keys(req.headers).filter(name=>/(auth|token|key|secret)/i.test(name)).slice(0,8);return names.length?'Headers de autenticação: '+names.join(', '):'Nenhum header de autenticação reconhecível';};
async function receiveIntegration(req,res,integration,{testHeader=false}={}){
 if(!integration)return reply(res,404,{error:'integration_not_found'});
 const raw=await body(req);let payload=null;try{payload=JSON.parse(raw.toString());}catch{}const requestUrl=new URL(req.url,'http://localhost');const providedToken=integrationToken(req,payload,requestUrl);
 if(!providedToken||!equal(hash(providedToken),st.integrationSecret(integration.key))){st.observeIntegration(integration.key,'unauthorized',authDiagnostic(req));return reply(res,401,{error:'unauthorized'});}
 if(testHeader&&String(req.headers['x-wiapy-test']||'').toLowerCase()==='true'){st.observeIntegration(integration.key,'test');return reply(res,200,{ignored:true,test:true});}
 if(!payload)return reply(res,400,{error:'invalid_payload'});
 const pending=normalizeRecovery(payload);
 if(pending){
  const outcome=integration.active?recovery.receive(integration.key,pending):'integration_paused';
  st.observeIntegration(integration.key,outcome==='off'?'ignored_status':'recovery',(pending.kind==='pix'?'Pix gerado: ':'Checkout abandonado: ')+outcome);
  return reply(res,200,{recovery:outcome});
 }
 const event=normalizeWebhookPayload(payload);
 if(!event){recovery.observeShape(integration.key,payload);st.observeIntegration(integration.key,'unsupported','unsupported_payload');return reply(res,200,{ignored:true,reason:'unsupported_payload'});}
 if(!event.paid){recovery.observeShape(integration.key,payload);st.observeIntegration(integration.key,'ignored_status',event.status);return reply(res,200,{ignored:true,status:event.status});}
 recovery.paid(integration.key,event);
 let rows;try{rows=buildSaleRows(st,integration,event,{paused:!integration.active});}catch(error){if(!['invalid_connection','invalid_parent'].includes(error.message))throw error;st.observeIntegration(integration.key,'error',error.message);return reply(res,503,{error:error.message});}
 const result=st.addSales(`${integration.key}:${event.paymentId}`,rows);
 const missingItems=JSON.parse(rows[0].pending_items||'[]'),unmapped=!rows[0].message_text;
 const outcome=result.duplicate?'duplicate':!integration.active?'paused':unmapped?'unmapped':missingItems.length?'partial':'queued';
 st.observeIntegration(integration.key,outcome,missingItems.length?'IDs não reconhecidos: '+missingItems.map(item=>item.id).join(', '):'');
 if(unmapped)return reply(res,200,{recorded:true,duplicate:result.duplicate,reason:'product_not_mapped'});
 return reply(res,200,{queued:result.inserted>0&&integration.active,count:result.inserted,duplicate:result.duplicate,...(integration.active?{}:{inactive:true})});
}
const RECOVERY_ERRORS=['invalid_hours','invalid_gap','invalid_daily','invalid_steps','invalid_wait','invalid_variable','invalid_pix_code','invalid_connection','invalid_url','invalid_phone','caption_too_long','image_not_found','image_too_large','invalid_image','nothing_enabled','not_found','state_changed','no_recovery_number','live_required','no_product','replies_required','too_large'];
// Só envia de verdade se der para ouvir as respostas: sem isso, insistiria com quem já respondeu.
async function requireRecoveryReady(req,extra){
 if(mode()!=='live'||cfg.provider!=='evolution')throw Error('live_required');
 const keys=recovery.numbersInUse(extra);if(!keys)throw Error('no_recovery_number');
 for(const key of keys){
  const connection=st.connection(key),status=await callbackStatus(connectionCfg(connection),{url:publicOrigin(req)+'/webhooks/evolution',isCurrentToken:token=>!!token&&equal(hash(token),connection.webhookKeyHash)});
  if(status.state!=='active')throw Error('replies_required');
 }
 return keys;
}
async function recoveryAction(req,res,path){
 const actions={'/admin/recovery':'save-recovery','/admin/recovery/flow':'save-recovery-flow','/admin/recovery/image':'upload-recovery-image','/admin/recovery/stop':'stop-recovery','/admin/recovery/resume':'resume-recovery-number','/admin/recovery/test':'test-recovery'};
 if(!actions[path])return reply(res,404,{error:'not_found'});
 if(req.headers['x-admin-action']!==actions[path])return reply(res,403,{error:'invalid_action'});
 try{
  if(path==='/admin/recovery/image')return reply(res,200,recovery.addImage(await body(req,LIMITS.imageBytes)));
  const input=JSON.parse((await body(req)).toString());
  if(path==='/admin/recovery'){
   if(input.mode==='live'&&recovery.settings().mode!=='live'&&!(await requireRecoveryReady(req)).length)throw Error('no_product');
   return reply(res,200,{settings:recovery.saveSettings(input)});
  }
  if(path==='/admin/recovery/flow'){
   const flow=recovery.checkFlow(input.flow||{});
   if(flow.enabled&&recovery.settings().mode==='live')await requireRecoveryReady(req,{key:input.key,flow});
   return reply(res,200,{flow:recovery.saveFlow(input.key,flow)});
  }
  if(path==='/admin/recovery/stop'){if(!Number.isSafeInteger(input.id))return reply(res,400,{error:'invalid_payload'});recovery.stop(input.id,input.optOut===true);return reply(res,200,{ok:true});}
  if(path==='/admin/recovery/resume'){recovery.resumeNumber(String(input.key));return reply(res,200,{ok:true});}
  if(mode()!=='live'||cfg.provider!=='evolution')throw Error('live_required');
  if(Date.now()-lastWhatsappAction<3000)return reply(res,429,{error:'action_too_fast'});lastWhatsappAction=Date.now();
  const kind=input.kind==='cart'?'cart':'pix',item=recovery.testMessage(input.key,recovery.checkFlow(input.flow||{}),kind,Number(input.index)||0,input.phone);
  const result=await send(item,deliveryCfg(item));
  return result.state==='accepted'?reply(res,200,{ok:true}):reply(res,409,{error:result.error||'evolution_action_failed'});
 }catch(error){if(!RECOVERY_ERRORS.includes(error.message))throw error;return reply(res,error.message==='not_found'?404:400,{error:error.message==='too_large'?'image_too_large':error.message});}
}
const server=http.createServer(async(req,res)=>{try{
 res.setHeader('cache-control','no-store');res.setHeader('x-content-type-options','nosniff');res.setHeader('referrer-policy','no-referrer');
  res.setHeader('strict-transport-security','max-age=31536000; includeSubDomains');res.setHeader('permissions-policy','camera=(), microphone=(), geolocation=()');res.setHeader('x-robots-tag','noindex, nofollow, noarchive');
 res.setHeader('content-security-policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https://res.cloudinary.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
 const url=new URL(req.url,'http://localhost');
 if(req.method==='GET'&&url.pathname==='/health'){st.db.prepare('SELECT 1').get();return reply(res,200,{ok:true});}
 if(req.method==='GET'&&url.pathname==='/')return redirect(res,'/admin');
 if(req.method==='GET'&&url.pathname==='/login'){
  if(authorized(req))return redirect(res,'/admin');
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end(assets['login.html']);}
 if(req.method==='GET'&&['/login.css','/login.js'].includes(url.pathname)){const name=url.pathname.slice(1);res.writeHead(200,{'content-type':name.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8'});return res.end(assets[name]);}
 if(req.method==='POST'&&url.pathname==='/auth/login'){
  const limit=loginLimit(req);if(!limit.allowed){res.setHeader('retry-after',String(limit.retryAfter));return reply(res,429,{error:'too_many_attempts',retryAfter:limit.retryAfter});}
  const p=JSON.parse((await body(req)).toString());if(typeof p.password!=='string'||!equal(p.password,env.ADMIN_TOKEN))return reply(res,401,{error:'invalid_credentials',remaining:limit.remaining});
  loginLimit(req,true);res.setHeader('set-cookie',sessionCookie(req,createSessionToken(p.remember===true),p.remember===true));return reply(res,200,{ok:true});}
 if(req.method==='POST'&&url.pathname==='/auth/logout'){
  if(!authorized(req))return reply(res,401,{error:'unauthorized'});if(req.headers['x-admin-action']!=='logout')return reply(res,403,{error:'invalid_action'});
  const token=cookieValue(req,'entrega_zap_session'),expires=Number(token.split('.')[0]);if(token&&Number.isFinite(expires))st.revokeSession(hash(token),expires);
  res.setHeader('set-cookie',clearSessionCookie(req));return reply(res,200,{ok:true});}
 if(url.pathname==='/admin'||url.pathname.startsWith('/admin/')){
 if(!authorized(req)){if(req.method==='GET'&&(url.pathname==='/admin'||url.pathname==='/admin/'))return redirect(res,'/login?next=%2Fadmin');return reply(res,401,{error:'unauthorized'});}
 if(req.method==='GET'&&(url.pathname==='/admin'||url.pathname==='/admin/')){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end(assets['index.html']);}
 const asset=url.pathname.slice('/admin/'.length);
 if(req.method==='GET'&&panelAssets.includes(asset)){const type=asset.endsWith('.css')?'text/css; charset=utf-8':asset.endsWith('.js')?'text/javascript; charset=utf-8':asset.endsWith('.webp')?'image/webp':'image/png';res.writeHead(200,{'content-type':type,'x-content-type-options':'nosniff'});return res.end(assets[asset]);}
 if(url.pathname==='/admin/connection'&&req.method==='GET')return reply(res,200,await connectionInfo(url.searchParams.get('refresh')==='1'));
 if(url.pathname==='/admin/whatsapp/connections'&&req.method==='GET'){
  const force=url.searchParams.get('refresh')==='1';const rows=await Promise.all(st.connections(false).map(item=>inspectConnection(item,force)));
  const usage=new Map(recovery.numbers().map(item=>[item.key,item])),flows=recovery.products().filter(item=>item.flow?.enabled);
  for(const row of rows){row.recovery=usage.get(row.key);row.recoveryProducts=flows.filter(item=>item.flow.number==='auto'?row.purpose==='recovery':item.flow.number===row.key).map(item=>item.name);}
  return reply(res,200,{rows,defaultKey:st.defaultConnection()?.key||''});}
 if(url.pathname==='/admin/whatsapp/connections'&&req.method==='POST'){
  if(req.headers['x-admin-action']!=='create-whatsapp')return reply(res,403,{error:'invalid_action'});if(cfg.provider!=='evolution'||!cfg.evolutionUrl||!cfg.evolutionKey)return reply(res,409,{error:'evolution_not_configured'});const p=JSON.parse((await body(req)).toString());const name=String(p.name||'').trim();if(name.length<3||name.length>80)return reply(res,400,{error:'invalid_connection'});if(Date.now()-lastWhatsappAction<3000)return reply(res,429,{error:'action_too_fast'});lastWhatsappAction=Date.now();const purpose=p.purpose==='recovery'?'recovery':'delivery',key=connectionKey(name),instanceName=`entrega-${key}`.slice(0,90),token=randomBytes(32).toString('hex');try{const created=await createWhatsappInstance(cfg,{instanceName,token,callbackUrl:publicOrigin(req)+'/webhooks/evolution'});st.saveConnection({key,name,instanceName,webhookKeyHash:hash(token),isDefault:purpose==='delivery'&&!st.defaultConnection()});const connection=st.updateConnection(key,{name,purpose});connectionChecked=0;return reply(res,201,{connection:safeConnection(connection),qr:created.qr});}catch(e){try{st.deleteConnection(key);}catch{}const known=['duplicate_connection','evolution_permission_denied','invalid_connection'];return reply(res,known.includes(e.message)?409:502,{error:known.includes(e.message)?e.message:'evolution_action_failed'});}}
 if(url.pathname==='/admin/whatsapp/connections/update'&&req.method==='POST'){
  if(req.headers['x-admin-action']!=='update-whatsapp')return reply(res,403,{error:'invalid_action'});const input=JSON.parse((await body(req)).toString());
  try{return reply(res,200,{connection:safeConnection(st.updateConnection(input.key,input))});}catch(error){const known=['connection_not_found','invalid_connection','connection_is_default','connection_in_use'];if(!known.includes(error.message))throw error;return reply(res,409,{error:error.message});}
 }
 if(url.pathname==='/admin/whatsapp/connect'&&req.method==='POST'){
  if(req.headers['x-admin-action']!=='connect-whatsapp')return reply(res,403,{error:'invalid_action'});if(cfg.provider!=='evolution')return reply(res,409,{error:'evolution_not_configured'});const p=JSON.parse((await body(req)).toString());const connection=st.connection(p.key)||st.defaultConnection();if(!connection)return reply(res,404,{error:'connection_not_found'});if(Date.now()-lastWhatsappAction<3000)return reply(res,429,{error:'action_too_fast'});lastWhatsappAction=Date.now();try{const result=await connectWhatsapp(connectionCfg(connection));connectionChecked=0;return reply(res,200,{...result,key:connection.key});}catch{return reply(res,409,{error:'evolution_action_failed'});}}
 if(url.pathname==='/admin/whatsapp/logout'&&req.method==='POST'){
  if(req.headers['x-admin-action']!=='logout-whatsapp')return reply(res,403,{error:'invalid_action'});const p=JSON.parse((await body(req)).toString());if(p.confirm!=='TROCAR')return reply(res,400,{error:'confirmation_required'});if(cfg.provider!=='evolution')return reply(res,409,{error:'evolution_not_configured'});const connection=st.connection(p.key)||st.defaultConnection();if(!connection)return reply(res,404,{error:'connection_not_found'});if(Date.now()-lastWhatsappAction<3000)return reply(res,429,{error:'action_too_fast'});lastWhatsappAction=Date.now();try{await logoutWhatsapp(connectionCfg(connection));connectionChecked=0;st.observeWhatsappConnection(connection.key,{state:'disconnected'});return reply(res,200,{ok:true,key:connection.key});}catch{return reply(res,409,{error:'evolution_action_failed'});}}
 if(url.pathname==='/admin/integrations'&&req.method==='GET'){
  const origin=publicOrigin(req);const rows=st.integrations(true).map(item=>({...item,webhookUrl:origin+(item.legacyPath||`/webhooks/integrations/${item.key}`)}));for(const row of rows)row.pendingCount=st.list({source:'sales',state:'unmapped',integration:row.key}).rows.filter(item=>!item.resolved).length;return reply(res,200,{rows,products:st.products(true).map(({accessToken,template,...product})=>({...product,plans:product.plans.map(({key,name})=>({key,name}))}))});}
 if(url.pathname==='/admin/integrations'&&req.method==='POST'){
  if(req.headers['x-admin-action']!=='save-integration')return reply(res,403,{error:'invalid_action'});const p=JSON.parse((await body(req)).toString());const existing=p.key?st.integration(p.key):null;if(p.key&&!existing)return reply(res,404,{error:'integration_not_found'});if(existing&&!Number.isSafeInteger(p.expectedUpdated))return reply(res,400,{error:'invalid_payload'});const tokenOrigin=existing?.tokenOrigin||(p.tokenOrigin==='gateway'?'gateway':'entrega_zap');let token=String(p.token||'').trim();if(!existing&&tokenOrigin==='entrega_zap')token=randomBytes(32).toString('base64url');if(existing&&tokenOrigin==='entrega_zap'&&p.rotateToken===true&&!existing.legacyPath)token=randomBytes(32).toString('base64url');const minimumTokenLength=tokenOrigin==='gateway'?8:24;if((!existing||token)&&token.length<minimumTokenLength)return reply(res,400,{error:'invalid_integration_token'});const key=existing?.key||integrationKey(p.name);try{const saved=st.saveIntegration({key,name:p.name,provider:p.provider,tokenOrigin,tokenHash:token?hash(token):'',tokenHint:token?token.slice(-4):'',active:p.active!==false,mappings:p.mappings,expectedUpdated:p.expectedUpdated});return reply(res,existing?200:201,{integration:{...saved,webhookUrl:publicOrigin(req)+(saved.legacyPath||`/webhooks/integrations/${saved.key}`)},token:tokenOrigin==='entrega_zap'&&token?token:undefined});}catch(e){const known=['invalid_integration','state_changed','invalid_product','duplicate_external_id','invalid_external_id'];return reply(res,e.message==='state_changed'?409:400,{error:known.includes(e.message)?e.message:'internal_error'});}}
 if(url.pathname==='/admin/integrations/toggle'&&req.method==='POST'){
  if(req.headers['x-admin-action']!=='toggle-integration')return reply(res,403,{error:'invalid_action'});const p=JSON.parse((await body(req)).toString());if(typeof p.key!=='string'||typeof p.active!=='boolean'||!Number.isSafeInteger(p.expectedUpdated))return reply(res,400,{error:'invalid_payload'});try{return reply(res,200,{integration:st.toggleIntegration(p.key,p.active,p.expectedUpdated)});}catch(e){return reply(res,e.message==='integration_not_found'?404:409,{error:['integration_not_found','state_changed'].includes(e.message)?e.message:'internal_error'});}}
 if(url.pathname==='/admin/products'&&req.method==='GET'){const links=st.productLinks();return reply(res,200,{rows:st.products(true).map(product=>({...product,links:links.get(product.key)||[]})),connections:st.connections(false).map(safeConnection),defaultKey:st.defaultConnection()?.key||''});}
 if(url.pathname==='/admin/products'&&req.method==='POST'){
  if(req.headers['x-admin-action']!=='save-product')return reply(res,403,{error:'invalid_action'});
  const p=JSON.parse((await body(req)).toString());try{return reply(res,200,{product:st.saveProduct(p)});}catch(e){const known=['invalid_product','invalid_variable','invalid_url','duplicate_external_id','state_changed','invalid_parent','product_has_dependents','inactive_parent','product_has_active_dependents','invalid_connection','plan_in_use'];return reply(res,known.includes(e.message)?409:500,{error:known.includes(e.message)?e.message:'internal_error'});}}
 if(url.pathname==='/admin/products/toggle'&&req.method==='POST'){
  if(req.headers['x-admin-action']!=='toggle-product')return reply(res,403,{error:'invalid_action'});const p=JSON.parse((await body(req)).toString());if(typeof p.key!=='string'||typeof p.active!=='boolean'||!Number.isSafeInteger(p.expectedUpdated))return reply(res,400,{error:'invalid_payload'});try{return reply(res,200,{product:st.toggleProduct(p.key,p.active,p.expectedUpdated)});}catch(e){const known=['not_found','state_changed','inactive_parent','product_has_active_dependents'];return reply(res,e.message==='not_found'?404:409,{error:known.includes(e.message)?e.message:'internal_error'});}}
 if(url.pathname==='/admin/products/visibility'&&req.method==='POST'){
  if(req.headers['x-admin-action']!=='set-product-visibility')return reply(res,403,{error:'invalid_action'});const p=JSON.parse((await body(req)).toString());if(typeof p.key!=='string'||typeof p.hidden!=='boolean'||!Number.isSafeInteger(p.expectedUpdated))return reply(res,400,{error:'invalid_payload'});try{return reply(res,200,{product:st.setProductHidden(p.key,p.hidden,p.expectedUpdated)});}catch(e){return reply(res,e.message==='not_found'?404:409,{error:['not_found','state_changed'].includes(e.message)?e.message:'internal_error'});}}
 if(url.pathname==='/admin/products/preview'&&req.method==='POST'){
  if(req.headers['x-admin-action']!=='preview-product')return reply(res,403,{error:'invalid_action'});
  const p=JSON.parse((await body(req)).toString());try{const product={name:String(p.name||'Produto de teste'),accessUrl:String(p.accessUrl||''),tutorialUrl:String(p.tutorialUrl||''),accessToken:String(p.accessToken||''),template:String(p.template||''),autoWrapper:p.autoWrapper===true};return reply(res,200,{text:renderDeliveryMessage([product],{name:'Cliente Teste',email:'cliente@exemplo.com'})});}catch{return reply(res,400,{error:'invalid_product'});}}
 if(url.pathname==='/admin/deliveries'&&req.method==='GET'){
 const filters={q:url.searchParams.get('q'),state:url.searchParams.get('state'),source:url.searchParams.get('source')||'sales',product:url.searchParams.get('product'),integration:url.searchParams.get('integration'),page:Math.floor(Number(url.searchParams.get('page')))||1};
 for(const k of ['from','to']){const d=url.searchParams.get(k);if(d){if(!/^\d{4}-\d{2}-\d{2}$/.test(d))return reply(res,400,{error:'invalid_date'});const ms=Date.parse(d+'T00:00:00-03:00');if(!Number.isFinite(ms))return reply(res,400,{error:'invalid_date'});filters[k]=ms+(k==='to'?86400000:0);}}
 return reply(res,200,{...st.list(filters),mode:mode()});}
 if(url.pathname==='/admin/history'&&req.method==='GET')return reply(res,200,{rows:st.history(url.searchParams.get('id'))});
 if(url.pathname==='/admin/suggest-phone'&&req.method==='POST'){
 if(req.headers['x-admin-action']!=='suggest')return reply(res,403,{error:'invalid_action'});
 const p=JSON.parse((await body(req)).toString());const r=st.get(p.id);if(!r)return reply(res,404,{error:'not_found'});
 if(cfg.provider!=='evolution')return reply(res,409,{error:'evolution_not_configured'});
 try{return reply(res,200,await suggestPhone(phone(r.phone||r.raw_phone),deliveryCfg(r)));}catch{return reply(res,409,{error:'evolution_number_check_failed'});}}
 if(url.pathname==='/admin/resend'&&req.method==='POST'){
 if(req.headers['x-admin-action']!=='resend')return reply(res,403,{error:'invalid_action'});
 if(mode()!=='live')return reply(res,409,{error:'live_required'});
 const p=JSON.parse((await body(req)).toString());
 if(typeof p.id!=='string'||typeof p.requestId!=='string'||!/^[-a-f0-9]{36}$/.test(p.requestId)||!Number.isSafeInteger(p.updated))return reply(res,400,{error:'invalid_payload'});
 let number;try{number=phone(p.phone);}catch{return reply(res,400,{error:'invalid_phone'});}
 try{return reply(res,200,st.requeue(p.id,number,p.requestId,p.updated,p.acknowledged===true));}catch(e){return reply(res,e.message==='not_found'?404:409,{error:['not_found','state_changed','uncertain_requires_confirmation','still_unmapped'].includes(e.message)?e.message:'internal_error'});}}
 if(url.pathname==='/admin/recovery'&&req.method==='GET'){
  const integrations=new Map(st.integrations(true).map(item=>[item.key,item.name]));
  return reply(res,200,{...recovery.list({state:url.searchParams.get('state')||'',product:url.searchParams.get('product')||'',page:url.searchParams.get('page')}),deliveryMode:mode(),settings:recovery.settings(),products:recovery.products(),numbers:recovery.numbers(),defaultFlow:DEFAULT_FLOW,limits:LIMITS,shapes:recovery.shapes().map(item=>({...item,name:integrations.get(item.integrationKey)||item.integrationKey}))});
 }
 if(url.pathname==='/admin/recovery/image'&&req.method==='GET'){
  const image=recovery.image(url.searchParams.get('id'));if(!image)return reply(res,404,{error:'not_found'});
  res.writeHead(200,{'content-type':image.mime,'cache-control':'private, max-age=86400'});return res.end(Buffer.from(image.data));
 }
 if(url.pathname.startsWith('/admin/recovery')&&req.method==='POST')return await recoveryAction(req,res,url.pathname);
 if(url.pathname==='/admin/reprocess'&&req.method==='POST'){
  if(req.headers['x-admin-action']!=='reprocess')return reply(res,403,{error:'invalid_action'});
  const p=JSON.parse((await body(req)).toString());
  if(typeof p.id!=='string'||!Number.isSafeInteger(p.updated))return reply(res,400,{error:'invalid_payload'});
  try{return reply(res,200,reprocessSale(st,p.id,p.updated));}
  catch(error){const known=['not_found','state_changed','still_unmapped','not_reprocessable','invalid_connection','invalid_parent'];if(!known.includes(error.message))throw error;return reply(res,error.message==='not_found'?404:409,{error:error.message});}
 }
 if(url.pathname==='/admin/whatsapp/callback'&&['GET','POST'].includes(req.method)){
  if(cfg.provider!=='evolution')return reply(res,409,{error:'evolution_not_configured'});
  const input=req.method==='POST'?JSON.parse((await body(req)).toString()):{key:url.searchParams.get('key')};
  const connection=st.connection(input.key);if(!connection)return reply(res,404,{error:'connection_not_found'});
  const callbackUrl=publicOrigin(req)+'/webhooks/evolution';
  const status=await callbackStatus(connectionCfg(connection),{url:callbackUrl,isCurrentToken:token=>!!token&&equal(hash(token),connection.webhookKeyHash)});
  if(req.method==='GET')return reply(res,200,{...status,lastReceivedAt:st.lastCallback(connection.key)});
  if(req.headers['x-admin-action']!=='activate-callback')return reply(res,403,{error:'invalid_action'});
  if(status.state==='unavailable')return reply(res,409,{error:'evolution_action_failed'});
  if(status.state==='other'&&input.replace!==true)return reply(res,409,{error:'callback_in_use',host:status.host});
  const token=randomBytes(32).toString('hex');
  try{await setCallbackWebhook(connectionCfg(connection),{url:callbackUrl,token});}catch{return reply(res,502,{error:'evolution_action_failed'});}
  st.setConnectionCallbackHash(connection.key,hash(token));
  return reply(res,200,{state:'active',lastReceivedAt:st.lastCallback(connection.key)});
 }
 if(url.pathname==='/admin/test'&&req.method==='POST'){
 if(req.headers['x-admin-action']!=='test')return reply(res,403,{error:'invalid_action'});
 if(cfg.provider!=='evolution'||!cfg.evolutionUrl||!cfg.evolutionKey||!st.connections(false).length)return reply(res,409,{error:'evolution_not_configured'});
 const p=JSON.parse((await body(req)).toString());
  if(typeof p.requestId!=='string'||!/^[-a-f0-9]{36}$/.test(p.requestId))return reply(res,400,{error:'invalid_payload'});
  const keys=Array.isArray(p.productKeys)?p.productKeys:(p.kind==='combo'?['carne','proprios']:p.kind==='carne'?['carne']:[]);const products=st.testSelection(keys);if(!products.length||products.length!==new Set(keys).size)return reply(res,400,{error:'invalid_product'});
 let normalized='',phoneError=null;try{normalized=phone(p.phone);}catch{phoneError='invalid_phone';}
  const customer={name:'Teste de entrega',email:''};let groups;try{groups=st.deliveryGroups(products);}catch{return reply(res,409,{error:'invalid_connection'});}const results=[];for(const group of groups){const id='test:'+p.requestId+(groups.length>1?':'+group.connection.key:'');const r={id,payment_id:'test:'+p.requestId,connection_key:group.connection.key,phone:normalized,error:phoneError,raw_phone:String(p.phone||'').slice(0,80),...customer,kind:'catalog',product_keys:JSON.stringify(group.products.map(x=>x.key)),access_label:group.products.map(x=>x.name).join(' + '),message_text:renderDeliveryMessage(group.products,customer),attempts:0};if(!st.addTest(r)){results.push({id,duplicate:true,connectionKey:group.connection.key});continue;}if(r.error){results.push({id,state:'failed',error:r.error,connectionKey:group.connection.key});continue;}const result=await send(r,{...connectionCfg(group.connection),dry:false});if(result.state==='retry')result.state='failed';st.finish(r,result);results.push({id,...result,connectionKey:group.connection.key});}const duplicate=results.every(x=>x.duplicate);const failed=results.find(x=>x.state==='failed'||x.state==='uncertain');const accepted=results.find(x=>x.state==='accepted'||x.state==='delivered'||x.state==='read');return reply(res,200,{id:results[0]?.id,duplicate,results,state:failed?.state||accepted?.state,error:failed?.error});}
 if(url.pathname==='/admin/resolve'&&req.method==='POST'){
 if(req.headers['x-admin-action']!=='resolve')return reply(res,403,{error:'invalid_action'});
 const p=JSON.parse((await body(req)).toString());if(typeof p.id!=='string'||typeof p.resolved!=='boolean')return reply(res,400,{error:'invalid_payload'});
 return reply(res,st.resolve(p.id,p.resolved)?200:404,{ok:true});}
 return reply(res,404,{error:'not_found'});
 }
 if(url.pathname==='/webhooks/meta'&&req.method==='GET'){
 if(env.META_VERIFY_TOKEN&&url.searchParams.get('hub.mode')==='subscribe'&&equal(url.searchParams.get('hub.verify_token'),env.META_VERIFY_TOKEN)){res.writeHead(200,{'content-type':'text/plain'});return res.end(url.searchParams.get('hub.challenge')||'');}return reply(res,403,{error:'verification_failed'});}
 if(url.pathname==='/webhooks/wiapy'&&req.method==='POST')return await receiveIntegration(req,res,st.integration('checkout_principal'),{testHeader:true});
 const integrationMatch=url.pathname.match(/^\/webhooks\/integrations\/([a-z0-9][a-z0-9_-]{5,63})$/);
 if(integrationMatch&&req.method==='POST')return await receiveIntegration(req,res,st.integration(integrationMatch[1]));
 if(url.pathname==='/webhooks/evolution'&&req.method==='POST'){
 const p=JSON.parse((await body(req)).toString());
 const connection=st.connections(true).find(item=>item.instanceName===p.instance);const callbackToken=req.headers[CALLBACK_HEADER]||p.apikey;if(!connection||!callbackToken||!equal(hash(callbackToken),connection.webhookKeyHash))return reply(res,401,{error:'unauthorized'});st.markCallback(connection.key);
 for(const status of statuses(p)){st.status(status);recovery.status(status);}for(const message of incomingReplies(p))recovery.reply(message);return reply(res,200,{ok:true});}
 if(url.pathname==='/webhooks/meta'&&req.method==='POST'){
 const raw=await body(req);if(!env.META_APP_SECRET||!signature(raw,env.META_APP_SECRET,req.headers['x-hub-signature-256']))return reply(res,401,{error:'signature_failed'});
 const p=JSON.parse(raw.toString());for(const e of p.entry||[])for(const c of e.changes||[]){if(env.META_WABA_ID&&String(e.id)!==env.META_WABA_ID)continue;if(env.META_PHONE_NUMBER_ID&&c.value?.metadata?.phone_number_id!==env.META_PHONE_NUMBER_ID)continue;for(const s of c.value?.statuses||[])st.status(s);}return reply(res,200,{ok:true});}
 return reply(res,404,{error:'not_found'});
 }catch(e){const expected=['invalid_phone','invalid_payment_id','too_large'];const status=e instanceof SyntaxError||expected.includes(e.message)?400:500;console.error(JSON.stringify({event:'request_error',code:status}));reply(res,status,{error:status===400?'invalid_payload':'internal_error'});}});
let busy=false,nextSendAt=0;
// Intervalo entre mensagens: evita rajadas quando várias vendas chegam juntas ou o número reconecta.
const sendGap=()=>{const base=Math.max(0,Number(env.SEND_GAP_MS??6000)||0);return base*(0.7+Math.random()*0.6);};
const timer=setInterval(async()=>{
 if(busy||!enabled||Date.now()<nextSendAt)return;
 busy=true;
 try{
  const row=st.next();
  if(row){
   const result=await send(row,deliveryCfg(row));
   if(result.state==='retry'&&result.error!=='evolution_disconnected'&&row.attempts>=4)result.state='failed';
   st.finish(row,result);
   if(['accepted','uncertain'].includes(result.state))nextSendAt=Date.now()+sendGap();
   console.log(JSON.stringify({event:'delivery',id:row.id,state:result.state,connection:row.connection_key}));
  }else if(!cfg.dry&&cfg.provider==='evolution'){
   // Entrega de compra sempre vem antes; recuperação só usa a vez quando a fila está vazia.
   const item=recovery.next();
   if(item){
    const result=await send(item,deliveryCfg(item));
    recovery.complete(item.row,item.index,result);
    if(st.connection(item.connection_key)?.purpose!=='recovery')nextSendAt=Date.now()+sendGap();
    console.log(JSON.stringify({event:'recovery',id:item.row.id,step:item.index+1,state:result.state,connection:item.connection_key}));
   }
  }
 }catch{console.error(JSON.stringify({event:'worker_error'}));}finally{busy=false;}
},1000);
const pruneTimer=setInterval(()=>{try{st.pruneEvents();recovery.prune();}catch{}},3600000);pruneTimer.unref();
const checkConnections=()=>Promise.allSettled(st.connections(false).map(item=>inspectConnection(item,true)));
const connectionTimer=setInterval(()=>{checkConnections().catch(()=>{});},30000);connectionTimer.unref();
if(enabled)checkConnections().catch(()=>{});
server.listen(env.PORT===undefined?3000:Number(env.PORT),'0.0.0.0',()=>console.log(JSON.stringify({event:'ready',mode:mode(),port:server.address().port})));
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{clearInterval(timer);clearInterval(connectionTimer);server.close();setTimeout(()=>process.exit(0),20000).unref();});
