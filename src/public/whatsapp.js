// Aba WhatsApps: números separados por uso, QR Code e confirmações.
let whatsappBusy=false,whatsappPoll,selectedConnectionKey='',qrConnectionKey='';
const whatsappStateLabel=state=>state==='connected'?'Conectado':state==='disconnected'?'Desconectado':state==='unavailable'?'Indisponível':state==='connecting'?'Aguardando conexão':'Não verificado';
const whatsappUse={delivery:['Entregas e suporte','Envia os acessos das compras e atende os clientes.'],recovery:['Recuperação','Fala com quem gerou Pix ou saiu do checkout. Nunca entrega compra.']};
const pauseReasons={optouts:'Muitas pessoas pediram para não receber.',failures:'O WhatsApp recusou várias mensagens.',undelivered:'As últimas mensagens não foram entregues. O número pode estar com restrição.'};
function renderWhatsappConnections(){
 const list=$('#whatsapp-connections');list.replaceChildren();
 for(const use of ['delivery','recovery']){
  const group=connections.filter(connection=>(connection.purpose||'delivery')===use),section=node('section',undefined,'whatsapp-group'),head=node('div',undefined,'whatsapp-group-head'),title=node('div');
  title.append(node('h2',whatsappUse[use][0]),node('p',whatsappUse[use][1]));head.append(title,button('+ Adicionar número','secondary',()=>openWhatsappAdd(use)));section.append(head);
  if(!group.length)section.append(node('p',use==='recovery'?'Nenhum número de recuperação. Use um chip separado: se ele cair, suas entregas continuam.':'Nenhum número de entrega conectado.','whatsapp-group-empty'));
  for(const connection of group)section.append(whatsappCard(connection));
  list.append(section);
 }
 $('#whatsapp-empty').hidden=true;
}
function whatsappCard(connection){
 const card=node('article',undefined,'panel whatsapp-connection-card'),head=node('div',undefined,'connection-card-head'),title=node('div');
 title.append(node('h3',connection.name),node('span',connection.phone?displayPhone(connection.phone):connection.state==='connected'?'Identificando o número…':'Nenhum número conectado','whatsapp-number'));
 head.append(title,node('span',whatsappStateLabel(connection.state),'status '+(connection.state==='connected'?'good':['disconnected','unavailable'].includes(connection.state)?'bad':'waiting')));card.append(head);
 const recovery=connection.recovery;
 if(recovery?.paused){const alert=node('div',undefined,'callback-box'),text=node('div');alert.dataset.state='missing';text.append(node('strong','Recuperação pausada neste número'),node('span',(pauseReasons[recovery.paused]||'')+' Confira o WhatsApp no celular antes de retomar.'));alert.append(text,button('Retomar','secondary',event=>resumeRecoveryNumber(connection.key,event.currentTarget)));card.append(alert);}
 const callback=node('div','Consultando a confirmação…','callback-box');card.append(callback);showCallback(connection,callback);
 const facts=node('div',undefined,'whatsapp-facts');
 if(connection.purpose==='recovery')facts.append(node('span',`Hoje: ${recovery?.today||0} de ${recovery?.limit||0} mensagens`));
 facts.append(node('span','Última verificação: '+date(connection.checkedAt)));if(connection.isDefault)facts.append(node('span','Número padrão'));card.append(facts);
 const names=connection.purpose==='recovery'?connection.recoveryProducts||[]:products.filter(product=>product.productType!=='addon'&&effectiveProductConnection(product)?.key===connection.key).map(product=>product.name);
 const box=node('div',undefined,'connection-products'),chips=node('div',undefined,'product-links');box.append(node('span',connection.purpose==='recovery'?'Recupera':'Entrega'));for(const name of names)chips.append(node('span',name));if(!names.length)chips.append(node('em','Nenhum produto usa este número'));box.append(chips);card.append(box);
 const actions=node('div',undefined,'whatsapp-actions');
 actions.append(connection.state==='connected'?button('Trocar número','secondary',()=>openWhatsappChange(connection)):button('Gerar QR Code','',()=>generateWhatsappQr(connection.key)),button('Nome e uso','secondary',()=>openWhatsappEdit(connection)));card.append(actions);return card;
}
async function resumeRecoveryNumber(key,trigger){
 if(!confirm('Você conferiu no celular que o número está funcionando normalmente? A recuperação volta a enviar por ele.'))return;trigger.disabled=true;
 try{await postJson('/admin/recovery/resume','resume-recovery-number',{key},'Não foi possível retomar.');if(!$('#view-recovery').hidden)await loadRecovery();else await loadWhatsapp();}catch(error){trigger.disabled=false;alert(error.message);}
}
function openWhatsappAdd(use='delivery'){const form=$('#whatsapp-add-form');form.reset();form.elements.purpose.value=use;$('#whatsapp-add-notice').textContent='';$('#whatsapp-add-dialog').showModal();form.elements.name.focus();}
let editingConnection=null;
function openWhatsappEdit(connection){
 editingConnection=connection;const form=$('#whatsapp-edit-form');form.elements.name.value=connection.name;form.elements.purpose.value=connection.purpose||'delivery';
 for(const option of form.elements.purpose)option.disabled=!!connection.isDefault&&option.value==='recovery';
 $('#whatsapp-edit-hint').hidden=!connection.isDefault;$('#whatsapp-edit-notice').textContent='';$('#whatsapp-edit-dialog').showModal();
}
$('#whatsapp-edit-cancel').addEventListener('click',()=>$('#whatsapp-edit-dialog').close());
$('#whatsapp-edit-form').addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget.elements;$('#whatsapp-edit-submit').disabled=true;
 try{await postJson('/admin/whatsapp/connections/update','update-whatsapp',{key:editingConnection.key,name:form.name.value,purpose:form.purpose.value},'Não foi possível salvar.');$('#whatsapp-edit-dialog').close();await loadWhatsapp();}
 catch(error){$('#whatsapp-edit-notice').textContent=error.message;}finally{$('#whatsapp-edit-submit').disabled=false;}});
