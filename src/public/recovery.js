// Aba Recuperação: quem não concluiu a compra e as regras das mensagens.
let recoveryData=null,recoveryPage=1,recoveryState='';
const RECOVERY_VARIABLES=[['primeiro_nome','Primeiro nome'],['nome_produto','Produto'],['link','Link']];
const RECOVERY_SAMPLE={primeiro_nome:'Marcos',nome_cliente:'Marcos Exemplo',nome_produto:'Calculadora da Carne',link:'https://checkout.exemplo.com/produto',codigo_pix:'00020126…'};
const recoveryStates={active:['Aguardando','waiting'],sending:['Enviando','waiting'],replied:['Respondeu','good'],recovered:['Comprou depois da mensagem','good'],paid:['Pagou sozinho','good'],finished:['Terminou sem compra',''],opted_out:['Não quer contato','bad'],stopped:['Parada',''],failed:['Não enviada','bad']};
const recoveryReasons={invalid_phone:'Telefone inválido.',whatsapp_not_found:'O telefone não tem WhatsApp.',missing_link:'Falta o link do checkout deste produto. Preencha em “Mensagens e regras”.',manual:'Parada por você.',mode_changed:'Encerrada quando o modo foi trocado.',stale:'Passou da hora de enviar.',product_disabled:'Produto desligado da recuperação.',restart_during_send:'O serviço reiniciou durante o envio.'};
const recoveryEvents={received:'Aviso recebido',updated:'Gerou outro Pix',sent:'Mensagem enviada',simulated:'Mensagem simulada',replied:'Respondeu',recovered:'Comprou depois da mensagem',paid:'Pagou sozinho',finished:'Sequência terminada',opted_out:'Pediu para não receber',stopped:'Parada',failed:'Não enviada'};
const modeNotes={off:'Desligada: nada é registrado nem enviado.',simulation:'Simulação: o painel mostra quem receberia e quando, mas nenhuma mensagem sai.',live:'Ligada: as mensagens saem de verdade pelo seu WhatsApp.'};

