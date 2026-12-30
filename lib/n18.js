import {CATALOG} from './live-payment.js';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import {createRequire} from 'node:module';
import path from 'node:path';
const require=createRequire(import.meta.url);
const font=()=>path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')),'ttf','DejaVuSans.ttf');
const money=n=>{if(!Number.isSafeInteger(n)||n<0)throw Error('Invalid cents');return (n/100).toFixed(2)};
const field=s=>{if(typeof s!=='string'||!s||s.length>150||/[\x00-\x1f*]/.test(s))throw Error('Invalid field');return s};
const ascii=s=>{field(s);if(!/^[\x21-\x7e]+$/.test(s))throw Error('Non ASCII identifier');return s};
const day=s=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||new Date(s+'T00:00:00Z').toISOString().slice(0,10)!==s)throw Error('Invalid date');return s};
const period=s=>{if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(s))throw Error('Invalid month');return s};
export function sofiaTime(iso){
 const d=new Date(iso);if(!Number.isFinite(d.getTime()))throw Error('Invalid instant');
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Sofia',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(d).map(x=>[x.type,x.value]));
 return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute+':'+p.second};
}
function config(c){
 if(!c||!/^\d{9}$/.test(c.eik)||!c.shopNumber||!c.pspId||!c.taxGroup||c.vatMode!=='not-registered')throw Error('Missing verified merchant settings');
 ascii(c.shopNumber);field(c.pspId);field(c.taxGroup);field(c.name);field(c.address);field(c.contact);
 if(c.shopNumber==='55-30-29330')throw Error('Inquiry is not shop number');
 return c;
}
export function sale(c,s){
 config(c);
 if(!Object.hasOwn(CATALOG,s.service)||s.amount!==CATALOG[s.service].amount||!/^\d{10}$/.test(s.number)||s.number==='0000000000')throw Error('Invalid sale');
 ascii(s.orderId);ascii(s.transaction);if(!/^ch_[A-Za-z0-9]+$/.test(s.transaction))throw Error('Verified charge reference required');
 const issued=sofiaTime(s.issuedAt);const ordered=sofiaTime(s.orderedAt);
 if(new Date(s.orderedAt)>new Date(s.issuedAt))throw Error('Invalid chronology');
 return {...s,issued,ordered,name:CATALOG[s.service].name,price:money(s.amount),qr:[ascii(c.shopNumber),' ',ascii(s.orderId),ascii(s.transaction),issued.date,issued.time,money(s.amount)].join('*')};
}
export async function salePdf(c,s,{test=true}={}){
 const x=sale(c,s);
 // Release remains disabled until real settings, workflow and independent validation are reviewed.
 if(!test)throw Error('Production issuance is not enabled');
 const qr=await QRCode.toBuffer(x.qr,{type:'png',errorCorrectionLevel:'M',margin:4,width:320});
 const doc=new PDFDocument({size:'A4',margin:50}); const chunks=[];
 const done=new Promise((resolve,reject)=>{doc.on('data',x=>chunks.push(x));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject)});
 doc.font(font()).fontSize(18).text('Документ за регистриране на продажба');
 doc.moveDown().fontSize(13).fillColor('#a00000').text('ТЕСТОВ ОБРАЗЕЦ — НЕ Е ЗА ОТЧИТАНЕ').fillColor('#111111').fontSize(11);
 for(const line of [c.name+' • ЕИК '+c.eik,c.address,c.contact,'№ '+x.number+' | '+x.issued.date+' '+x.issued.time,'Поръчка: '+x.orderId,'Трансакция: '+x.transaction,'Услуга: '+x.name,'Данъчна група: '+c.taxGroup,'Количество: 1','Единична цена: '+x.price+' EUR','Стойност: '+x.price+' EUR','Общо: '+x.price+' EUR','Плащане: дебитна/кредитна карта','ДДС не се начислява'])doc.text(line).moveDown(.25);
 doc.moveDown().image(qr,{width:114,height:114});doc.end();return done;
}
const esc=s=>String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[x]));
const tag=(k,v)=>'<'+k+'>'+esc(v)+'</'+k+'>';
export function auditXml(c,{month,createdDate,sales,refunds=[]},{test=true}={}){
 config(c);period(month);day(createdDate);
 if(!test)throw Error('Production export is not enabled');
 if(!Array.isArray(sales)||!Array.isArray(refunds)||!sales.length)throw Error('Empty-delivery month needs separate confirmation');
 const seen=new Set(),numbers=new Set(),charges=new Set(),rseen=new Set();let refundTotal=0;
 const orders=sales.map(s=>{
  const x=sale(c,s);
  if(!s.deliveredAt||sofiaTime(s.deliveredAt).date.slice(0,7)!==month||new Date(s.deliveredAt)<new Date(s.issuedAt)||seen.has(x.orderId)||numbers.has(x.number)||charges.has(x.transaction))throw Error('Wrong delivery period or duplicate');
  seen.add(x.orderId);numbers.add(x.number);charges.add(x.transaction);
  const a=tag('art_name',x.name)+tag('art_quant','1.00')+tag('art_price',x.price)+tag('art_vat_rate','00')+tag('art_vat','0.00')+tag('art_sum',x.price);
  return '<orderenum>'+tag('ord_n',x.orderId)+tag('ord_d',x.ordered.date)+tag('doc_n',x.number)+tag('doc_date',x.issued.date)+'<art><artenum>'+a+'</artenum></art>'+tag('ord_total1',x.price)+tag('ord_disc','0.00')+tag('ord_vat','0.00')+tag('ord_total2',x.price)+tag('paym','4')+tag('trans_n',x.transaction)+tag('proc_id',c.pspId)+'</orderenum>';
 }).join('');
 const rows=refunds.map(r=>{
  if(!/^re_[A-Za-z0-9]+$/.test(r.id)||rseen.has(r.id)||r.status!=='succeeded'||day(r.date).slice(0,7)!==month||!Number.isSafeInteger(r.amount)||r.amount<=0)throw Error('Invalid refund');
  ascii(r.orderId);rseen.add(r.id);refundTotal+=r.amount;return '<rorderenum>'+tag('r_ord_n',r.orderId)+tag('r_amount',money(r.amount))+tag('r_date',r.date)+tag('r_paym','2')+'</rorderenum>';
 }).join('');
 return '<?xml version="1.0" encoding="UTF-8"?>\n<audit>'+tag('eik',c.eik)+tag('e_shop_n',c.shopNumber)+tag('domain_name','espravki.bg')+tag('e_shop_type','1')+tag('creation_date',createdDate)+tag('mon',month.slice(5))+tag('god',month.slice(0,4))+'<order>'+orders+'</order>'+tag('r_ord',refunds.length)+(rows?'<rorder>'+rows+'</rorder>':'')+tag('r_total',money(refundTotal))+'</audit>';
}
