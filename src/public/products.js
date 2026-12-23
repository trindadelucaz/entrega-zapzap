// Aba Produtos: catálogo agrupado por produto principal e editor com prévia ao vivo.
let editingProduct=null,productBusy=false,productDirty=false,previewTimer,productFilter='all',activePlan=0;
const VARIABLES=[['nome_cliente','Nome do cliente'],['email_cliente','E-mail'],['nome_produto','Nome do produto'],['link_acesso','Link de acesso'],['link_tutoriais','Link dos tutoriais'],['token_acesso','Token']];
const DEFAULT_TEMPLATE='📦 *{{nome_produto}}*\n\n🎥 *Tutoriais e primeiros passos:*\n{{link_tutoriais}}\n\n🔗 *Acessar:*\n{{link_acesso}}';
const productForm=$('#product-form');
const planCards=()=>[...document.querySelectorAll('.plan-editor')];
const planField=(card,name)=>card.querySelector(`[data-plan-field="${name}"]`);
const slug=value=>String(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,40);
const button=(text,cls,onClick)=>{const b=node('button',text,cls);b.type='button';b.addEventListener('click',onClick);return b;};

async function postJson(path,action,payload,fallback){
 const response=await fetch(path,{method:'POST',headers:{'content-type':'application/json','x-admin-action':action},body:JSON.stringify(payload)});
 const data=await response.json();
 if(!response.ok)throw Error(reasons[data.error]||fallback);
 return data;
}

async function loadProducts(){
 try{
  const response=await fetch('/admin/products');if(!response.ok)throw Error();
  const data=await response.json();
  products=data.rows;connections=data.connections||[];defaultConnectionKey=data.defaultKey||'';
  renderProducts();renderTestProducts();fillProductFilter();$('#products-notice').textContent='';
 }catch{$('#products-notice').textContent='Não foi possível carregar os produtos.';}
}

