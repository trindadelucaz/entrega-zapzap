// Aba Recuperação: mensagens por produto, pessoas e proteção do número.
let recoveryData=null,recoveryPage=1;
const RECOVERY_VARIABLES=[['primeiro_nome','Primeiro nome'],['nome_produto','Produto'],['link','Link']];
const RECOVERY_SAMPLE={primeiro_nome:'Marcos',nome_cliente:'Marcos Exemplo',link:'https://checkout.exemplo.com/produto',codigo_pix:'00020126…'};
const KIND_LABEL={pix:'Pix não pago',cart:'Checkout abandonado'};
const recoveryStates={active:['Aguardando','waiting'],sending:['Enviando','waiting'],replied:['Respondeu','good'],recovered:['Comprou depois da mensagem','good'],finished:['Terminou sem compra',''],opted_out:['Não quer contato','bad'],stopped:['Parada',''],failed:['Não enviada','bad']};
const recoveryReasons={invalid_phone:'Telefone inválido.',whatsapp_not_found:'O telefone não tem WhatsApp.',missing_link:'Falta o link do checkout deste produto.',manual:'Parada por você.',mode_changed:'Encerrada quando o modo foi trocado.',stale:'Passou da hora de enviar.',product_disabled:'Recuperação desligada neste produto.',restart_during_send:'O serviço reiniciou durante o envio.'};
const recoveryEvents={received:'Aviso recebido',updated:'Gerou outro Pix',sent:'Mensagem enviada',simulated:'Mensagem simulada',replied:'Respondeu',recovered:'Comprou depois da mensagem',paid:'Pagou sozinho',finished:'Sequência terminada',opted_out:'Pediu para não receber',stopped:'Parada',failed:'Não enviada'};
const messageStatus={sent:'enviada',delivered:'entregue',read:'lida',failed:'recusada'};
const modeNotes={off:'Desligada: nada é registrado nem enviado.',simulation:'Simulação: o painel mostra quem receberia e quando, mas nenhuma mensagem sai.',live:'Ligada: as mensagens saem de verdade pelo seu WhatsApp.'};
const imageUrl=id=>'/admin/recovery/image?id='+encodeURIComponent(id);

function waitLabel(minutes){const [value,one,many]=minutes%1440===0?[minutes/1440,'dia','dias']:minutes%60===0?[minutes/60,'hora','horas']:[minutes,'minuto','minutos'];return `${value} ${value===1?one:many}`;}
const flowSteps=(flow,kind)=>flow?.enabled&&flow[kind].enabled?flow[kind].steps:[];
function numberLabel(flow,product){
 if(flow.number==='delivery'){const delivery=effectiveProductConnection(products.find(item=>item.key===product.key)||{});return 'Mesmo da entrega'+(delivery?' • '+delivery.name:'');}
 if(flow.number!=='auto')return recoveryData.numbers.find(item=>item.key===flow.number)?.name||'Número removido';
 const list=recoveryData.numbers.filter(item=>item.purpose==='recovery');return list.length===1?list[0].name:list.length?`Divide entre ${list.length} números`:'ainda sem número de recuperação';
}