async function callbackState(key,force=false){
 let data=callbackCache.get(key);
 if(!data||force||Date.now()-data.at>60000){const response=await fetch('/admin/whatsapp/callback?key='+encodeURIComponent(key));if(!response.ok)throw Error();data={...await response.json(),at:Date.now()};callbackCache.set(key,data);}
 return data;
}
const callbackCache=new Map();
async function showCallback(connection,box,force=false){
 try{
  const data=await callbackState(connection.key,force);
  const active=data.state==='active',texts={active:'Confirmações e respostas ativas',missing:'Confirmações e respostas desligadas',outdated:'Confirmações e respostas precisam ser reativadas',other:'A Evolution envia as confirmações para outro endereço ('+data.host+')',unavailable:'Não foi possível consultar as confirmações'};
  const text=node('div');text.append(node('strong',texts[data.state]),node('span',active?(data.lastReceivedAt?'Última confirmação recebida: '+date(data.lastReceivedAt):'Aguardando a primeira confirmação. Envie um teste para conferir.'):'É o que avisa se a mensagem chegou e se o cliente respondeu. Sem isso, a recuperação não liga.'));
  box.dataset.state=data.state;box.replaceChildren(text);
  if(!active&&data.state!=='unavailable'){const activate=node('button','Ativar');activate.type='button';activate.addEventListener('click',()=>activateCallback(connection,box,activate,data));box.append(activate);}
 }catch{box.textContent='Não foi possível consultar a confirmação de entrega.';}
}
async function activateCallback(connection,box,button,data){
 if(data.state==='other'&&!confirm('Hoje a Evolution avisa '+data.host+'. Ao continuar, esse endereço deixa de receber os avisos. Trocar?'))return;
 button.disabled=true;
 try{const response=await fetch('/admin/whatsapp/callback',{method:'POST',headers:{'content-type':'application/json','x-admin-action':'activate-callback'},body:JSON.stringify({key:connection.key,replace:data.state==='other'})});const result=await response.json();if(!response.ok)throw Error(reasons[result.error]||'Não foi possível ativar a confirmação.');await showCallback(connection,box,true);$('#whatsapp-notice').textContent='Confirmação ativada. As próximas entregas vão aparecer como Entregue ou Lida.';}
 catch(error){button.disabled=false;$('#whatsapp-notice').textContent=error.message;}
}
async function loadWhatsapp(force=false){try{const response=await fetch('/admin/whatsapp/connections'+(force?'?refresh=1':''));const data=await response.json();if(!response.ok)throw Error();connections=data.rows||[];defaultConnectionKey=data.defaultKey||defaultConnectionKey;renderWhatsappConnections();const qrConnection=connections.find(c=>c.key===qrConnectionKey);if(qrConnection?.state==='connected'){$('#whatsapp-qr-panel').close();$('#whatsapp-notice').textContent=qrConnection.name+' conectado com sucesso.';clearInterval(whatsappPoll);whatsappPoll=null;}return data;}catch{$('#whatsapp-notice').textContent='Não foi possível consultar as conexões do WhatsApp.';return null;}}
function showWhatsappQr(key,qr){qrConnectionKey=key;const connection=connections.find(c=>c.key===key);$('#whatsapp-qr').src=qr;$('#whatsapp-qr-panel').querySelector('h2').textContent='Conectar '+(connection?.name||'WhatsApp');if(!$('#whatsapp-qr-panel').open)$('#whatsapp-qr-panel').showModal();$('#whatsapp-notice').textContent='QR Code gerado. Leia pelo celular para concluir.';clearInterval(whatsappPoll);whatsappPoll=setInterval(()=>loadWhatsapp(true),5000);}
async function generateWhatsappQr(key){if(whatsappBusy)return;whatsappBusy=true;$('#whatsapp-qr-refresh').disabled=true;$('#whatsapp-notice').textContent='Gerando QR Code…';try{const response=await fetch('/admin/whatsapp/connect',{method:'POST',headers:{'content-type':'application/json','x-admin-action':'connect-whatsapp'},body:JSON.stringify({key})});const data=await response.json();if(!response.ok)throw Error(reasons[data.error]||'Não foi possível gerar o QR Code.');if(data.state==='connected'){$('#whatsapp-notice').textContent='Esse WhatsApp já está conectado.';await loadWhatsapp(true);return;}if(!data.qr)throw Error('A conexão foi iniciada, mas o QR Code ainda não ficou disponível. Aguarde alguns segundos e tente novamente.');showWhatsappQr(key,data.qr);}catch(error){$('#whatsapp-notice').textContent=error.message;}finally{whatsappBusy=false;$('#whatsapp-qr-refresh').disabled=false;}}
function openWhatsappChange(connection){selectedConnectionKey=connection.key;$('#whatsapp-change-form').reset();$('#whatsapp-change-dialog').querySelector('h2').textContent='Trocar número de '+connection.name+'?';$('#whatsapp-change-notice').textContent='';$('#whatsapp-change-dialog').showModal();}
$('#whatsapp-refresh').addEventListener('click',()=>loadWhatsapp(true));$('#whatsapp-qr-refresh').addEventListener('click',()=>generateWhatsappQr(qrConnectionKey));$('#whatsapp-add').addEventListener('click',()=>openWhatsappAdd());
for(const [dialog,cancel] of [['#whatsapp-add-dialog','#whatsapp-add-cancel'],['#whatsapp-change-dialog','#whatsapp-change-cancel']]){$(cancel).addEventListener('click',()=>{if(!whatsappBusy)$(dialog).close();});$(dialog).addEventListener('cancel',event=>{if(whatsappBusy)event.preventDefault();});}
$('#whatsapp-add-form').addEventListener('submit',async event=>{event.preventDefault();if(whatsappBusy)return;whatsappBusy=true;$('#whatsapp-add-submit').disabled=true;$('#whatsapp-add-cancel').disabled=true;try{const name=event.currentTarget.elements.name.value.trim();const response=await fetch('/admin/whatsapp/connections',{method:'POST',headers:{'content-type':'application/json','x-admin-action':'create-whatsapp'},body:JSON.stringify({name,purpose:event.currentTarget.elements.purpose.value})});const data=await response.json();if(!response.ok)throw Error(reasons[data.error]||'Não foi possível criar a conexão.');$('#whatsapp-add-dialog').close();await loadWhatsapp(false);if(data.qr)showWhatsappQr(data.connection.key,data.qr);else{$('#whatsapp-notice').textContent='Conexão criada. Preparando o QR Code…';await new Promise(resolve=>setTimeout(resolve,3200));whatsappBusy=false;await generateWhatsappQr(data.connection.key);return;}}catch(error){$('#whatsapp-add-notice').textContent=error.message;}finally{whatsappBusy=false;$('#whatsapp-add-submit').disabled=false;$('#whatsapp-add-cancel').disabled=false;}});
$('#whatsapp-change-form').addEventListener('submit',async event=>{event.preventDefault();if(whatsappBusy)return;whatsappBusy=true;$('#whatsapp-change-submit').disabled=true;$('#whatsapp-change-cancel').disabled=true;try{const response=await fetch('/admin/whatsapp/logout',{method:'POST',headers:{'content-type':'application/json','x-admin-action':'logout-whatsapp'},body:JSON.stringify({confirm:'TROCAR',key:selectedConnectionKey})});const data=await response.json();if(!response.ok)throw Error(reasons[data.error]||'Não foi possível desconectar o número atual.');$('#whatsapp-change-dialog').close();$('#whatsapp-notice').textContent='Número desconectado. Preparando um novo QR Code…';await loadWhatsapp(false);await new Promise(resolve=>setTimeout(resolve,3200));}catch(error){$('#whatsapp-change-notice').textContent=error.message;whatsappBusy=false;$('#whatsapp-change-submit').disabled=false;$('#whatsapp-change-cancel').disabled=false;return;}whatsappBusy=false;$('#whatsapp-change-submit').disabled=false;$('#whatsapp-change-cancel').disabled=false;await generateWhatsappQr(selectedConnectionKey);});

$('#whatsapp-qr-close').addEventListener('click',()=>$('#whatsapp-qr-panel').close());
$('#whatsapp-qr-panel').addEventListener('close',()=>{clearInterval(whatsappPoll);whatsappPoll=null;});
