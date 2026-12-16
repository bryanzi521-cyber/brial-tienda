import { chromium } from 'playwright';
import fs from 'node:fs';
import crypto from 'node:crypto';
const URL='https://catalogo.treinta.co/SolomayoristaArabe',OUT='productos.json',STATUS='estado_sync.json',PENDING='revision_pendiente.json',EXPECTED=55;
const norm=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const id=s=>crypto.createHash('sha256').update(norm(s)).digest('hex').slice(0,16);
const money=s=>{const m=String(s).match(/\$\s*([\d.,]+)/);return m?Number(m[1].replace(/\D/g,'')):0};
const old=fs.existsSync(OUT)?JSON.parse(fs.readFileSync(OUT,'utf8')):{products:[]};
const found=new Map();let browser;
try{
browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1440,height:950},locale:'es-CO'});
await page.goto(URL,{waitUntil:'domcontentloaded',timeout:55000});await page.waitForTimeout(2500);
// Treinta divide los productos en pestañas de categoría. Recorrer "Ver todos"
// solamente no garantiza recorrer las páginas de cada categoría.
const categories=['Ver todos','BODY SPRAY','NICHO & DISEÑADOR','perfume','PERFUME','PERFUME X2','SET','SET 3','SET 4','SET X 4','SET X 5','Transporte'];
const diagnostic=[];
const navigation={};
async function capture(){
 const rows=await page.evaluate(()=>{
   const rx=/\$\s*\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?/;
   const nodes=[...document.querySelectorAll('article,a[href],[class*=product],[class*=Product]')];
   return nodes.flatMap(el=>{
     const t=(el.innerText||'').replace(/\s+/g,' ').trim();
     if(t.length<8||t.length>450)return[];
     const p=t.match(rx);if(!p)return[];
     const name=t.slice(0,p.index).replace(/^(Nuevo|Oferta|Agotado)\s*/i,'').trim();
     if(name.length<5||name.length>180)return[];
     let img=el.querySelector('img')?.currentSrc||el.querySelector('img')?.getAttribute('src')||'';
     try{img=img?new URL(img,location.href).href:''}catch{img=''}
     return[{name,rawPrice:p[0],image:img}];
   });
 });
 for(const p of rows){
   const cost=money(p.rawPrice);if(cost<10000||cost>5000000)continue;
   const key=id(p.name);
   if(!found.has(key)||(!found.get(key).image&&p.image))
     found.set(key,{id:key,name:p.name,cost,price:Math.floor(cost*1.7/10000)*10000,image:p.image,source:URL});
 }
}
for(const category of categories){
 try{
   // Un listado puede aparecer como botón, pestaña o elemento de texto.
   const candidate=page.getByText(category,{exact:true}).first();
   if(await candidate.count()){
     await candidate.click({timeout:3500});
     await page.waitForTimeout(900);
   }else{
     diagnostic.push({category,error:'Categoría no localizada'});
     continue;
   }
   let stable=0,previous=found.size;
   for(let i=0;i<22;i++){
     await capture();
     const more=page.getByRole('button',{name:/ver más|mostrar más|cargar más|load more|siguiente/i});
     if(await more.count())try{await more.last().click({timeout:1200});await page.waitForTimeout(600)}catch{}
     await page.evaluate(()=>{
       // Desplazar contenedores internos, no solo la ventana.
       const elements=[...document.querySelectorAll('body *')].filter(el=>{
         const cs=getComputedStyle(el);
         return el.scrollHeight>el.clientHeight+60 &&
           el.clientHeight>90 && /(auto|scroll)/.test(cs.overflowY);
       }).sort((a,b)=>b.scrollHeight-a.scrollHeight).slice(0,12);
       for(const el of elements)el.scrollTop=Math.min(el.scrollHeight,el.scrollTop+Math.max(el.clientHeight*.85,450));
       window.scrollBy(0,Math.max(window.innerHeight*.85,450));
     });
     await page.waitForTimeout(550);
     stable=found.size===previous?stable+1:0;previous=found.size;
     if(stable>=5)break;
   }
   await capture();
   navigation[category] = await page.evaluate(()=>({
      url:location.href,
      buttons:[...document.querySelectorAll('button,[role="button"]')].map(x=>({text:(x.innerText||x.getAttribute('aria-label')||'').trim().slice(0,90),disabled:!!x.disabled})).filter(x=>x.text).slice(-35),
      links:[...document.querySelectorAll('a[href]')].map(x=>({text:(x.innerText||'').trim().slice(0,45),href:x.getAttribute('href')})).filter(x=>/siguiente|next|^\d+$|más|more/i.test(x.text)).slice(-25),
      pagination:[...document.querySelectorAll('[class*="pagination"],[class*="Pagination"],[aria-label*="pagination"]')].map(x=>x.innerText.slice(0,250)).slice(0,5),
      scroll:{top:window.scrollY,height:document.documentElement.scrollHeight,viewport:innerHeight,containers:[...document.querySelectorAll('body *')].filter(el=>el.scrollHeight>el.clientHeight+60&&el.clientHeight>90&&/(auto|scroll)/.test(getComputedStyle(el).overflowY)).slice(0,7).map(el=>({tag:el.tagName,classes:String(el.className).slice(0,100),top:el.scrollTop,height:el.scrollHeight,client:el.clientHeight}))}
   }));
   diagnostic.push({category,accumulated:found.size});
   console.log('Categoría '+category+': '+found.size+' acumulados');
 }catch(err){
   diagnostic.push({category,error:String(err.message).slice(0,150)});
   console.warn('Error al revisar '+category+': '+err.message.slice(0,150));
 }
}
const list=[...found.values()].sort((a,b)=>a.name.localeCompare(b.name,'es'));
const min=old.complete && old.products.length>=EXPECTED ? Math.max(12,Math.ceil(old.products.length*.75)) : EXPECTED;
if(list.length<min){fs.writeFileSync(STATUS,JSON.stringify({status:'ERROR_PARCIAL',found:list.length,expectedAtLeast:min,checkedAt:new Date().toISOString(),categories:diagnostic,navigation,message:'Extracción incompleta; catálogo anterior conservado.'},null,2));console.error('Extracción parcial: '+list.length);process.exitCode=2;}
else{
const prior=fs.existsSync(PENDING)?JSON.parse(fs.readFileSync(PENDING,'utf8')):null;
const ids=new Set(list.map(p=>p.id)),missing=old.products.filter(p=>!ids.has(p.id)),missingIds=missing.map(p=>p.id).sort();let products=list;
if(missingIds.length){if(JSON.stringify(prior?.missing||[])===JSON.stringify(missingIds))fs.rmSync(PENDING,{force:true});else{fs.writeFileSync(PENDING,JSON.stringify({missing:missingIds},null,2));products=[...list,...missing];}}else fs.rmSync(PENDING,{force:true});
fs.writeFileSync(OUT,JSON.stringify({products,source:URL,updatedAt:new Date().toISOString(),complete:true},null,2));
fs.writeFileSync(STATUS,JSON.stringify({status:'OK',found:list.length,checkedAt:new Date().toISOString(),categories:diagnostic,message:'Revisión completada. Verificar resultados.'},null,2));
console.log('Extraídos: '+list.length);
}
}catch(err){fs.writeFileSync(STATUS,JSON.stringify({status:'ERROR',checkedAt:new Date().toISOString(),message:String(err.message)},null,2));console.error(err);process.exitCode=1;}finally{await browser?.close()}
