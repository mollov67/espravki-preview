import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateOrder} from '../api/live-order.js';
import '../order-form.js';

const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const formApi=globalThis.EspravkiForm;
assert.equal(typeof formApi.fieldError,'function');
assert.match(index,/src="\/order-form\.js"/);
assert.match(index,/id='personName'/);
assert.match(index,/personName-hint personName-error/);
assert.match(index,/errorFor\('personName-error'\)/);
assert.doesNotMatch(index,/name-error/);
assert.match(index,/EspravkiForm\.errorIdFor\(field\)/);

const described=[...index.matchAll(/aria-describedby','([^']+)'/g)].flatMap(m=>m[1].split(/\s+/));
for(const id of described){
 assert.match(index,new RegExp(`(?:hintFor|errorFor)\\('${id}'\\)|id='${id}'|'-error'\\)`),`липсва елемент за ${id}`);
}
assert.match(index,/hintFor\('personName-hint'/);
assert.match(index,/errorFor\('personName-error'/);
assert.match(index,/errorFor\(name\+'-error'\)/);

function field( partial){
 return {disabled:false,type:'text',value:'',name:'',id:'',checked:false,getAttribute:()=>'',...partial};
}
function formWith(type){
 return {elements:{subjectType:type?{value:type}:undefined}};
}
function clientRejects(fields,type){
 const form=formWith(type);
 return fields.some(f=>formApi.fieldError(f,form));
}

const base={service:'regional',region:'Ямбол',email:'fake@example.invalid',start:true,ack:true,terms:true,authority:true,subjectType:'person',subject:'0000000000'};

const nameField=field({name:'name',id:'personName',value:'Иван Петров'});
assert.equal(formApi.fieldError(nameField,formWith('name')),'Въведете поне три имена. Допустими са букви, интервали, точка, апостроф и тире.');
assert.equal(validateOrder({...base,subjectType:'name',subject:'0000',name:'Иван Петров'}),null);

const threeNames=field({name:'name',id:'personName',value:'Иван Петров Георгиев'});
assert.equal(formApi.fieldError(threeNames,formWith('name')),'');
assert.ok(validateOrder({...base,subjectType:'name',subject:'0000',name:'Иван Петров Георгиев'}));

const paddedName=field({name:'name',id:'personName',value:'  Иван Петров Георгиев  '});
assert.equal(formApi.fieldError(paddedName,formWith('name')),'');
assert.ok(validateOrder({...base,subjectType:'name',subject:'0000',name:'  Иван Петров Георгиев  '}));

const emptyName=field({name:'name',id:'personName',value:'   '});
assert.equal(formApi.fieldError(emptyName,formWith('name')),'Въведете трите имена.');

const badChars=field({name:'name',id:'personName',value:'Иван Петров 2'});
assert.ok(formApi.fieldError(badChars,formWith('name')));
assert.equal(validateOrder({...base,subjectType:'name',subject:'0000',name:'Иван Петров 2'}),null);

const propertyForm=formWith(null);
for(const value of ['00000.0.0','12345.12.3.4','12345.1.2.3.4',' 12345.1.2 ']){
 assert.equal(formApi.fieldError(field({name:'subject',id:'subject',value}),propertyForm),'',value);
 assert.ok(validateOrder({...base,service:'property',subjectType:'property',subject:value}),value);
}
for(const value of ['00000.0','1234.1.2','12345.1','12345.1.2.3.4.5','abc','00000-0-0']){
 assert.ok(formApi.fieldError(field({name:'subject',id:'subject',value}),propertyForm),value);
 assert.equal(validateOrder({...base,service:'property',subjectType:'property',subject:value}),null,value);
}

assert.equal(formApi.fieldError(field({name:'subject',id:'subject',value:' 0000000000 '}),formWith('person')),'');
assert.ok(validateOrder({...base,subject:' 0000000000 '}));
assert.ok(formApi.fieldError(field({name:'subject',id:'subject',value:'123'}),formWith('person')));
assert.equal(formApi.fieldError(field({name:'subject',id:'subject',value:'123456789'}),formWith('company')),'');
assert.equal(formApi.fieldError(field({name:'subject',id:'subject',value:'1234567890123'}),formWith('company')),'');
assert.ok(formApi.fieldError(field({name:'subject',id:'subject',value:'1234567890'}),formWith('company')));
assert.equal(validateOrder({...base,subjectType:'company',subject:'1234567890'}),null);
assert.equal(formApi.fieldError(field({name:'subject',id:'subject',value:'0000'}),formWith('name')),'');
assert.ok(formApi.fieldError(field({name:'subject',id:'subject',value:'000'}),formWith('name')));

assert.equal(formApi.fieldError(field({name:'email',id:'email',type:'email',value:'fake@example.invalid'}),formWith('person')),'');
assert.ok(validateOrder({...base,email:'fake@example.invalid'}));
assert.ok(formApi.fieldError(field({name:'email',id:'email',type:'email',value:'not-an-email'}),formWith('person')));
assert.equal(validateOrder({...base,email:'not-an-email'}),null);
assert.ok(formApi.fieldError(field({name:'email',id:'email',type:'email',value:' user@example.com'}),formWith('person')));
assert.equal(validateOrder({...base,email:' user@example.com'}),null);
assert.equal(formApi.fieldError(field({name:'email',id:'email',type:'email',value:'a@b.c'}),formWith('person')),'');
assert.ok(validateOrder({...base,email:'a@b.c'}));

assert.equal(formApi.fieldError(field({name:'region',id:'region',value:'Ямбол'}),formWith('person')),'');
assert.equal(formApi.fieldError(field({name:'region',id:'region',value:''}),formWith('person')),'Изберете област от списъка.');
assert.equal(formApi.errorIdFor({id:'personName',getAttribute:()=>'personName-hint personName-error'}),'personName-error');
assert.equal(formApi.errorIdFor({id:'email',getAttribute:()=>'email-hint email-error'}),'email-error');
assert.equal(clientRejects([
 field({name:'region',id:'region',value:'Ямбол'}),
 field({name:'subject',id:'subject',value:'0000000000'}),
 field({name:'email',id:'email',value:'fake@example.invalid'}),
 field({name:'authority',type:'checkbox',checked:true}),
 field({name:'terms',type:'checkbox',checked:true}),
 field({name:'start',type:'checkbox',checked:true}),
 field({name:'ack',type:'checkbox',checked:true})
],'person'),false);

console.log('PASS: form error ids match fields and client checks follow server rules');