async function loadRecovery(){
 try{
  const query=new URLSearchParams({state:$('#recovery-state').value,product:$('#recovery-product').value,page:recoveryPage}),response=await fetch('/admin/recovery?'+query);if(!response.ok)throw Error();
  recoveryData=await response.json();renderRecoveryMode();renderRecoveryAlerts();renderRecoveryProducts();renderRecoverySummary();renderRecoveryRows();
  if(!$('#recovery-form').dataset.dirty)renderRecoveryForm();
  await renderRecoveryGuide();
 }catch{setRecoveryNote('Não foi possível carregar a recuperação.','error');}
}
function setRecoveryNote(message,state){$('#recovery-mode-note').textContent=message;$('#recovery-mode-note').dataset.mode=state;}
function renderRecoveryMode(){
 const {mode}=recoveryData.settings;setRecoveryNote(modeNotes[mode],mode);
 for(const option of document.querySelectorAll('[data-recovery-mode]'))option.setAttribute('aria-pressed',String(option.dataset.recoveryMode===mode));
}
function renderRecoveryAlerts(){
 $('#recovery-alerts').replaceChildren(...recoveryData.numbers.filter(item=>item.paused).map(item=>{const box=node('div',undefined,'callback-box'),text=node('div');box.dataset.state='missing';text.append(node('strong',`${item.name} está pausado na recuperação`),node('span',(pauseReasons[item.paused]||'')+' Confira o número no celular antes de retomar.'));box.append(text,button('Retomar','secondary',event=>resumeRecoveryNumber(item.key,event.currentTarget)));return box;}));
}
// Passo a passo que some quando tudo está pronto e ligado.
async function renderRecoveryGuide(){
 const {products:items,numbers,settings}=recoveryData,active=items.filter(item=>item.flow?.enabled&&item.active);
 $('#recovery-guide').hidden=settings.mode==='live';if(settings.mode==='live')return;
 const used=numbers.filter(item=>active.length?active.some(({key,flow})=>flow.number==='auto'?item.purpose==='recovery':flow.number==='delivery'?effectiveProductConnection(products.find(product=>product.key===key)||{})?.key===item.key:flow.number===item.key):item.purpose==='recovery');
 const connected=used.length>0&&used.every(item=>item.state==='connected');let answers=false;
 if(connected)try{answers=(await Promise.all(used.map(item=>callbackState(item.key)))).every(item=>item.state==='active');}catch{}
 const tasks=[
  [connected,'Conecte o número que vai enviar','Use um chip separado das entregas. Se ele cair, as entregas continuam.','Abrir WhatsApps',()=>showView('whatsapp')],
  [answers,'Ligue as confirmações e respostas','É como o sistema sabe que o cliente respondeu, para não insistir.','Abrir WhatsApps',()=>showView('whatsapp')],
  [active.length>0,'Configure pelo menos um produto','Escolha quem lembrar, as mensagens e o número.','Escolher produto',()=>showRecoveryTab('products')],
  [recoveryData.indicators.received+recoveryData.indicators.waiting>0,'Marque o Pix gerado na Wiven e na Wiapy','Use a mesma URL de webhook que você já tem. Na Wiapy, marque também carrinho abandonado.','Ver integrações',()=>showView('integrations')],
  [false,'Acompanhe em Simulação e ligue','Quando a lista de pessoas estiver certa, desligue a recuperação da plataforma e clique em “Enviando de verdade”.','Ver pessoas',()=>showRecoveryTab('people')]];
 const current=tasks.findIndex(task=>!task[0]);
 $('#recovery-guide-list').replaceChildren(...tasks.map(([done,title,help,action,run],index)=>{const item=node('li',undefined,done?'done':index===current?'current':''),text=node('div');text.append(node('strong',title),node('span',help));item.append(node('span',done?'✓':String(index+1),'step-number'),text);if(!done)item.append(button(action,index===current?'':'secondary',run));return item;}));
}

// ---------- Produtos ----------
function renderRecoveryProducts(){
 $('#recovery-products').replaceChildren(...recoveryData.products.map(product=>{
  const row=node('article',undefined,'recovery-row'+(product.flow?.enabled?'':' off')),info=node('div'),{flow}=product,lines=node('div',undefined,'recovery-lines');
  info.append(node('h3',product.name+(product.active?'':' (pausado)')));
  if(!flow)lines.append(node('span','Ainda não configurado'));
  else if(!flow.enabled)lines.append(node('span','Desligada'));
  else{for(const kind of ['pix','cart']){const steps=flowSteps(flow,kind);if(steps.length)lines.append(node('span',`${KIND_LABEL[kind]}: ${steps.length===1?'1 mensagem':steps.length+' mensagens'} (${steps.map(step=>waitLabel(step.waitMinutes)).join(' → ')})`));}
   lines.append(node('span',numberLabel(flow,product),'muted'));}
  info.append(lines);
  const actions=node('div',undefined,'product-row-actions');
  if(flow){const toggle=node('label',undefined,'product-switch'),input=document.createElement('input');input.type='checkbox';input.checked=flow.enabled;input.setAttribute('role','switch');input.setAttribute('aria-label',(flow.enabled?'Desligar':'Ligar')+' recuperação de '+product.name);input.addEventListener('change',()=>toggleFlow(product,input));toggle.append(input,node('span',undefined,'product-switch-track'));actions.append(toggle);}
  actions.append(button(flow?'Editar':'Configurar',flow?'secondary':'',()=>openFlow(product)));row.append(info,actions);return row;
 }));
}
async function toggleFlow(product,input){
 input.disabled=true;
 try{await postJson('/admin/recovery/flow','save-recovery-flow',{key:product.key,flow:{...product.flow,enabled:input.checked}},'Não foi possível alterar.');await loadRecovery();}
 catch(error){input.checked=!input.checked;input.disabled=false;setRecoveryNote(error.message,'error');}
}

