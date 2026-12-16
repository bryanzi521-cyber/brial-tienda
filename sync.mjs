import { chromium } from 'playwright';
import fs from 'node:fs';
import crypto from 'node:crypto';
const URL='https://catalogo.treinta.co/SolomayoristaArabe',OUT='productos.json',STATUS='estado_sync.json',PENDING='revision_pendiente.json',EXPECTED=52;
const norm=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const id=s=>crypto.createHash('sha256').update(norm(s)).digest('hex').slice(0,16);
const money=s=>{const m=String(s).match(/\$\s*([\d.,]+)/);return m?Number(m[1].replace(/\D/g,'')):0};
const old=fs.existsSync(OUT)?JSON.parse(fs.readFileSync(OUT,'utf8')):{products:[]};
const found=new Map();let browser;
try{
browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1440,height:950},locale:'es-CO'});
await page.goto(URL,{waitUntil:'domcontentloaded',timeout:55000});await page.waitForTimeout(2500);
let stagnant=0,prev=0;
for(let attempt=0;attempt<50;attempt++){
const rows=await page.evaluate(()=>{
const rx=/\$\s*\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?/;
return [...document.querySelectorAll('article,a[href],[class*=product],[class*=Product]')].flatMap(el=>{
const t=(el.innerText||'').replace(/\s+/g,' ').trim();if(t.length<8||t.length>450)return[];
const p=t.match(rx);if(!p)return[];
const name=t.slice(0,p.index).replace(/^(Nuevo|Oferta|Agotado)\s*/i,'').trim();if(name.length<5||name.length>180)return[];
let img=el.querySelector('img')?.currentSrc||el.querySelector('img')?.getAttribute('src')||'';
try{img=img?new URL(img,location.href).href:''}catch{img=''}
return[{name,rawPrice:p[0],image:img}];
});});
for(const p of rows){const cost=money(p.rawPrice);if(cost<10000||cost>5000000)continue;const key=id(p.name);if(!found.has(key)||(!found.get(key).image&&p.image))found.set(key,{id:key,name:p.name,cost,price:Math.floor(cost*1.7/10000)*10000,image:p.image,source:URL});}
await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));await page.waitForTimeout(900);
const more=page.getByRole('button',{name:/ver más|mostrar más|cargar más|load more|siguiente/i});if(await more.count())try{await more.last().click({timeout:1800});await page.waitForTimeout(850)}catch{}
stagnant=found.size===prev?stagnant+1:0;prev=found.size;if(stagnant>=7)break;
}
const list=[...found.values()].sort((a,b)=>a.name.localeCompare(b.name,'es'));
const min=old.products.length>=EXPECTED?Math.ceil(old.products.length*.7):EXPECTED;
if(list.length<min){fs.writeFileSync(STATUS,JSON.stringify({status:'ERROR_PARCIAL',found:list.length,expectedAtLeast:min,checkedAt:new Date().toISOString(),message:'Extracción incompleta; catálogo anterior conservado.'},null,2));console.error('Extracción parcial: '+list.length);process.exitCode=2;}
else{
const prior=fs.existsSync(PENDING)?JSON.parse(fs.readFileSync(PENDING,'utf8')):null;
const ids=new Set(list.map(p=>p.id)),missing=old.products.filter(p=>!ids.has(p.id)),missingIds=missing.map(p=>p.id).sort();let products=list;
if(missingIds.length){if(JSON.stringify(prior?.missing||[])===JSON.stringify(missingIds))fs.rmSync(PENDING,{force:true});else{fs.writeFileSync(PENDING,JSON.stringify({missing:missingIds},null,2));products=[...list,...missing];}}else fs.rmSync(PENDING,{force:true});
fs.writeFileSync(OUT,JSON.stringify({products,source:URL,updatedAt:new Date().toISOString(),complete:true},null,2));
fs.writeFileSync(STATUS,JSON.stringify({status:'OK',found:list.length,checkedAt:new Date().toISOString(),message:'Revisión completada. Verificar resultados.'},null,2));
console.log('Extraídos: '+list.length);
}
}catch(err){fs.writeFileSync(STATUS,JSON.stringify({status:'ERROR',checkedAt:new Date().toISOString(),message:String(err.message)},null,2));console.error(err);process.exitCode=1;}finally{await browser?.close()}