// ---------- Catálogo ----------
const missingLink=product=>{
 if(!product.links?.length)return 'Sem código de venda';
 const wiven=product.links.some(link=>link.planKey);
 const missing=wiven?(product.plans||[]).filter(plan=>!product.links.some(link=>link.planKey===plan.key)):[];
 return missing.length?'Plano sem código: '+missing.map(plan=>plan.name).join(', '):'';
};
function matchesFilter(product,term){
 if(product.hidden&&!$('#show-hidden-products').checked)return false;
 if(productFilter==='active'&&!product.active)return false;
 if(productFilter==='paused'&&product.active)return false;
 if(productFilter==='unlinked'&&!missingLink(product))return false;
 if(!term)return true;
 const text=[product.name,product.key,...(product.links||[]).map(link=>link.externalId)].join(' ').toLowerCase();
 return text.includes(term);
}
function renderProducts(){
 const list=$('#products-list'),term=$('#product-search').value.trim().toLowerCase();list.replaceChildren();
 const visible=new Set(products.filter(product=>matchesFilter(product,term)).map(product=>product.key));
 const mains=products.filter(product=>product.productType!=='addon'),keys=new Set(mains.map(product=>product.key));
 for(const main of mains){
  const addons=products.filter(product=>product.productType==='addon'&&product.requiresKey===main.key&&visible.has(product.key));
  if(!visible.has(main.key)&&!addons.length)continue;
  const group=node('article',undefined,'product-group');
  group.append(productRow(main));
  const box=node('div',undefined,'product-addons');
  if(addons.length)box.append(node('span','Complementos / order bumps','product-addons-title'));
  for(const addon of addons)box.append(productRow(addon,true));
  box.append(button('+ Adicionar complemento','link-button',()=>openProduct(null,{productType:'addon',requiresKey:main.key})));
  group.append(box);list.append(group);
 }
 const orphans=products.filter(product=>product.productType==='addon'&&!keys.has(product.requiresKey)&&visible.has(product.key));
 for(const product of orphans){const group=node('article',undefined,'product-group');group.append(productRow(product));list.append(group);}
 $('#products-empty').hidden=!!list.children.length;
 const shown=products.filter(product=>visible.has(product.key)).length;
 $('#products-count').textContent=shown===products.length?`${products.length} produtos`:`${shown} de ${products.length} produtos`;
}
function productRow(product,addon=false){
 const row=node('div',undefined,'product-row'+(addon?' addon':'')+(product.active?'':' paused'));
 const info=node('div',undefined,'product-info'),title=node(addon?'h4':'h3',product.name),tags=node('div',undefined,'product-links');
 info.append(title);
 for(const plan of product.plans||[])tags.append(node('span','Plano '+plan.name));
 if(product.deliveryMode==='deferred')tags.append(node('span','Só registra, não envia mensagem'));
 if(product.hidden)tags.append(node('span','Oculto'));
 for(const name of new Set((product.links||[]).map(link=>link.integrationName)))tags.append(node('span','Vendido na '+name,'tag-link'));
 const warning=missingLink(product);if(warning)tags.append(node('span',warning,'tag-warning'));
 info.append(tags);
 const via=node('div',undefined,'product-via'),connection=effectiveProductConnection(product);
 if(product.deliveryMode!=='deferred'&&!(addon&&!product.connectionKey))via.append(node('span','Enviado por'),node('strong',connection?.name||'Não configurado'));
 const state=node('div',undefined,'product-state'),label=node('span',product.active?'Ativo':'Pausado','product-state-label'),toggle=node('label',undefined,'product-switch'),input=document.createElement('input');
 input.type='checkbox';input.checked=product.active;input.setAttribute('role','switch');input.setAttribute('aria-label',(product.active?'Pausar ':'Ativar ')+product.name);
 input.addEventListener('change',()=>toggleProduct(product,input,label));
 toggle.append(input,node('span',undefined,'product-switch-track'));state.append(label,toggle);
 const actions=node('div',undefined,'product-row-actions');
 actions.append(button('Editar','secondary',()=>openProduct(product)));
 if(product.active&&product.deliveryMode!=='deferred')actions.append(button('Testar','secondary',()=>openTest(product)));
 const more=node('details',undefined,'more-menu'),menu=node('div');
 const summary=node('summary','⋯');summary.setAttribute('aria-label','Mais ações para '+product.name);
 menu.append(button('Duplicar','',()=>{more.open=false;openProduct(null,{...product,name:product.name+' (cópia)'});}),
  button(product.hidden?'Exibir no catálogo':'Ocultar do catálogo','',event=>setProductVisibility(product,!product.hidden,event.currentTarget)));
 more.append(summary,menu);actions.append(more);
 row.append(info,via,state,actions);return row;
}
document.addEventListener('click',event=>{for(const menu of document.querySelectorAll('.more-menu[open]'))if(!menu.contains(event.target))menu.open=false;});

async function toggleProduct(product,input,label){
 const active=input.checked;input.disabled=true;label.textContent=active?'Ativo':'Pausado';
 try{await postJson('/admin/products/toggle','toggle-product',{key:product.key,active,expectedUpdated:product.updated},'Não foi possível alterar o produto.');await loadProducts();$('#products-notice').textContent=active?'Produto ativado.':'Produto pausado. Novas vendas dele vão aparecer em “Não cadastrados”, sem envio.';}
 catch(error){input.checked=!active;label.textContent=input.checked?'Ativo':'Pausado';input.disabled=false;$('#products-notice').textContent=error.message;}
}
async function setProductVisibility(product,hidden,trigger){
 trigger.disabled=true;
 try{await postJson('/admin/products/visibility','set-product-visibility',{key:product.key,hidden,expectedUpdated:product.updated},'Não foi possível alterar a visibilidade.');await loadProducts();$('#products-notice').textContent=hidden?'Produto oculto. Ele continua '+(product.active?'ativo para entregas.':'pausado.'):'Produto exibido no catálogo.';}
 catch(error){trigger.disabled=false;$('#products-notice').textContent=error.message;}
}
for(const option of document.querySelectorAll('.catalog-filter'))option.addEventListener('click',()=>{productFilter=option.dataset.productFilter;for(const item of document.querySelectorAll('.catalog-filter'))item.setAttribute('aria-pressed',String(item===option));renderProducts();});
$('#show-hidden-products').addEventListener('change',renderProducts);
$('#product-search').addEventListener('input',renderProducts);