// ---------- Editor em etapas ----------
let draft=null,flowProduct=null,flowKind='pix',flowIndex=0,flowDirty=false,flowBusy=false;
const flowForm=$('#recovery-flow-form');
const flowMessages=()=>draft[flowKind].steps;
const newStep=(kind,index)=>({waitMinutes:index?1440:kind==='pix'?10:20,image:'',text:index?'Oi, {{primeiro_nome}}! ':recoveryData.defaultFlow[kind].steps[0].text});
const flowEditor=createSteps(flowForm,{nav:$('#recovery-flow-steps'),back:$('#recovery-flow-back'),next:$('#recovery-flow-next'),save:$('#recovery-flow-save'),
 steps:[{title:'Quem lembrar',elements:[$('#recovery-step-kind')],check:()=>draft&&!draft.pix.enabled&&!draft.cart.enabled?'Escolha Pix, checkout ou os dois.':''},{title:'Mensagens',elements:[$('#recovery-step-messages')],check:invalidMessage},{title:'Número e link',elements:[$('#recovery-step-number')]},{title:'Conferir',elements:[$('#recovery-step-review')]}],
 onShow:index=>{if(!draft)return;if(index===1){if(!draft[flowKind].enabled)flowKind=draft.pix.enabled?'pix':'cart';flowIndex=Math.min(flowIndex,flowMessages().length-1);renderMessage();}if(index===2)renderNumbers();if(index===3)renderReview();}});

function openFlow(product){
 flowProduct=product;draft=structuredClone(product.flow||{...recoveryData.defaultFlow,enabled:true});flowKind=draft.pix.enabled?'pix':'cart';flowIndex=0;flowDirty=false;
 $('#recovery-flow-title').textContent=product.name;$('#recovery-flow-notice').textContent='';$('#recovery-checkout').value=draft.checkoutUrl;$('#recovery-enabled').checked=draft.enabled;
 for(const input of document.querySelectorAll('[data-flow-kind]'))input.checked=draft[input.dataset.flowKind].enabled;
 const others=recoveryData.products.filter(item=>item.key!==product.key&&item.flow);$('#recovery-copy-field').hidden=!others.length;$('#recovery-copy').replaceChildren(new Option('Escolha um produto',''),...others.map(item=>new Option(item.name,item.key)));
 flowEditor.start(!product.flow);$('#recovery-dialog').showModal();
}
const closeFlow=()=>{if(flowBusy||flowDirty&&!confirm('Há alterações não salvas. Descartar?'))return false;flowDirty=false;$('#recovery-dialog').close();return true;};
for(const id of ['#recovery-flow-close','#recovery-flow-cancel'])$(id).addEventListener('click',closeFlow);
$('#recovery-dialog').addEventListener('cancel',event=>{event.preventDefault();closeFlow();});
flowForm.addEventListener('input',event=>{if(event.target.type!=='tel')flowDirty=true;});
for(const input of document.querySelectorAll('[data-flow-kind]'))input.addEventListener('change',()=>{const kind=input.dataset.flowKind;draft[kind].enabled=input.checked;if(input.checked&&!draft[kind].steps.length)draft[kind].steps=[newStep(kind,0)];$('#recovery-flow-notice').textContent='';});
$('#recovery-copy').addEventListener('change',event=>{
 const source=recoveryData.products.find(item=>item.key===event.target.value)?.flow;if(!source)return;
 for(const kind of ['pix','cart'])draft[kind]=structuredClone(source[kind]);draft.number=source.number;for(const input of document.querySelectorAll('[data-flow-kind]'))input.checked=draft[input.dataset.flowKind].enabled;flowIndex=0;
 $('#recovery-flow-notice').textContent='Mensagens copiadas. O link do checkout continua sendo o deste produto.';
});

