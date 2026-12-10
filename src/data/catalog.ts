import type {Card} from '../domain/model.js';
export function isCardPassword(value: unknown): value is number {
  return typeof value==='number' && Number.isInteger(value) && value>0 && value<1000000000;
}
export function parseCatalog(raw: unknown): Record<number,Card> {
  if(!Array.isArray(raw))throw Error('卡片数据库格式错误');
  const result:Record<number,Card>={};
  for(const v of raw){
    // Official dataset includes a single empty id=0 sentinel; it is not a playable card.
    if(v?.id===0&&v.name===''&&v.kind===0&&v.level===0)continue;
    if(!v || !Number.isSafeInteger(v.id) || v.id<=0 || typeof v.name!=='string' || !v.name.trim() || !Number.isInteger(v.kind) || v.kind<0)throw Error('卡片数据库条目无效');
    const kind=[2,3,39,41,48,50,51].includes(v.kind)?'fusion':[22,23,34].includes(v.kind)?'xyz':'other';
    const value=kind==='other'?0:v.level;
    if(!Number.isInteger(value)||value<0||value>99)throw Error('卡片等级／阶级无效');
    result[v.id]={id:v.id,name:v.name,kind,value,...(v.kind===13?{category:'spell' as const,fieldSpell:v.spell_type===2}:v.kind===14?{category:'trap' as const}:v.kind!==10?{category:'monster' as const}:{}),...(isCardPassword(v.ydk_id)?{password:v.ydk_id}:{})};
    if(Number.isInteger(v.rarity)&&v.rarity>=1&&v.rarity<=4)result[v.id].rarity=['N','R','SR','UR'][v.rarity-1];
  }
  return result;
}
