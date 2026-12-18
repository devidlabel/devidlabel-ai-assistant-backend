// One-off Devid Label EU rollout. Only new offer shells on verified Italian ASINs.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const base='https://devidlabel-ai-assistant-backend.devidlabel.workers.dev/internal/amazon/';
const path='ops/amazon/coverage/', log='ops/amazon/COORDINAMENTO.md';
const read=p=>JSON.parse(fs.readFileSync(path+p+'.json','utf8'));
const targets=read('dl-20261218'), it=new Map(read('IT').listings.map(x=>[x[0],x]));
const live=process.env.ACTION_MODE==='LIVE';
const headers={Authorization:'Bearer '+process.env.T0.trim(),'Content-Type':'application/json'};
const git=(...args)=>execFileSync('git',args,{stdio:'inherit'});
function save(file,msg){
  git('add',file,log);git('commit','-m',msg);git('fetch','origin','main');git('rebase','origin/main');git('push','origin','HEAD:main');
}
function logLine(msg){
  const s=fs.readFileSync(log,'utf8'), marker='\n## Segnalazioni';
  if(!s.includes(marker))throw Error('Missing coordination section');
  const at=new Date(Date.now()+3600000).toISOString().slice(0,16).replace('T',' ');
  fs.writeFileSync(log,s.replace(marker,()=>'- '+at+' CET, Codex, '+msg+'\n'+marker));
}
async function request(url,body){
  const r=await fetch(base+url,{headers,redirect:'error',...(body?{method:'POST',body:JSON.stringify(body)}:{})});
  if(!r.ok)throw Error('Worker HTTP '+r.status);
  const j=await r.json();if(j.ok!==true)throw Error('Worker failure');return j;
}
let stock,stamp=0;
async function refresh(){
  if(Date.now()-stamp<900000)return;
  const eligible=new Set(),seen=new Set();let after='';
  for(let page=0;page<1000;page++){
    const r=await request('shopify-eligible-page'+(after?'?after='+encodeURIComponent(after):''));
    for(const v of r.eligible_variants){
      if(seen.has(v.sku))eligible.delete(v.sku);
      else if(v.vendor==='Devid Label'&&v.inventory_quantity>0)eligible.add(v.sku);
      seen.add(v.sku);
    }
    if(!r.has_more){stock=eligible;stamp=Date.now();return}
    if(!r.next_cursor||after===r.next_cursor)throw Error('Shopify pagination');
    after=r.next_cursor;
  }
  throw Error('Incomplete stock');
}
async function diag(marketplace,skus){
  if(!skus.length)return [];
  const j=await request('gpsr-batch',{mode:'DIAG',marketplace,skus});
  if(j.mode!=='DIAG'||!skus.every(s=>j.results.filter(x=>x.sku===s).length===1))throw Error('Incomplete DIAG');
  return j.results;
}
async function send(marketplace,mode,items){
  if(!items.length||items.length>40||(!live&&mode==='LIVE'))throw Error('Invalid batch');
  const j=await request('create-listing',{mode,marketplace,method:'PUT',requirements:'LISTING_OFFER_ONLY',productType:'PRODUCT',items,...(mode==='LIVE'?{confirm:'INVIA'}:{})});
  if(j.mode!==mode||!items.every(x=>j.results.filter(y=>x.sku===y.sku).length===1))throw Error('Incomplete response');
  return j.results;
}
for(let offset=0;offset<Math.max(...Object.values(targets).map(l=>l.length));offset+=25){
 for(const m of ['DE','FR','ES']){
  const rows=targets[m].slice(offset,offset+25);
  if(!rows.length)continue;
  const id='dl18-'+m+'-'+offset, file=path+id+(live?'':'-preview')+'.json';
  if(fs.existsSync(file))continue;
  await refresh();
  const candidates=rows.filter(([sku,asin])=>sku.startsWith('DL_')&&sku.length<=40&&stock.has(sku)&&/^B0[A-Z0-9]{8}$/.test(asin)&&it.get(sku)?.[1]===asin&&it.get(sku)[2]==='Active');
  const state=await diag(m,candidates.map(x=>x[0]));
  const absent=candidates.filter(([sku])=>state.some(r=>r.sku===sku&&r.http===404));
  const source=await diag('IT',absent.map(x=>x[0]));
  const items=absent.filter(([sku,asin])=>source.some(r=>r.sku===sku&&r.asin===asin&&r.status?.includes('BUYABLE'))).map(([sku,asin])=>({sku,productType:'PRODUCT',attributes:{merchant_suggested_asin:[{value:asin,marketplace_id:'APJ6JRA9NG5V4'}],condition_type:[{value:'new_new',marketplace_id:'APJ6JRA9NG5V4'}]}}));
  const pre=items.length?await send(m,'PREVIEW',items):[];
  const valid=items.filter(x=>pre.some(r=>r.sku===x.sku&&r.http===200&&r.status==='VALID'&&r.errors?.length===0));
  const data={m,rows,state,source,pre,live:[]};
  const write=()=>fs.writeFileSync(file,JSON.stringify(data));
  if(live&&valid.length){
    const fresh=await diag(m,valid.map(x=>x.sku));
    const ok=valid.filter(x=>fresh.some(r=>r.sku===x.sku&&r.http===404));
    if(ok.length){
      data.pending=ok.map(x=>x.sku);write();
      logLine(m+' Devid Label LIVE '+id+' ('+ok.length+' SKU validati, solo ASIN e condizione). Elenco in coverage/'+id+'.json.');
      save(file,'Amazon '+id+' prima di LIVE');
      data.live=await send(m,'LIVE',ok);delete data.pending;
    }
  }
  const msg=m+' Devid Label '+id+' controllati '+state.length+', assenti '+absent.length+', PREVIEW '+pre.length+', validi '+valid.length+', LIVE '+data.live.length+', ACCEPTED '+data.live.filter(x=>x.status==='ACCEPTED').length;
  console.log(msg);write();logLine(msg);save(file,'Amazon '+id+' esito');
 }
}