function invalidMessage(){
 if(!draft)return '';
 for(const kind of ['pix','cart'])if(draft[kind].enabled)for(const [index,step] of draft[kind].steps.entries()){
  const place=`${index+1}ª mensagem de ${KIND_LABEL[kind]}: `,minimum=index?recoveryData.limits.nextWait:recoveryData.limits.firstWait;let problem='';
  if(!Number.isInteger(step.waitMinutes)||step.waitMinutes<minimum||step.waitMinutes>recoveryData.limits.maxWait)problem=`espere de ${waitLabel(minimum)} a ${waitLabel(recoveryData.limits.maxWait)}.`;
  else if(step.text.trim().length<10)problem='escreva o texto.';
  else if(step.image&&step.text.length>recoveryData.limits.caption)problem=`com imagem, o texto pode ter até 1.000 caracteres. Está com ${step.text.length}.`;
  if(problem){flowKind=kind;flowIndex=index;return place+problem;}
 }
 return '';
}
function renderMessage(){
 const kinds=['pix','cart'].filter(kind=>draft[kind].enabled),tabs=$('#recovery-kind-tabs');tabs.hidden=kinds.length<2;
 tabs.replaceChildren(...kinds.map(kind=>{const tab=button(KIND_LABEL[kind],'plan-tab',()=>{flowKind=kind;flowIndex=0;renderMessage();});tab.setAttribute('aria-pressed',String(kind===flowKind));return tab;}));
 const list=flowMessages();
 $('#recovery-message-tabs').replaceChildren(...list.map((step,index)=>{const tab=button(`${index+1}ª • ${waitLabel(step.waitMinutes||0)}`,'message-tab',()=>{flowIndex=index;renderMessage();});tab.setAttribute('aria-pressed',String(index===flowIndex));return tab;}),
  ...(list.length<recoveryData.limits.maxSteps?[button('+ Mensagem','link-button',()=>{list.push(newStep(flowKind,list.length));flowIndex=list.length-1;flowDirty=true;renderMessage();})]:[]));
 const step=list[flowIndex],box=$('#recovery-message'),left=node('div'),wait=node('div',undefined,'recovery-wait'),amount=document.createElement('input'),unit=document.createElement('select');
 const size=step.waitMinutes%1440===0?1440:step.waitMinutes%60===0?60:1;amount.type='number';amount.min=1;amount.value=step.waitMinutes/size;amount.setAttribute('aria-label','Tempo de espera');unit.setAttribute('aria-label','Unidade');
 for(const [label,value] of [['minutos',1],['horas',60],['dias',1440]])unit.add(new Option(label,value));unit.value=size;
 const updateWait=()=>{step.waitMinutes=Math.round(Number(amount.value)*Number(unit.value));$('#recovery-message-tabs').children[flowIndex].textContent=`${flowIndex+1}ª • ${waitLabel(step.waitMinutes||0)}`;};amount.addEventListener('input',updateWait);unit.addEventListener('change',updateWait);
 wait.append('Enviar',amount,unit,flowIndex?'depois da mensagem anterior':flowKind==='pix'?'depois de gerar o Pix':'depois do aviso de abandono');
 if(list.length>1)wait.append(button('Remover mensagem','link-button danger',()=>{list.splice(flowIndex,1);if(flowIndex===0&&list[0].waitMinutes>=1440)list[0].waitMinutes=flowKind==='pix'?10:20;flowIndex=Math.max(0,flowIndex-1);flowDirty=true;renderMessage();}));
 const field=node('label','Texto'),input=document.createElement('textarea'),counter=node('span','','field-help');input.rows=9;input.maxLength=recoveryData.limits.text;input.value=step.text;field.append(input);
 const chips=node('div',undefined,'variable-chips');chips.append(node('span','Inserir:'));
 for(const [key,title] of [...RECOVERY_VARIABLES,...(flowKind==='pix'&&!flowIndex?[['codigo_pix','Código Pix']]:[])])chips.append(button(title,'chip',()=>{input.focus();input.setRangeText(`{{${key}}}`,input.selectionStart,input.selectionEnd,'end');input.dispatchEvent(new Event('input',{bubbles:true}));}));
 const picture=node('div',undefined,'message-image'),file=document.createElement('input'),pick=node('label',step.image?'Trocar imagem':'+ Adicionar imagem','file-button');file.type='file';file.accept='image/jpeg,image/png,image/webp';file.className='visually-hidden';pick.append(file);
 file.addEventListener('change',async()=>{if(!file.files[0])return;pick.classList.add('busy');try{step.image=await uploadImage(file.files[0]);flowDirty=true;renderMessage();}catch(error){pick.classList.remove('busy');$('#recovery-flow-notice').textContent=error.message;}});
 picture.append(pick);if(step.image)picture.append(button('Remover imagem','link-button danger',()=>{step.image='';flowDirty=true;renderMessage();}));picture.append(node('span','Uma foto do produto ajuda a pessoa a lembrar.','field-help'));
 const preview=node('aside',undefined,'chat'),bubble=node('div',undefined,'bubble'),caption=node('div');if(step.image){const image=document.createElement('img');image.src=imageUrl(step.image);image.alt='Imagem da mensagem';bubble.append(image);}bubble.append(caption);preview.append(bubble);
 const refresh=()=>{step.text=input.value;whatsappText(caption,step.text.replace(/{{\s*([a-z_]+)\s*}}/g,(all,key)=>key==='nome_produto'?flowProduct.name:RECOVERY_SAMPLE[key]||all));counter.textContent=step.image?`${step.text.length} de 1.000 caracteres (com imagem)`:'';counter.classList.toggle('over',!!step.image&&step.text.length>1000);};input.addEventListener('input',refresh);refresh();
 const test=node('div',undefined,'message-test'),phone=document.createElement('input');phone.type='tel';phone.placeholder='Seu telefone com DDD';phone.setAttribute('aria-label','Telefone para teste');try{phone.value=localStorage.getItem('test-phone')||'';}catch{}
 test.append(phone,button('Enviar teste para mim','secondary',event=>sendRecoveryTest(phone.value,event.currentTarget)));
 left.append(wait,field,counter,chips,picture,test);box.replaceChildren(left,preview);
}
// Reduz a foto no navegador: arquivo leve envia mais rápido e não ocupa espaço no servidor.
async function uploadImage(file){
 let bitmap;try{bitmap=await createImageBitmap(file);}catch{throw Error(reasons.invalid_image);}
 const scale=Math.min(1,1280/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
 const context=canvas.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0,canvas.width,canvas.height);
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.85)),response=await fetch('/admin/recovery/image',{method:'POST',headers:{'content-type':'image/jpeg','x-admin-action':'upload-recovery-image'},body:blob}),data=await response.json();
 if(!response.ok)throw Error(reasons[data.error]||'Não foi possível enviar a imagem.');return data.id;
}
async function sendRecoveryTest(phone,trigger){
 const notice=$('#recovery-flow-notice');notice.textContent='';trigger.disabled=true;
 try{await postJson('/admin/recovery/test','test-recovery',{key:flowProduct.key,flow:flowPayload(),kind:flowKind,index:flowIndex,phone},'Não foi possível enviar o teste.');try{localStorage.setItem('test-phone',phone);}catch{}trigger.textContent='Teste enviado ✓';setTimeout(()=>{trigger.textContent='Enviar teste para mim';},4000);}
 catch(error){notice.textContent=error.message;}finally{trigger.disabled=false;}
}
function renderNumbers(){
 const list=recoveryData.numbers.filter(item=>item.purpose==='recovery'),delivery=effectiveProductConnection(products.find(item=>item.key===flowProduct.key)||{}),known=['auto','delivery',...list.map(item=>item.key)];
 const options=[['auto','Número de recuperação',list.length?list.length===1?`${list[0].name}. Se você adicionar outros, eles dividem as pessoas.`:`Divide as pessoas entre ${list.map(item=>item.name).join(', ')}.`:'Nenhum conectado ainda. Adicione em WhatsApps antes de ligar.'],['delivery','O mesmo número da entrega',(delivery?delivery.name+'. ':'')+'Mais simples, mas se esse número cair as entregas também param.'],...(list.length>1?list.map(item=>[item.key,'Só o '+item.name,item.phone?displayPhone(item.phone):'Sem número conectado']):[])];
 if(!known.includes(draft.number)||list.length===1&&draft.number===list[0].key)draft.number='auto';
 $('#recovery-numbers').replaceChildren(...options.map(([value,title,help])=>{const label=node('label',undefined,'choice-card'),input=document.createElement('input'),text=node('span');input.type='radio';input.name='flowNumber';input.value=value;input.checked=draft.number===value;input.addEventListener('change',()=>{draft.number=value;});text.append(node('strong',title),node('small',help));label.append(input,text);return label;}));
}
function flowPayload(){return {...draft,checkoutUrl:$('#recovery-checkout').value.trim(),enabled:$('#recovery-enabled').checked};}
function renderReview(){
 const box=$('#recovery-review'),flow=flowPayload(),warnings=[];box.replaceChildren();
 for(const kind of ['pix','cart'].filter(item=>flow[item].enabled)){
  const section=node('section',undefined,'review-flow');section.append(node('h3',KIND_LABEL[kind]));
  flow[kind].steps.forEach((step,index)=>{const item=node('div',undefined,'review-step'),text=node('div');text.append(node('strong',`${waitLabel(step.waitMinutes)} ${index?'depois':kind==='pix'?'depois do Pix':'depois do aviso'}`),node('span',step.text.replace(/\s+/g,' ').slice(0,110)+(step.text.length>110?'…':'')));if(step.image){const image=document.createElement('img');image.src=imageUrl(step.image);image.alt='Com imagem';item.append(image);}item.append(text);section.append(item);});
  box.append(section);
  const usesLink=flow[kind].steps.some(step=>step.text.includes('{{link}}')||/{{\s*link\s*}}/.test(step.text));
  if(usesLink&&!flow.checkoutUrl)warnings.push(kind==='cart'?'Sem o link do checkout, as mensagens de checkout abandonado da Wiapy não saem.':'Sem o link do checkout, as vendas da Wiapy param depois da primeira mensagem.');
 }
 const {startHour,endHour,sunday,mode}=recoveryData.settings;box.append(node('p',`Sai por: ${numberLabel(flow,flowProduct)}. Horário: das ${startHour}h às ${endHour}h${sunday?'':', menos domingo'}.`,'review-info'));
 if(flow.number==='auto'&&!recoveryData.numbers.some(item=>item.purpose==='recovery'))warnings.push('Ainda não há número de recuperação. Em Simulação funciona; para enviar de verdade, adicione um em WhatsApps.');
 for(const warning of warnings)box.append(node('p',warning,'inline-warning'));
 if(mode!=='live')box.append(node('p',mode==='simulation'?'A recuperação está em Simulação: nada será enviado ainda.':'A recuperação geral está desligada.','review-info'));
}
flowForm.addEventListener('submit',async event=>{
 event.preventDefault();if(flowBusy||!flowEditor.validate())return;flowBusy=true;$('#recovery-flow-save').disabled=true;$('#recovery-flow-notice').textContent='';
 try{await postJson('/admin/recovery/flow','save-recovery-flow',{key:flowProduct.key,flow:flowPayload()},'Não foi possível salvar.');flowDirty=false;$('#recovery-dialog').close();await loadRecovery();}
 catch(error){$('#recovery-flow-notice').textContent=error.message;}finally{flowBusy=false;$('#recovery-flow-save').disabled=false;}
});

