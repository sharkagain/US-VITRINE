import {demoProducts,type CartItem} from './catalog';
export function readSaved<T>(key:string,fallback:T,validate:(v:unknown)=>v is T):T{try{const v:unknown=JSON.parse(localStorage.getItem(key)??'null');return validate(v)?v:fallback}catch{return fallback}}
export const validFavorites=(v:unknown):v is string[]=>Array.isArray(v)&&v.every(id=>typeof id==='string'&&demoProducts.some(p=>p.id===id));
export const validCart=(v:unknown):v is CartItem[]=>Array.isArray(v)&&v.every(i=>i&&typeof i==='object'&&'id' in i&&'size' in i&&'quantity' in i&&Number.isInteger(i.quantity)&&i.quantity>0&&i.quantity<=99&&demoProducts.some(p=>p.id===i.id&&p.sizes.includes(i.size)));
export function save(key:string,value:unknown){try{localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}}