async function loadRecovery(){
 try{
  const response=await fetch('/admin/recovery?'+new URLSearchParams({state:recoveryState,page:recoveryPage}));if(!response.ok)throw Error();
  recoveryData=await response.json();renderRecoveryMode();renderRecoverySummary();renderRecoveryRows();
  if(!$('#recovery-form').dataset.dirty)renderRecoveryForm();
 }catch{setRecoveryNote('Não foi possível carregar a recuperação.','error');}
}
function setRecoveryNote(message,state){$('#recovery-mode-note').textContent=message;$('#recovery-mode-note').dataset.mode=state;}
function renderRecoveryMode(){
 const {mode}=recoveryData;setRecoveryNote(modeNotes[mode],mode);
 for(const option of document.querySelectorAll('[data-recovery-mode]'))option.setAttribute('aria-pressed',String(option.dataset.recoveryMode===mode));
}
function renderRecoverySummary(){
 const {indicators}=recoveryData,box=$('#recovery-summary');box.replaceChildren();
 for(const [label,value,state,symbol,hint] of [['Não concluíram',indicators.received,'','▤','Últimos 30 dias'],['Receberam mensagem',indicators.contacted,'','✓','Pessoas, não mensagens'],['Responderam',indicators.replied,'replied','!','Continue pelo WhatsApp'],['Compraram depois',indicators.recovered,'recovered','★','Até 7 dias após a mensagem']]){
  const card=button('','card',()=>{recoveryState=state;recoveryPage=1;showRecoveryTab('people');loadRecovery();}),icon=node('span',symbol,'metric-icon');
  icon.setAttribute('aria-hidden','true');card.setAttribute('aria-pressed',String(!!state&&recoveryState===state));card.append(icon,node('span',label,'card-label'),node('strong',value.toLocaleString('pt-BR')),node('span',hint,'card-hint'));box.append(card);
 }
}
function renderRecoveryRows(){
 const {rows,total}=recoveryData;
 $('#recovery-rows').replaceChildren(...rows.map(row=>{
  const tr=node('tr'),person=node('td'),product=node('td'),status=node('td'),actions=node('td',undefined,'actions-cell');
  person.append(node('strong',row.name||'Nome não informado'),node('span',displayPhone(row.phone)||'Telefone não informado'),node('span',row.email||'','muted'));
  product.append(node('strong',row.product_name),node('span',(row.kind==='pix'?'Pix gerado':'Checkout abandonado')+' • '+row.integration_name,'delivery-via'));
  const [label,tone]=recoveryStates[row.state]||[row.state,''];status.append(node('span',label,'status '+tone));if(row.simulated)status.append(node('span','Simulação','status'));
  if(row.state==='active')status.append(node('p',(row.sent?`${row.sent} ${row.sent===1?'enviada':'enviadas'}. Próxima: `:'Primeira mensagem: ')+date(row.due),'status-reason'));
  else if(recoveryReasons[row.reason])status.append(node('p',(row.reason==='invalid_phone'||row.reason==='whatsapp_not_found')&&phoneHint(row.phone)||recoveryReasons[row.reason],'status-reason'));
  const detail=node('details',undefined,'timeline');detail.append(node('summary','Linha do tempo'));
  for(const item of row.log)detail.append(node('div',date(item.created)+' • '+(recoveryEvents[item.event]||item.event)+(['sent','simulated'].includes(item.event)?' '+item.detail.replace('uncertain','(sem confirmação)'):'')));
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

// ---------- Mensagens e regras ----------
function messageEditor(label,name,value){
 const box=node('div',undefined,'recovery-text'),left=node('div'),field=node('label',label),input=document.createElement('textarea'),chat=node('div',undefined,'chat'),bubble=node('div',undefined,'bubble');
 input.rows=10;input.maxLength=2000;input.dataset.recoveryText=name;input.value=value;
 const refresh=()=>whatsappText(bubble,input.value.replace(/{{\s*([a-z_]+)\s*}}/g,(all,key)=>RECOVERY_SAMPLE[key]||all));
 input.addEventListener('input',refresh);refresh();field.append(input);
 const chips=node('div',undefined,'variable-chips');chips.append(node('span','Inserir:'));
 for(const [key,title] of RECOVERY_VARIABLES)chips.append(button(title,'chip',()=>{input.focus();input.setRangeText(`{{${key}}}`,input.selectionStart,input.selectionEnd,'end');input.dispatchEvent(new Event('input',{bubbles:true}));}));
 left.append(field,chips);chat.append(bubble);box.append(left,chat);return box;
}
function renderRecoveryForm(){
 const {settings,products:items,connections:numbers,shapes}=recoveryData,form=$('#recovery-form').elements,box=$('#recovery-steps');box.replaceChildren();
 settings.steps.forEach((step,index)=>{
  const card=node('section',undefined,'product-step recovery-step'+(step.enabled?'':' off')),head=node('div',undefined,'recovery-step-head');head.append(node('h3',`${index+1}ª mensagem`));
  if(index){const toggle=node('label',undefined,'toggle-label'),input=document.createElement('input');input.type='checkbox';input.checked=step.enabled;input.dataset.stepEnabled=index;input.addEventListener('change',()=>card.classList.toggle('off',!input.checked));toggle.append(input,'Enviar esta mensagem');head.append(toggle);}
  const wait=node('label',undefined,'recovery-wait'),amount=document.createElement('input'),unit=document.createElement('select'),hours=step.waitMinutes%60===0;
  amount.type='number';amount.min=1;amount.value=hours?step.waitMinutes/60:step.waitMinutes;amount.dataset.stepWait=index;unit.dataset.stepUnit=index;unit.add(new Option('minutos','1'));unit.add(new Option('horas','60'));unit.value=hours?'60':'1';
  wait.append('Enviar',amount,unit,index?'depois da mensagem anterior':'depois do Pix gerado ou do checkout abandonado');card.append(head,wait);
  card.append(messageEditor(index?'Texto':'Texto para Pix gerado','text'+index,step.text));if(!index)card.append(messageEditor('Texto para checkout abandonado','cart',step.textCart));
  box.append(card);
 });
 for(const [name,from,to] of [['startHour',7,17],['endHour',11,21]]){form[name].replaceChildren();for(let hour=from;hour<=to;hour++)form[name].add(new Option(hour+'h',hour));form[name].value=settings[name];}
 form.connectionKey.replaceChildren(new Option('O mesmo que entrega cada produto (recomendado)',''));for(const connection of numbers)form.connectionKey.add(new Option(connection.name,connection.key));form.connectionKey.value=settings.connectionKey;
 const list=$('#recovery-products');list.replaceChildren();
 for(const item of items){const row=node('div',undefined,'recovery-product'),toggle=node('label',undefined,'toggle-label'),check=document.createElement('input'),url=document.createElement('input');row.dataset.key=item.key;check.type='checkbox';check.checked=item.enabled;url.type='url';url.placeholder='https://... link do checkout';url.value=item.checkoutUrl;url.setAttribute('aria-label','Link do checkout de '+item.name);toggle.append(check,item.name+(item.active?'':' (pausado)'));row.append(toggle,url);list.append(row);}
 const log=$('#recovery-shapes');log.replaceChildren();if(!shapes.length)log.append(node('p','Nenhum. Se um aviso novo chegar em formato diferente, os nomes dos campos aparecem aqui, sem os dados do cliente.','field-help'));
 for(const shape of shapes)log.append(node('p',`${shape.name} • ${shape.event||'sem nome de evento'} • ${date(shape.at)}`),node('code',(shape.fields||[]).join(', ')));
}
function recoveryPayload(mode){
 const form=$('#recovery-form').elements,read=(name,index)=>document.querySelector(`[data-step-${name}="${index}"]`),message=name=>document.querySelector(`[data-recovery-text="${name}"]`).value;
 return {mode,startHour:Number(form.startHour.value),endHour:Number(form.endHour.value),connectionKey:form.connectionKey.value,
  steps:[0,1,2].map(index=>({enabled:!index||read('enabled',index).checked,waitMinutes:Math.round(Number(read('wait',index).value)*Number(read('unit',index).value)),text:message('text'+index),...(index?{}:{textCart:message('cart')})})),
  products:[...document.querySelectorAll('.recovery-product')].map(row=>({key:row.dataset.key,enabled:row.querySelector('[type=checkbox]').checked,checkoutUrl:row.querySelector('[type=url]').value.trim()}))};
}
async function saveRecovery(mode){await postJson('/admin/recovery','save-recovery',recoveryPayload(mode),'Não foi possível salvar.');delete $('#recovery-form').dataset.dirty;await loadRecovery();}
function showRecoveryTab(name){$('#recovery-people').hidden=name!=='people';$('#recovery-form').hidden=name!=='settings';for(const tab of document.querySelectorAll('[data-recovery-tab]'))tab.setAttribute('aria-pressed',String(tab.dataset.recoveryTab===name));}
for(const tab of document.querySelectorAll('[data-recovery-tab]'))tab.addEventListener('click',()=>showRecoveryTab(tab.dataset.recoveryTab));
for(const option of document.querySelectorAll('[data-recovery-mode]'))option.addEventListener('click',async()=>{
 const mode=option.dataset.recoveryMode;if(!recoveryData||mode===recoveryData.mode)return;
 if(mode==='live'&&!confirm('As mensagens vão sair de verdade para quem gerar Pix ou abandonar o checkout a partir de agora. Já desligou a recuperação automática da Wiven e da Wiapy? Senão o cliente recebe em dobro.'))return;
 try{await saveRecovery(mode);}catch(error){setRecoveryNote(error.message,'error');}
});
$('#recovery-form').addEventListener('input',()=>{$('#recovery-form').dataset.dirty='1';$('#recovery-notice').textContent='';});
$('#recovery-form').addEventListener('submit',async event=>{event.preventDefault();$('#recovery-save').disabled=true;try{await saveRecovery(recoveryData.mode);$('#recovery-notice').textContent='Salvo.';}catch(error){$('#recovery-notice').textContent=error.message;}finally{$('#recovery-save').disabled=false;}});
$('#recovery-prev').addEventListener('click',()=>{recoveryPage--;loadRecovery();});$('#recovery-next').addEventListener('click',()=>{recoveryPage++;loadRecovery();});
setInterval(()=>{if(!document.hidden&&!$('#view-recovery').hidden&&!document.querySelector('#recovery-rows details[open]'))loadRecovery();},30000);