// ---------- Pessoas ----------
function renderRecoverySummary(){
 const {indicators}=recoveryData,box=$('#recovery-summary');box.replaceChildren();
 for(const [label,value,state,symbol,hint] of [['Não concluíram',indicators.received,'','▤','Últimos 30 dias'],['Receberam mensagem',indicators.contacted,'','✓','Pessoas, não mensagens'],['Responderam',indicators.replied,'replied','!','Continue pelo WhatsApp'],['Compraram depois',indicators.recovered,'recovered','★','Até 7 dias após a mensagem']]){
  const card=button('','card',()=>{$('#recovery-state').value=state;recoveryPage=1;loadRecovery();}),icon=node('span',symbol,'metric-icon');
  icon.setAttribute('aria-hidden','true');card.setAttribute('aria-pressed',String(!!state&&$('#recovery-state').value===state));card.append(icon,node('span',label,'card-label'),node('strong',value.toLocaleString('pt-BR')),node('span',hint,'card-hint'));box.append(card);
 }
}
function renderRecoveryRows(){
 const {rows,total}=recoveryData,filter=$('#recovery-product'),chosen=filter.value;filter.replaceChildren(new Option('Todos',''),...recoveryData.products.map(item=>new Option(item.name,item.key)));filter.value=chosen;
 $('#recovery-rows').replaceChildren(...rows.map(row=>{
  const tr=node('tr'),person=node('td'),product=node('td'),status=node('td'),actions=node('td',undefined,'actions-cell');
  person.append(node('strong',row.name||'Nome não informado'),node('span',displayPhone(row.phone)||'Telefone não informado'),node('span',row.email||'','muted'));
  product.append(node('strong',row.product_name),node('span',[KIND_LABEL[row.kind],row.integration_name,row.connection_name].filter(Boolean).join(' • '),'delivery-via'));
  const [label,tone]=recoveryStates[row.state]||[row.state,''];status.append(node('span',label,'status '+tone));if(row.simulated)status.append(node('span','Simulação','status'));
  if(row.state==='active')status.append(node('p',`${row.sent+1}ª de ${Math.max(row.total_steps,row.sent+1)} mensagens: ${row.queued?'na fila, esperando a vez do número':date(row.due)}`,'status-reason'));
  else if(recoveryReasons[row.reason])status.append(node('p',(row.reason==='invalid_phone'||row.reason==='whatsapp_not_found')&&phoneHint(row.phone)||recoveryReasons[row.reason],'status-reason'));
  const detail=node('details',undefined,'timeline');detail.append(node('summary','Linha do tempo'));
  for(const item of row.log)detail.append(node('div',date(item.created)+' • '+(recoveryEvents[item.event]||item.event)+(['sent','simulated'].includes(item.event)?` (${parseInt(item.detail)||1}ª${messageStatus[item.status]?', '+messageStatus[item.status]:''})`:'')));
  status.append(detail);
  if(/^55\d{10,11}$/.test(row.phone)){const chat=node('a','Abrir conversa','button-link');chat.href='https://wa.me/'+row.phone;chat.target='_blank';chat.rel='noreferrer';actions.append(chat);}
  if(row.state==='active')actions.append(button('Parar','secondary',event=>stopRecovery(row,false,event.currentTarget)));
  if(row.state!=='opted_out')actions.append(button('Não contatar mais','link-button danger',event=>stopRecovery(row,true,event.currentTarget)));
  tr.append(person,product,status,node('td',date(row.created)),actions);return tr;
 }));
 $('#recovery-empty').hidden=!!rows.length;$('#recovery-count').textContent=total+(total===1?' pessoa':' pessoas')+' nos últimos 30 dias';
 $('#recovery-prev').disabled=recoveryPage<=1;$('#recovery-next').disabled=recoveryPage*50>=total;
}
async function stopRecovery(row,optOut,trigger){
 if(optOut&&!confirm(`${row.name||'Esta pessoa'} não vai mais receber mensagens de recuperação. Confirmar?`))return;
 trigger.disabled=true;
 try{await postJson('/admin/recovery/stop','stop-recovery',{id:row.id,optOut},'Não foi possível parar.');await loadRecovery();}catch(error){trigger.disabled=false;setRecoveryNote(error.message,'error');}
}
for(const id of ['#recovery-state','#recovery-product'])$(id).addEventListener('change',()=>{recoveryPage=1;loadRecovery();});
$('#recovery-prev').addEventListener('click',()=>{recoveryPage--;loadRecovery();});$('#recovery-next').addEventListener('click',()=>{recoveryPage++;loadRecovery();});

