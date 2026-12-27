import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {CATALOG} from '../lib/live-payment.js';

const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const legal=readFileSync(new URL('../legal.html',import.meta.url),'utf8');
const admin=readFileSync(new URL('../admin.html',import.meta.url),'utf8');
const withdraw=readFileSync(new URL('../withdraw.html',import.meta.url),'utf8');
const robots=readFileSync(new URL('../robots.txt',import.meta.url),'utf8');
const vercel=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
const visible=html=>html.replace(/<style[\s\S]*?<\/style>/g,'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const legalTextHash='b1da6bed8e4a05fee38580f5c88c9ea6635610e9343ca5dd42c866df6602d166';

assert.equal(Object.keys(CATALOG).sort().join(','),'national,property,regional');
assert.equal(CATALOG.regional.amount,500);
assert.equal(CATALOG.national.amount,900);
assert.equal(CATALOG.property.amount,2000);
assert.match(index,/price:5/);
assert.match(index,/price:9/);
assert.match(index,/price:20/);
assert.match(index,/id:'regional'/);
assert.match(index,/id:'national'/);
assert.match(index,/id:'property'/);
assert.equal((index.match(/id:'(?:regional|national|property)'/g)||[]).length,3);
assert.match(index,/lang="bg"/);
assert.match(index,/Към съдържанието/);
assert.match(index,/aria-live="polite"/);
assert.match(index,/aria-labelledby="modal-title"/);
assert.match(index,/min-height:44px/);
assert.match(index,/favicon\.svg/);
assert.match(index,/x\.subtitle/);
assert.doesNotMatch(index,/Инструкции за работа със сайта/);
assert.doesNotMatch(index,/ready\s*=\s*true/);

assert.equal(createHash('sha256').update(visible(legal)).digest('hex'),legalTextHash);
assert.equal(legal.includes('90 календарни'),false);
assert.match(legal,/Проект за преглед/);
assert.match(legal,/5,00 €/);
assert.match(legal,/9,00 €/);
assert.match(legal,/20,00 €/);
assert.match(legal,/focus-visible/);
assert.match(legal,/<html lang="bg">/);

assert.doesNotMatch(admin,/Неплатени/);
assert.match(admin,/Платени, за обработка/);
assert.match(admin,/Всички услуги/);
assert.match(admin,/Сесията изтече поради неактивност/);
assert.match(admin,/maskEmail/);
assert.match(admin,/IDLE_MS=15\*60\*1000/);
assert.doesNotMatch(admin,/Инструкции/);
assert.match(index,/requestId/);
assert.match(index,/Потвърждавам, че имам законово основание да заявя справката и да предоставя необходимите данни\./);
assert.match(withdraw,/focus-visible/);
assert.doesNotMatch(robots,/Disallow:\s*\/admin\.html/);
assert.match(robots,/Disallow:\s*\/api\//);

const globalHeaders=Object.fromEntries(vercel.headers.find(h=>h.source==='/(.*)').headers.map(h=>[h.key,h.value]));
assert.equal(globalHeaders['X-Content-Type-Options'],'nosniff');
assert.equal(globalHeaders['X-Frame-Options'],'DENY');
assert.match(globalHeaders['Content-Security-Policy'],/frame-ancestors 'none'/);
assert.match(globalHeaders['Permissions-Policy'],/payment=\(\)/);
assert.equal(globalHeaders['Cross-Origin-Opener-Policy'],'same-origin');
assert.ok(vercel.headers.some(h=>h.source==='/samples/(.*)'));
assert.ok(vercel.headers.some(h=>h.source==='/favicon.svg'));
assert.equal(vercel.headers.find(h=>h.source==='/admin.html').headers.find(h=>h.key==='X-Robots-Tag').value,'noindex, nofollow');

console.log('PASS: catalog, prices, legal draft unchanged, accessibility markers, security headers');
