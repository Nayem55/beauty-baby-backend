import { all, get, put, settings, transaction, audit, getIdempotency, putIdempotency } from './db.js';
import { fail } from './validation.js';
import { randomBytes, createHash } from 'node:crypto';
export const round=n=>Math.round((n+Number.EPSILON)*100)/100;
// Gift box: the first active rule in the "bundles" collection. A bag qualifies when it holds at least
// pickCount gift-box toys (products with giftEligible, within maxItemPrice). The box takes the dearest
// eligible toys so the customer gets the biggest saving. One box per order.
export const activeBundle=()=>all('bundles').filter(b=>b.active).sort((a,b)=>String(a.createdAt||'').localeCompare(String(b.createdAt||'')))[0]||null;
export function giftBox(rule,items){
 const none={available:Boolean(rule),qualifies:false,eligible:0,pickCount:rule?.pickCount||0,discount:0,freeWrap:Boolean(rule?.freeGiftWrap)};
 if(!rule)return none;
 const units=items.filter(i=>get('products',i.productId)?.giftEligible&&i.price>0&&(!rule.maxItemPrice||i.price<=rule.maxItemPrice)).flatMap(i=>Array.from({length:i.quantity},()=>i.price)).sort((a,b)=>b-a);
 if(units.length<rule.pickCount)return {...none,eligible:units.length};
 const sum=units.slice(0,rule.pickCount).reduce((s,p)=>s+p,0);
 const discount=rule.discountType==='percent'?Math.floor(sum*Math.min(rule.discountValue,100)/100):rule.discountType==='fixed'?Math.min(Math.floor(rule.discountValue),sum):0;
 return {...none,qualifies:true,eligible:units.length,discount};
}
export function quote(input) {
 const combined=new Map();
 for(const item of input.items) { const key=item.productId+':'+item.variantId+':'+item.selectedImage; const prev=combined.get(key); combined.set(key,{...item,quantity:item.quantity+(prev?.quantity||0)}); }
 const items=[...combined.values()].map(item=>{
  const p=get('products',item.productId); if(!p?.active)fail('An item in your bag is no longer available.');
  const v=p.variants.find(v=>v.id===item.variantId);
  if(p.variants.length&&!v)fail(`Please choose an option for ${p.name}.`);
  if(!p.variants.length&&item.variantId)fail(`The selected option for ${p.name} is unavailable.`);
  if(item.quantity>99||item.quantity>(v?.stock??p.stock))fail(`Only ${v?.stock??p.stock} of ${p.name}${v?' — '+v.name:''} are available.`,409);
  const image=item.selectedImage||p.images[0]||''; if(image&&!p.images.includes(image))fail(`The selected image for ${p.name} is unavailable.`); return {...item,name:p.name,variantName:v?.name||'',sku:v?.sku||p.sku,price:v?.price??p.price,image,type:p.type};
 });
 const subtotal=round(items.reduce((s,i)=>s+i.price*i.quantity,0)); let discount=0,coupon=null;
 if(input.couponCode){coupon=all('coupons').find(c=>c.code===input.couponCode.toUpperCase().trim()&&c.active);if(!coupon || (coupon.expiresAt&&Date.parse(coupon.expiresAt)<Date.now()) || (coupon.usageLimit && (coupon.usedCount||0)>=coupon.usageLimit))fail('This coupon is invalid, expired or fully redeemed.');if(subtotal<coupon.minOrder)fail(`This coupon requires a subtotal of ৳${coupon.minOrder}.`);discount=coupon.type==='percent'?subtotal*coupon.value/100:coupon.value;if(coupon.maxDiscount)discount=Math.min(discount,coupon.maxDiscount);discount=round(Math.min(discount,subtotal));}
 const s=settings(); const shipping=s.freeShippingMin>0&&subtotal-discount>=s.freeShippingMin?0:input.zone==='dhaka'?s.insideDhaka:s.outsideDhaka;
 const bundle=giftBox(activeBundle(),items);
 const boxApplied=Boolean(input.giftBox&&bundle.qualifies);
 const bundleDiscount=boxApplied?round(Math.min(bundle.discount,subtotal-discount)):0;
 const giftWrap=Boolean(input.giftWrap||boxApplied);
 const giftWrapFee=giftWrap&&!(boxApplied&&bundle.freeWrap)?round(Number(s.giftWrapFee??50)):0;
 return {items,subtotal,discount,bundleDiscount,giftBox:boxApplied,giftWrap,giftWrapFee,shipping,total:round(subtotal-discount-bundleDiscount+giftWrapFee+shipping),couponCode:coupon?.code||'',couponId:coupon?.id||'',zone:input.zone,bundle};
}
export function createOrder(input,user,key) {
 return transaction(()=>{
 const fingerprint=createHash('sha256').update(JSON.stringify({input,userId:user?.id||null})).digest('hex');
 const previous=getIdempotency(key);
 if(previous){if(previous.fingerprint!==fingerprint)fail('This checkout request has changed. Please submit again.',409);return get('orders',previous.orderId);}
 const s=settings(); if(!s[input.paymentMethod+'Enabled'])fail('This payment method is not available.');
 if(input.paymentMethod!=='cod'){if(!/^[a-zA-Z0-9]{6,40}$/.test(input.transactionId)||!/^(?:\+?88)?01[3-9]\d{8}$/.test(input.senderPhone))fail('Enter your transaction ID and a valid sender mobile number.');if(all('orders').some(o=>o.paymentMethod===input.paymentMethod&&o.transactionId.toUpperCase()===input.transactionId.toUpperCase()))fail('This payment transaction has already been submitted.',409);}
 const {bundle,...q}=quote(input);
 for(const item of q.items){const p=get('products',item.productId);if(item.variantId)p.variants=p.variants.map(v=>v.id===item.variantId?{...v,stock:v.stock-item.quantity}:v);else p.stock-=item.quantity;put('products',p);}
 if(q.couponId){const c=get('coupons',q.couponId);put('coupons',{...c,usedCount:(c.usedCount||0)+1});}
 const order=put('orders',{...q,reference:'BB-'+randomBytes(5).toString('hex').toUpperCase(),customer:input.customer,userId:user?.id||null,paymentMethod:input.paymentMethod,transactionId:input.transactionId,senderPhone:input.senderPhone,giftNote:q.giftWrap?input.giftNote:'',paymentStatus:input.paymentMethod==='cod'?'unpaid':'pending_verification',status:'pending',trackingNumber:'',courier:'',adminNotes:'',history:[{status:'pending',at:new Date().toISOString(),note:'Order placed'}]});
 putIdempotency(key,fingerprint,order.id);
 audit(user,'order.created',order.reference);return order;
 });
}
const transitions={pending:['confirmed','cancelled'],confirmed:['processing','cancelled'],processing:['shipped','cancelled'],shipped:['delivered','returned'],delivered:['returned'],cancelled:[],returned:[]};
export function updateOrder(order,changes,user){return transaction(()=>{
 if(changes.status!==order.status){if(!transitions[order.status]?.includes(changes.status))fail(`Cannot move an order from ${order.status} to ${changes.status}.`);if(['confirmed','processing','shipped'].includes(changes.status)&&order.paymentMethod!=='cod'&&changes.paymentStatus!=='paid')fail('Verify the mobile payment before confirming this order.');
 if(['cancelled','returned'].includes(changes.status)&&!order.stockRestored){for(const i of order.items){const p=get('products',i.productId);if(!p)continue;if(i.variantId){const v=p.variants.find(v=>v.id===i.variantId);if(v)v.stock+=i.quantity;}else p.stock+=i.quantity;put('products',p);}order.stockRestored=true;}
 order.history.push({status:changes.status,at:new Date().toISOString(),note:'Updated by '+user.name});}
 if(changes.paymentStatus!==order.paymentStatus)order.history.push({status:changes.status,at:new Date().toISOString(),note:`Payment ${changes.paymentStatus} — ${user.name}`});
 const updated=put('orders',{...order,...changes});audit(user,'order.updated',`${order.reference}: ${updated.status}, ${updated.paymentStatus}`);return updated;
});}
export const allowedTransitions=status=>transitions[status]||[];