// ---------- Proteção ----------
function renderRecoveryForm(){
 const {settings,shapes}=recoveryData,form=$('#recovery-form').elements;
 for(const [name,from,to] of [['startHour',7,17],['endHour',11,21]]){form[name].replaceChildren();for(let hour=from;hour<=to;hour++)form[name].add(new Option(hour+'h',hour));form[name].value=settings[name];}
 for(const name of ['dailyMax','minGap','maxGap'])form[name].value=settings[name];form.sunday.checked=settings.sunday;
 const log=$('#recovery-shapes');log.replaceChildren();if(!shapes.length)log.append(node('p','Nenhum. Se um aviso novo chegar em formato diferente, os nomes dos campos aparecem aqui, sem os dados do cliente.','field-help'));
 for(const shape of shapes)log.append(node('p',`${shape.name} • ${shape.event||'sem nome de evento'} • ${date(shape.at)}`),node('code',(shape.fields||[]).join(', ')));
}
function settingsPayload(){const form=$('#recovery-form').elements;return {startHour:Number(form.startHour.value),endHour:Number(form.endHour.value),sunday:form.sunday.checked,dailyMax:Number(form.dailyMax.value),minGap:Number(form.minGap.value),maxGap:Number(form.maxGap.value)};}
$('#recovery-form').addEventListener('input',()=>{$('#recovery-form').dataset.dirty='1';$('#recovery-notice').textContent='';});
$('#recovery-form').addEventListener('submit',async event=>{event.preventDefault();$('#recovery-save').disabled=true;try{await postJson('/admin/recovery','save-recovery',{...settingsPayload(),mode:recoveryData.settings.mode},'Não foi possível salvar.');delete $('#recovery-form').dataset.dirty;await loadRecovery();$('#recovery-notice').textContent='Salvo.';}catch(error){$('#recovery-notice').textContent=error.message;}finally{$('#recovery-save').disabled=false;}});

