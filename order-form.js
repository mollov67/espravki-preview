(function(root){
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PROPERTY=/^\d{5}\.\d+\.\d+(?:\.\d+){0,2}$/;
const PERSON=/^\d{10}$/;
const COMPANY=/^(\d{9}|\d{13})$/;
const NAME_DIGITS=/^\d{4}$/;
const PERSON_NAME=/^\p{L}[\p{L}\p{M} .'-]+$/u;
function isEmail(value){return typeof value==='string'&&value.length<=254&&EMAIL.test(value)}
function trimmed(value){return typeof value==='string'?value.trim():''}
function nameOk(value){const name=trimmed(value);return name.length>0&&name.length<=120&&name.split(/\s+/).length>=3&&PERSON_NAME.test(name)}
function propertyOk(value){const subject=trimmed(value);return PROPERTY.test(subject)&&subject.length<=60}
function errorIdFor(field){
 const described=String(field&&field.getAttribute?field.getAttribute('aria-describedby')||'':'');
 const fromDescribed=described.split(/\s+/).find(id=>id.endsWith('-error'));
 return fromDescribed||((field&&field.id?field.id:'')+'-error');
}
function fieldError(field,form){
 if(!field||!field.name||field.disabled||field.type==='submit')return '';
 if(field.type==='checkbox')return field.checked?'':'Отбележете това потвърждение, за да продължите.';
 if(field.name==='region')return field.value?'':'Изберете област от списъка.';
 if(field.name==='email'){
  if(!field.value)return 'Въведете имейл, на който да получите справката.';
  return isEmail(field.value)?'':'Въведете валиден имейл, например ime@example.com.';
 }
 if(field.name==='name'){
  if(!trimmed(field.value))return 'Въведете трите имена.';
  return nameOk(field.value)?'':'Въведете поне три имена. Допустими са букви, интервали, точка, апостроф и тире.';
 }
 if(field.name==='subject'){
  const subject=trimmed(field.value);
  const type=form&&form.elements&&form.elements.subjectType?form.elements.subjectType.value:'property';
  if(!subject)return 'Попълнете това поле.';
  if(type==='property'||!form.elements.subjectType)return propertyOk(subject)?'':'Кадастралният идентификатор трябва да е във формат като 00000.0.0.';
  if(type==='company')return COMPANY.test(subject)?'':'ЕИК трябва да е 9 или 13 цифри.';
  if(type==='name')return NAME_DIGITS.test(subject)?'':'Въведете първите 4 цифри от ЕГН.';
  return PERSON.test(subject)?'':'ЕГН трябва да е точно 10 цифри.';
 }
 return '';
}
root.EspravkiForm={isEmail,nameOk,propertyOk,errorIdFor,fieldError};
})(typeof window!=='undefined'?window:globalThis);