// ---------- Editor ----------
function variableChips(textarea){
 const box=node('div',undefined,'variable-chips');box.append(node('span','Inserir:'));
 for(const [key,label] of VARIABLES)box.append(button(label,'chip',()=>{textarea.focus();textarea.setRangeText(`{{${key}}}`,textarea.selectionStart,textarea.selectionEnd,'end');textarea.dispatchEvent(new Event('input',{bubbles:true}));}));
 return box;
}
productForm.elements.template.closest('label').after(variableChips(productForm.elements.template));

function addPlanEditor(plan={}){
 const card=node('fieldset',undefined,'plan-editor form-grid');
 for(const [label,key,kind] of [['Nome do plano','name','text'],['Código interno','key','text'],['Link de acesso','accessUrl','url'],['Link dos tutoriais (opcional)','tutorialUrl','url'],['Token ou instrução (opcional)','accessToken','text'],['Mensagem deste plano','template','textarea']]){
  const field=node('label',label),input=document.createElement(kind==='textarea'?'textarea':'input');
  if(kind!=='textarea')input.type=kind;input.dataset.planField=key;input.value=plan[key]||'';input.required=['name','key','template'].includes(key);
  if(key==='key'){input.pattern='[a-z0-9][a-z0-9_\\-]{1,39}';input.placeholder='basico';}
  if(kind==='url')input.placeholder='https://...';
  if(key==='template'){input.rows=11;input.maxLength=4000;}
  if(['accessToken','template'].includes(key))field.className='full';
  field.append(input);card.append(field);
  if(key==='template')card.append(variableChips(input));
 }
 const name=planField(card,'name'),code=planField(card,'key');
 if(!plan.key)name.addEventListener('input',()=>{if(!code.dataset.edited)code.value=slug(name.value);});
 code.addEventListener('input',()=>{code.dataset.edited='1';});
 card.append(button('Remover este plano','link-button danger',()=>{if(!confirm('Remover o plano “'+(name.value||'sem nome')+'”?'))return;card.remove();productDirty=true;selectPlan(0);updateDeliveryFields();}));
 $('#product-plans').append(card);
}
function selectPlan(index){
 const cards=planCards();activePlan=Math.max(0,Math.min(index,cards.length-1));
 cards.forEach((card,position)=>{card.hidden=position!==activePlan;});renderPlanTabs();updatePreview();
}
function renderPlanTabs(){
 const box=$('#plan-tabs');box.replaceChildren();
 planCards().forEach((card,index)=>{const tab=button(planField(card,'name').value.trim()||`Plano ${index+1}`,'plan-tab',()=>selectPlan(index));tab.setAttribute('aria-pressed',String(index===activePlan));box.append(tab);});
 box.append(button(planCards().length?'+ Plano':'+ Dividir em planos (básico, completo…)','link-button',()=>{
  // O primeiro plano herda a mensagem que já existe, para não recomeçar do zero.
  const base=productForm.elements,first=!planCards().length;
  addPlanEditor(first?{accessUrl:base.accessUrl.value,tutorialUrl:base.tutorialUrl.value,accessToken:base.accessToken.value,template:base.template.value}:{template:DEFAULT_TEMPLATE});
  productDirty=true;selectPlan(planCards().length-1);updateDeliveryFields();planField(planCards()[activePlan],'name').focus();
 }));
}
function fillConnectionSelect(value){
 const addon=productForm.elements.productType.value==='addon',select=productForm.elements.connectionKey;select.replaceChildren();
 if(addon)select.append(new Option('Mesmo WhatsApp do produto principal',''));
 for(const connection of connections.filter(item=>item.purpose!=='recovery'))select.append(new Option(connection.name+(connection.phone?' • '+displayPhone(connection.phone):''),connection.key));
 select.required=!addon&&connections.length>0;select.value=value!==undefined?value:(addon?'':defaultConnectionKey);
 if(!select.value&&!addon&&connections.length)select.value=connections[0].key;
}
function updateDeliveryFields(){
 const form=productForm.elements,addon=form.productType.value==='addon',deferred=addon&&form.deliveryMode.value==='deferred',hasPlans=planCards().length>0;
 $('#requires-field').hidden=!addon;$('#delivery-mode-field').hidden=!addon;form.requiresKey.required=addon;
 $('#product-plans-section').hidden=addon;$('#product-plans').hidden=addon||!hasPlans;
 $('#product-base-fields').hidden=hasPlans||deferred;form.template.required=!hasPlans&&!deferred;
 $('#product-wrapper-field').hidden=deferred;
 renderPlanTabs();if($('#product-dialog').open)productSteps.render();updatePreview();
}
function productPayload(){
 const form=productForm.elements,addon=form.productType.value==='addon';
 const plans=addon?[]:planCards().map(card=>Object.fromEntries([...card.querySelectorAll('[data-plan-field]')].map(input=>[input.dataset.planField,input.value.trim()])));
 return {key:form.key.value.trim(),name:form.name.value.trim(),externalIds:editingProduct?.externalIds||[],accessUrl:form.accessUrl.value.trim(),tutorialUrl:form.tutorialUrl.value.trim(),accessToken:form.accessToken.value.trim(),template:form.template.value,plans,position:Number(form.position.value)||100,active:form.active.checked,autoWrapper:form.autoWrapper.checked,productType:addon?'addon':'primary',deliveryMode:addon&&form.deliveryMode.value==='deferred'?'deferred':'immediate',requiresKey:addon?form.requiresKey.value:'',connectionKey:form.connectionKey.value,...(editingProduct?{expectedUpdated:editingProduct.updated}:{})};
}
function renderProductLinks(){
 const box=$('#product-sales-links'),links=editingProduct?.links||[];box.replaceChildren();
 if(!editingProduct){box.append(node('p','Salve o produto primeiro. Em seguida o painel abre a integração para você colar o código de venda.','field-help'));return;}
 for(const link of links){const plan=editingProduct.plans?.find(item=>item.key===link.planKey),row=node('div',undefined,'sales-link');row.append(node('strong',link.integrationName+(plan?' • '+plan.name:'')),node('code',link.externalId));box.append(row);}
 if(!links.length)box.append(node('p','Este produto ainda não tem código de venda: as compras dele não serão reconhecidas.','inline-warning'));
 const actions=node('div',undefined,'sales-link-actions');
 for(const integration of integrations)actions.append(button((links.some(link=>link.integrationKey===integration.key)?'Editar códigos na ':'Vincular na ')+integration.name,'secondary',()=>{if(!confirmDiscard())return;const key=editingProduct.key;closeProduct();openIntegrationFor(integration.key,key);}));
 box.append(actions);
}
async function openProduct(product,preset){
 if(!integrations.length)await loadIntegrations();
 editingProduct=product||null;const form=productForm.elements,source=product||preset||{};productForm.reset();
 $('#product-title').textContent=product?product.name:'Novo produto';
 form.requiresKey.replaceChildren(new Option('Selecione o produto principal',''));
 for(const candidate of products.filter(item=>item.productType==='primary'&&item.key!==product?.key))form.requiresKey.append(new Option(candidate.name,candidate.key));
 for(const key of ['name','accessUrl','tutorialUrl','accessToken'])form[key].value=source[key]||'';
 form.template.value=source.template||(source.deliveryMode==='deferred'?'':DEFAULT_TEMPLATE);form.position.value=source.position??100;
 form.key.value=product?product.key:slug(source.name||'');form.key.readOnly=!!product;delete form.key.dataset.edited;
 form.active.checked=product?product.active:true;form.autoWrapper.checked=!!source.autoWrapper;
 form.productType.value=source.productType||'primary';form.deliveryMode.value=source.deliveryMode||'immediate';form.requiresKey.value=source.requiresKey||'';
 $('#product-plans').replaceChildren();for(const plan of source.plans||[])addPlanEditor(plan);
 fillConnectionSelect(source.connectionKey);$('#product-advanced').open=false;$('#product-notice').textContent='';
 selectPlan(0);updateDeliveryFields();renderProductLinks();productDirty=false;productSteps.start(!product);$('#product-dialog').showModal();
}
const confirmDiscard=()=>!productDirty||confirm('Há alterações não salvas neste produto. Descartar?');
const closeProduct=()=>{productDirty=false;$('#product-dialog').close();};

