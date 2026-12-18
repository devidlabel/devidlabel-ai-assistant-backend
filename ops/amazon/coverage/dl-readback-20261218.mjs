// Read back the fixed Devid Label set. Patch missing titles only when 8058 explicitly requests a title.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const base='https://devidlabel-ai-assistant-backend.devidlabel.workers.dev/internal/amazon/';
const path='ops/amazon/coverage/', log='ops/amazon/COORDINAMENTO.md';
const read=p=>JSON.parse(fs.readFileSync(path+p+'.json','utf8'));
const titles=read('dl-titles-20261218');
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
  const j=await request('create-listing',{mode,marketplace,method:'PATCH',requirements:'LISTING',productType:'PRODUCT',items,...(mode==='LIVE'?{confirm:'INVIA'}:{})});
  if(j.mode!==mode||!items.every(x=>j.results.filter(y=>x.sku===y.sku).length===1))throw Error('Incomplete response');
  return j.results;
}
const batch=process.env.GITHUB_RUN_ID;
if(!/^\d+$/.test(batch))throw Error('Missing execution ID');
const codes=x=>(x.issues||[]).map(t=>t.split(':')[0]);
const eligible=x=>x.http===200&&!x.status?.includes('BUYABLE')&&codes(x).includes('8058')&&codes(x).every(k=>k==='8058'||k==='13013')&&x.issues.some(v=>v.startsWith('8058:')&&/\bTitle\b/i.test(v));
for(const [m,mid,lang] of [['DE','A1PA6795UKMFR9','de_DE'],['FR','A13V1IB3VIYZZH','fr_FR'],['ES','A1RKKUPIHCS9HS','es_ES']]){
 const skus=Object.keys(titles[m]);
 for(let offset=0;offset<skus.length;offset+=25){
  const file=path+'check-'+batch+'-'+m+'-'+offset+'.json';
  if(fs.existsSync(file))continue;
  const state=await diag(m,skus.slice(offset,offset+25));
  const data={m,at:new Date().toISOString(),state,pre:[],live:[]};
  const write=()=>fs.writeFileSync(file,JSON.stringify(data));
  if(live&&state.some(eligible)){
   await refresh();
   const items=state.filter(x=>eligible(x)&&stock.has(x.sku)&&x.sku.startsWith('DL_')&&x.sku.length<=40&&titles[m][x.sku]?.length<=75).map(x=>({sku:x.sku,productType:x.pt||'PRODUCT',attributes:{item_name:[{value:titles[m][x.sku],marketplace_id:mid,language_tag:lang}]}}));
   if(items.length)data.pre=await send(m,'PREVIEW',items);
   const ok=items.filter(x=>data.pre.some(y=>y.sku===x.sku&&y.http===200&&y.status==='VALID'&&y.errors?.length===0));
   if(ok.length){
    data.pending=ok.map(x=>x.sku);write();
    logLine(m+' DL LIVE PATCH solo titolo mancante 8058. Elenco in '+file);
    save(file,'Amazon DL prima di PATCH titolo '+m+' '+offset);
    data.live=await send(m,'LIVE',ok);delete data.pending;
   }
  }
  write();
  const msg=m+' DL '+batch+' lotto '+offset+' verificati '+state.length+', BUYABLE '+state.filter(x=>x.status?.includes('BUYABLE')).length+', titoli LIVE '+data.live.length+', ACCEPTED '+data.live.filter(x=>x.status==='ACCEPTED').length;
  console.log(msg);if(data.live.length||offset===0)logLine(msg);save(file,'Amazon '+msg);
 }
}
