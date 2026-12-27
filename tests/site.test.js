import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {CATALOG} from '../lib/live-payment.js';

const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const legal=readFileSync(new URL('../legal.html',import.meta.url),'utf8');
const admin=readFileSync(new URL('../admin.html',import.meta.url),'utf8');
const withdraw=readFileSync(new URL('../withdraw.html',import.meta.url),'utf8');
const vercel=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
const liveLegal=execFileSync('git',['show','a0f009d:legal.html'],{encoding:'utf8'});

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

assert.equal(legal,liveLegal);
assert.equal(legal.includes('90 календарни'),false);
assert.match(legal,/Проект за преглед/);
assert.match(legal,/5,00 €/);
assert.match(legal,/9,00 €/);
assert.match(legal,/20,00 €/);

assert.doesNotMatch(admin,/Неплатени/);
assert.match(admin,/Платени, за обработка/);
assert.match(withdraw,/focus-visible/);

const globalHeaders=Object.fromEntries(vercel.headers.find(h=>h.source==='/(.*)').headers.map(h=>[h.key,h.value]));
assert.equal(globalHeaders['X-Content-Type-Options'],'nosniff');
assert.equal(globalHeaders['X-Frame-Options'],'DENY');
assert.match(globalHeaders['Content-Security-Policy'],/frame-ancestors 'none'/);
assert.match(globalHeaders['Permissions-Policy'],/payment=\(\)/);
assert.equal(globalHeaders['Cross-Origin-Opener-Policy'],'same-origin');
assert.ok(vercel.headers.some(h=>h.source==='/samples/(.*)'));
assert.ok(vercel.headers.some(h=>h.source==='/favicon.svg'));

console.log('PASS: catalog, prices, legal draft unchanged, accessibility markers, security headers');