function showRecoveryTab(name){for(const panel of document.querySelectorAll('[data-recovery-panel]'))panel.hidden=panel.dataset.recoveryPanel!==name;for(const tab of document.querySelectorAll('[data-recovery-tab]'))tab.setAttribute('aria-pressed',String(tab.dataset.recoveryTab===name));}
for(const tab of document.querySelectorAll('[data-recovery-tab]'))tab.addEventListener('click',()=>showRecoveryTab(tab.dataset.recoveryTab));
for(const option of document.querySelectorAll('[data-recovery-mode]'))option.addEventListener('click',async()=>{
 const mode=option.dataset.recoveryMode;if(!recoveryData||mode===recoveryData.settings.mode)return;
 if(mode==='live'&&!confirm('As mensagens vão sair de verdade para quem gerar Pix ou sair do checkout a partir de agora. Já desligou a recuperação automática da Wiven e da Wiapy? Senão o cliente recebe em dobro.'))return;
 try{await postJson('/admin/recovery','save-recovery',{mode},'Não foi possível trocar o modo.');await loadRecovery();}catch(error){setRecoveryNote(error.message,'error');}
});
setInterval(()=>{if(!document.hidden&&!$('#view-recovery').hidden&&!$('#recovery-dialog').open&&!document.querySelector('#recovery-rows details[open]'))loadRecovery();},30000);
