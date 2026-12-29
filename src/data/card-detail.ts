import {isCardPassword} from './catalog.js';
import type {Card} from '../domain/model.js';
import type {CatalogFetch} from './download-catalog.js';
export interface CardDetail {id:number;password:number;name:string;types:string;description:string;image:string;source:string}
type Catalog=Readonly<Record<number,Card>>;

// Alternate prints can share a password. Require both IDs to agree in the
// catalog before using another print's text, including when working offline.
function samePrintGroup(catalog:Catalog,id:number,other:number,password:number){
  const card=catalog[id],candidate=catalog[other];
  return Number.isSafeInteger(other)&&other>0&&card?.id===id&&candidate?.id===other
    &&card.password===password&&candidate.password===password&&card.name===candidate.name;
}

export function cachedCardDetail(cache:Record<number,CardDetail>,catalog:Catalog,id:number,password:number){
  const valid=(d:CardDetail)=>d?.password===password&&typeof d.description==='string'&&typeof d.types==='string'&&typeof d.name==='string';
  const direct=cache[id];
  if(valid(direct)&&direct.id===id)return direct;
  const match=Object.values(cache).find(d=>valid(d)&&samePrintGroup(catalog,id,d.id,password));
  if(match)return {...match,id};
}

function matchesDetail(raw:any,id:number,password:number,catalog:Catalog){
  if(!Number.isSafeInteger(raw?.cid)||raw.cid<=0||!isCardPassword(raw.id))return false;
  if(raw.id===password&&raw.cid===id)return true;
  const card=catalog[id];
  if(card?.id!==id||card.password!==password)return false;
  const alternate=Array.isArray(card.alternatePasswords)&&card.alternatePasswords.includes(raw.id);
  if(raw.id!==password&&!alternate)return false;
  if(raw.cid===id||samePrintGroup(catalog,id,raw.cid,password))return true;
  // MD can allocate a temporary ID before the regular print is released.
  // Require the exact MD name and the same password, with no conflicting ID.
  const other=catalog[raw.cid];
  // Crimson Nova Trinity uses two translations for its MD and OCG prints.
  const translatedPrint=id===3133&&raw.cid===12523&&password===72664875&&other?.password===password;
  return raw.id===password&&(!other||translatedPrint)
    &&typeof raw.text?.md_name==='string'&&raw.text.md_name===card.name;
}

export function parseCardDetail(raw:any,id:number,password:number,catalog:Catalog={}):CardDetail {
  if(!matchesDetail(raw,id,password,catalog)||typeof raw?.text?.desc!=='string'||typeof raw?.text?.types!=='string')throw Error('卡片资料不匹配或缺失');
  const name=raw.text.md_name||raw.text.sc_name||raw.text.name;
  if(typeof name!=='string'||!name||raw.text.desc.length>30000||raw.text.types.length>2000)throw Error('卡片资料格式无效');
  return {id,password,name,types:raw.text.types,description:raw.text.desc,image:`https://cdn.233.momobako.com/ygopro/pics/${password}.jpg!half`,source:`https://ygocdb.com/card/${raw.id}`};
}
function* detailPasswords(id:number,password:number,catalog:Catalog){
  yield password;
  const card=catalog[id];
  if(card?.id!==id||card.password!==password||!Array.isArray(card.alternatePasswords))return;
  const seen=new Set([password]);
  for(const alternate of card.alternatePasswords){
    if(!isCardPassword(alternate)||seen.has(alternate))continue;
    seen.add(alternate);
    yield alternate;
  }
}

export async function downloadCardDetail(id:number,password:number,fetcher:CatalogFetch,catalog:Catalog={}):Promise<CardDetail>{
  if(!Number.isInteger(id)||id<=0||!isCardPassword(password))throw Error('卡片编号无效，请更新卡片属性后重试');
  const signal=AbortSignal.timeout(15000);
  for(const lookup of detailPasswords(id,password,catalog)){
    const url=`https://ygocdb.com/api/v0/card/${lookup}`;
    const response=await fetcher(url,{redirect:'manual',signal});
    if(response.url&&response.url!==url)break;
    if(response.status===404)continue;
    if(!response.ok)break;
    // Only the lookup changes. Validate and display the original MD print.
    return parseCardDetail(await response.json(),id,password,catalog);
  }
  throw Error('卡片资料暂时无法获取，请重试');
}
