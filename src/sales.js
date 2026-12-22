import {sale} from './core.js';
import {canonicalSalePayload} from './webhooks.js';

// Transforma uma venda paga em registros de entrega. Nenhuma venda paga pode sumir:
// o que não for reconhecido vira um registro (ou uma pendência) visível no relatório.

const list=value=>{try{const parsed=JSON.parse(value||'[]');return Array.isArray(parsed)?parsed:[];}catch{return [];}};
const storedEvent=({raw,...event})=>JSON.stringify(event);

export function resolveSale(st,integrationKey,event){
 const named=ids=>[...new Set(ids)].map(id=>({id,name:event.items?.find(item=>item.id===id)?.name||''}));
 if(event.format==='wiven_standard_v1'){
  const result=st.resolveStandardOrder(integrationKey,event);
  // Sem a oferta principal, o nome do produto vem do primeiro item do pedido.
  const pending=named(result.unmapped).map(item=>item.id===event.offerCode?{...item,name:event.items[0]?.name||''}:item);
  return {matched:result.matched,missing:[],pending};
 }
 const {matched,missing}=st.resolveIntegrationProducts(integrationKey,event.productIds);
 // SellFlux envia vários IDs para o mesmo item, portanto um ID sobrando não é uma pendência.
 const partial=event.format==='checkout_v1'||!matched.length;
 return {matched,missing,pending:partial?named(st.unmappedIds(integrationKey,event.productIds)):[]};
}

export function buildSaleRows(st,integration,event,{paused=false}={}){
 const base=integration.legacyPath?event.paymentId:`${integration.key}:${event.paymentId}`;
 const {matched,missing,pending}=resolveSale(st,integration.key,event);
 const canonical=canonicalSalePayload(event);
 const extra={event_data:storedEvent(event),pending_items:JSON.stringify(pending)};
 if(!matched.some(product=>product.deliveryMode!=='deferred')){
  const labels=[...matched.map(product=>product.name),...pending.map(item=>item.name||item.id)];
  return [{
   ...contact(canonical),...extra,
   id:base,payment_id:event.paymentId,integration_key:integration.key,connection_key:'',kind:'catalog',
   product_keys:JSON.stringify(matched.map(product=>product.key)),
   access_label:labels.join(' + ')||'Produto não informado',
   message_text:null,error:matched.length?'missing_required_product':'product_not_mapped'
  }];
 }
 const groups=st.deliveryGroups(matched);
 const error=paused?'integration_paused':missing.length?'missing_required_product':null;
 return groups.map((group,index)=>({
  ...sale(canonical,group.products,error,{
   id:groups.length>1?`${base}:${group.connection.key}`:base,
   connectionKey:group.connection.key,integrationKey:integration.key
  }),
  ...(index===0?extra:{})
 }));
}

function contact(canonical){
 const placeholder={key:'x',name:'x',template:'x',autoWrapper:false};
 const {phone,raw_phone,name,email}=sale({...canonical,payment:{...canonical.payment,status:'paid'}},[placeholder]);
 return {phone,raw_phone,name,email};
}

// Entrega o que ficou pendente depois que o produto foi cadastrado ou vinculado.
export function reprocessSale(st,id,expectedUpdated){
 const row=st.get(id);
 if(!row)throw Error('not_found');
 if(row.updated!==expectedUpdated)throw Error('state_changed');
 const integration=st.integration(row.integration_key);
 if(!row.event_data||!integration)throw Error('not_reprocessable');
 const event=JSON.parse(row.event_data);

 if(!row.message_text){
  if(row.state!=='failed')throw Error('state_changed');
  const rows=buildSaleRows(st,integration,event);
  if(!rows[0].message_text)throw Error('still_unmapped');
  st.replaceDelivery(row,rows);
  return {queued:rows.filter(item=>!item.error).length};
 }

 if(!list(row.pending_items).length)throw Error('not_reprocessable');
 const {matched,pending}=resolveSale(st,integration.key,event);
 const done=st.deliveredKeys(row.integration_key,row.payment_id);
 const fresh=matched.filter(product=>!done.has(product.key));
 if(!fresh.length)throw Error('still_unmapped');
 const immediate=fresh.filter(product=>product.deliveryMode!=='deferred');
 const groups=immediate.length?st.deliveryGroups(immediate):[];
 const rows=groups.map((group,index)=>sale(canonicalSalePayload(event),group.products,null,{
  id:`${row.id}:extra:${Date.now()}${index||''}`,connectionKey:group.connection.key,integrationKey:integration.key
 }));
 const deferred=fresh.filter(product=>product.deliveryMode==='deferred');
 st.completePending(row,rows,deferred,JSON.stringify(pending));
 return {queued:rows.filter(item=>!item.error).length};
}