// Renderiza a formatação do WhatsApp (*negrito*, _itálico_, ~riscado~ e links) sem usar HTML.
function whatsappText(target,text){
 target.replaceChildren();
 for(const part of text.split(/(\*[^*\n]+\*|_[^_\n]+_(?![\w/])|~[^~\n]+~|https?:\/\/\S+)/)){
  const style=/^https?:/.test(part)?'u':/^\*.+\*$/.test(part)?'strong':/^_.+_$/.test(part)?'em':/^~.+~$/.test(part)?'s':'';
  target.append(style?node(style,style==='u'?part:part.slice(1,-1)):part);
 }
}
function updatePreview(){
 clearTimeout(previewTimer);
 previewTimer=setTimeout(async()=>{
  const target=$('#product-preview'),product=productPayload(),plan=product.plans[activePlan];
  $('#product-preview-title').textContent=product.deliveryMode==='deferred'?'Sem mensagem':plan?'Prévia do plano '+(plan.name||activePlan+1):'Prévia da mensagem';
  if(product.deliveryMode==='deferred'){target.textContent='A compra fica registrada no relatório, mas nenhum texto é enviado.';return;}
  try{const data=await postJson('/admin/products/preview','preview-product',plan?{...product,...plan,name:product.name+' — '+(plan.name||'Plano')}:product,'');whatsappText(target,data.text);}
  catch{target.textContent='Preencha a mensagem para visualizar.';}
 },180);
}
productForm.addEventListener('input',event=>{
 productDirty=true;const form=productForm.elements;
 if(event.target===form.key)form.key.dataset.edited='1';
 if(event.target===form.name&&!editingProduct&&!form.key.dataset.edited)form.key.value=slug(form.name.value);
 if(event.target.dataset.planField==='name')renderPlanTabs();
 updatePreview();
});
productForm.elements.productType.addEventListener('change',()=>{fillConnectionSelect();updateDeliveryFields();});
productForm.elements.deliveryMode.addEventListener('change',updateDeliveryFields);
const productSteps=createSteps(productForm,{nav:$('#product-steps'),back:$('#product-back'),next:$('#product-next'),save:$('#product-save'),
 steps:[{title:'Produto',elements:[$('#product-basic-step')]},{title:'Mensagem',elements:[$('#product-message-step')],skip:()=>productForm.elements.productType.value==='addon'&&productForm.elements.deliveryMode.value==='deferred',check:invalidPlan},{title:'Onde é vendido',elements:[$('#product-sales-step')]}],
 onShow:index=>{productForm.classList.toggle('with-preview',index===1);if(index===1)updatePreview();}});
