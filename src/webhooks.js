const text=(value,max=200)=>String(value??'').trim().slice(0,max);

// Converte formatos de checkout reconhecidos para um contrato interno estável.
// Novos adaptadores podem ser adicionados sem alterar produtos, mensagens ou envios.
export function normalizeWebhookPayload(payload){
 if(!payload||typeof payload!=='object')return null;
 if(payload.event==='TRANSACTION_PAID'&&payload.transaction&&payload.client&&Array.isArray(payload.orderItems)){
  const paymentId=text(payload.orderId||payload.transaction.id,100),offerCode=text(payload.offerCode,160);
  const items=payload.orderItems.map(item=>({id:text(item?.product?.id,160),name:text(item?.product?.name,160)}));
  if(!paymentId||!offerCode||!items.length||items.some(item=>!item.id))return null;
  const status=text(payload.transaction.status,40).toUpperCase();
  return {format:'wiven_standard_v1',eventId:text(payload.transaction.id,100)||paymentId,paymentId,status,paid:status==='COMPLETED',customer:{name:text(payload.client.name),email:text(payload.client.email,254),phone:text(payload.client.phone,80)},offerCode,items,productIds:[offerCode,...items.map(item=>item.id)],raw:payload};
 }
 if(payload.payment&&payload.customer&&(Array.isArray(payload.products)||Array.isArray(payload.checkout?.orderbump))){
  const paymentId=text(payload.payment.id,100);
  const status=text(payload.payment.status,40).toLowerCase();
  const items=[...(payload.products||[]),...(payload.checkout?.orderbump||[])].map(item=>({id:text(item?.id,160),name:text(item?.title||item?.name,160)})).filter(item=>item.id);
  const productIds=items.map(item=>item.id);
  if(!paymentId)return null;
  return {format:'checkout_v1',eventId:paymentId,paymentId,status,paid:status==='paid',customer:{name:text(payload.customer.name),email:text(payload.customer.email,254),phone:text(payload.customer.mobile_phone||payload.customer.phone,80)},items,productIds,raw:payload};
 }
 const transactionId=text(payload.transaction_id,100),sellfluxProductIds=[text(payload.product_id,160),text(payload.offer_id,160),...(Array.isArray(payload.itens)?payload.itens.map(item=>text(item?.id||item?.product_id,160)):[])].filter(Boolean);
 if(transactionId&&(payload.phone||payload.email||payload.name)&&sellfluxProductIds.length){
  const status=text(payload.status,40).toLowerCase();const paid=['compra-realizada','paid','approved','aprovado','pago'].includes(status);
  return {format:'sellflux_v1',eventId:transactionId,paymentId:transactionId,status,paid,customer:{name:text(payload.name),email:text(payload.email,254),phone:text(payload.phone,80)},productIds:[...new Set(sellfluxProductIds)],raw:payload};
 }
 return null;
}

export function canonicalSalePayload(event){
 if(!event)return null;
 return {payment:{id:event.paymentId,status:event.paid?'paid':event.status},customer:{name:event.customer.name,email:event.customer.email,mobile_phone:event.customer.phone},products:event.productIds.map(id=>({id})),checkout:{orderbump:[]}};
}
