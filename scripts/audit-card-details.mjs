// After tsc: node scripts/audit-card-details.mjs md-latest.json cards.json art-index.txt [probes.json]
// Inputs: raw Untapped zh-cn catalog, YGOCDB cards.zip's cards.json, ygoimg/ygopro/metadata,
// and optional direct GET observations [{password,status,body,image:"200 image/webp"}].
import {readFileSync} from 'node:fs';
import {parseCatalog,isCardPassword} from '../dist/data/catalog.js';
import {downloadCardDetail} from '../dist/data/card-detail.js';

export async function auditCards(rows,archive,metadata,probes=[]){
  const catalog=parseCatalog(rows);
  const details=new Map(Object.values(archive).filter(c=>isCardPassword(c.id)).map(c=>[c.id,c]));
  const images=new Set([...metadata.matchAll(/^(\d+)\.webp:/gm)].map(m=>Number(m[1])));
  const observed=new Map(probes.map(p=>[p.password,p]));
  const cards=Object.values(catalog);
  // Rarity is a proxy for release, not proof of availability. Keep unrated
  // non-token prints visible separately and reclassify on every fresh snapshot.
  const rated=cards.filter(c=>c.rarity);
  if(!rated.length||!details.size||!images.size)throw Error('卡库、详情或卡图索引为空，无法自检');
  const names=new Set(rated.map(c=>c.name));
  const excluded={tokens:0,placeholders:0,unrated:[]};
  const released={total:rated.length,distinctNames:names.size,issues:[],fallback:[],probed:0};
  const rawById=new Map(rows.map(r=>[r.id,r]));
  for(const card of cards){
    const {id,name,password}=card;
    const raw=rawById.get(id);
    if(!card.rarity){
      if(raw.kind===10||raw.kind===49){excluded.tokens++;continue;}
      if(id===3001&&name==='未知'){excluded.placeholders++;continue;}
    }
    const errors=[];
    const lookups=[];
    if(!password)errors.push('无有效主密码');
    else{
      // Missing bulk keys are simulated misses, not evidence of a live 404.
      // A captured API response always wins over the archive for that key.
      const lookup=async url=>{
        const key=Number(new URL(url).pathname.split('/').pop());
        lookups.push(key);
        const probe=observed.get(key);
        if(probe)return Response.json(probe.body,{status:probe.status});
        const row=details.get(key);
        if(!row)return new Response(null,{status:404});
        const {cn_name,sc_name,md_name,text}=row;
        return Response.json({...row,text:{...text,name:cn_name,sc_name,md_name}});
      };
      try{
        const detail=await downloadCardDetail(id,password,lookup,catalog);
        if(!detail.description.trim()||!detail.types.trim())errors.push('效果或类型为空');
        if(card.rarity&&lookups.length>1)released.fallback.push({id,name,lookups});
      }catch(error){errors.push(error.message);}
      const image=observed.get(password)?.image;
      const hasImage=image===undefined?images.has(password):/^200 image\//.test(image);
      if(!hasImage)errors.push('卡图未确认');
    }
    if(!card.rarity)excluded.unrated.push({id,name,password,sameNameReleased:names.has(name),errors});
    else{
      if(observed.has(password))released.probed++;
      if(errors.length)released.issues.push({id,name,password,lookups,errors});
    }
  }
  return {total:cards.length,released:{...released,missing:released.issues.length},excluded};
}

if(import.meta.main){
  const [md,archive,metadata,probes]=process.argv.slice(2);
  const read=path=>readFileSync(path,'utf8').replace(/^\uFEFF/,'');
  const result=await auditCards(JSON.parse(read(md)),JSON.parse(read(archive)),read(metadata),
    probes?JSON.parse(read(probes)):[]);
  console.log(JSON.stringify(result,null,2));
  if(result.released.issues.length)process.exitCode=1;
}