// Um campo vazio pode estar em um plano que não é o que está aberto.
function invalidPlan(){
 if(productForm.elements.productType.value==='addon')return '';
 const index=planCards().findIndex(card=>[...card.querySelectorAll('input,textarea')].some(input=>!input.checkValidity()));if(index<0)return '';
 selectPlan(index);return 'Complete os campos do plano “'+(planField(planCards()[index],'name').value||index+1)+'”.';
}
productForm.addEventListener('submit',async event=>{
 event.preventDefault();if(productBusy||!productSteps.validate())return;
 productBusy=true;$('#product-save').disabled=true;$('#product-notice').textContent='';
 try{
  const payload=productPayload();
  if(!editingProduct&&products.some(product=>product.key===payload.key))throw Error('Já existe um produto com este código interno. Altere em “Opções avançadas”.');
  const created=!editingProduct,{product}=await postJson('/admin/products','save-product',payload,'Não foi possível salvar o produto.');
  closeProduct();await loadProducts();$('#products-notice').textContent='Produto salvo.';
  if(created&&integrations.length===1)openIntegrationFor(integrations[0].key,product.key);
  else if(created&&integrations.length)openProduct(products.find(item=>item.key===product.key)).then(()=>productSteps.show(2));
 }catch(error){$('#product-notice').textContent=error.message;}finally{productBusy=false;$('#product-save').disabled=false;}
});
$('#new-product').addEventListener('click',()=>openProduct());
for(const id of ['#product-cancel','#product-close'])$(id).addEventListener('click',()=>{if(!productBusy&&confirmDiscard())closeProduct();});
$('#product-dialog').addEventListener('cancel',event=>{if(productBusy||!confirmDiscard())event.preventDefault();else productDirty=false;});
window.addEventListener('beforeunload',event=>{if(productDirty&&$('#product-dialog').open)event.preventDefault();});
loadProducts();
