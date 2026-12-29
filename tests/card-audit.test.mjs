import test from 'node:test';
import assert from 'node:assert/strict';
import {auditCards} from '../scripts/audit-card-details.mjs';

const known={id:3409,name:'召唤师 阿莱斯特',kind:1,ydk_id:86120752,alt_ydk_ids:[86120751],rarity:4};
const text={types:'怪兽',desc:'效果'};
const archive={3409:{id:86120751,cid:3409,md_name:known.name,text}};
const images='86120752.webp:123,456,abc';
const pending=[
  {id:3123,name:'邪心教典',kind:13,ydk_id:100461002,rarity:null},
  {id:3124,name:'向未来的希望－永望荣合',kind:14,ydk_id:100461003,rarity:null}
];

test('unrated prints stay visible outside the missing count until assigned rarity',async()=>{
  const rows=[known,...pending,{...known,id:3500,rarity:null},
    {id:3001,name:'未知',kind:0},{id:4000,name:'衍生物',kind:10},{id:4001,name:'相剑衍生物',kind:49}];
  const {released,excluded}=await auditCards(rows,archive,images);
  assert.equal(released.total,1);
  assert.deepEqual(released.issues,[]);
  assert.equal(excluded.tokens,2);
  assert.equal(excluded.placeholders,1);
  assert.deepEqual(excluded.unrated.map(c=>[c.id,c.sameNameReleased]),[[3123,false],[3124,false],[3500,true]]);
  const updated=await auditCards([known,...pending.map(c=>({...c,rarity:1}))],archive,images);
  assert.equal(updated.released.total,3);
  assert.deepEqual(updated.released.issues.map(c=>c.id),[3123,3124]);
});

test('a released print cannot disappear from the audit for lack of password or artwork',async()=>{
  const {released}=await auditCards([known,{...known,id:3500,ydk_id:null}],archive,'86120751.webp:1');
  assert.deepEqual(released.issues.map(c=>c.errors),[['卡图未确认'],['无有效主密码']]);
  assert.deepEqual(released.fallback[0].lookups,[86120752,86120751]);
});

test('direct lookup evidence overrides archive misses without weakening identity checks',async()=>{
  const probe={password:86120752,status:200,body:{id:86120751,cid:3409,text:{...text,md_name:known.name}}};
  const {released}=await auditCards([known],archive,images,[probe]);
  assert.equal(released.probed,1);
  assert.deepEqual(released.fallback,[]);
  assert.deepEqual(released.issues,[]);
  const wrong={...probe,body:{...probe.body,cid:123}};
  const failed=await auditCards([known],archive,images,[wrong]);
  assert.deepEqual(failed.released.issues[0].lookups,[86120752]);
  assert.match(failed.released.issues[0].errors[0],/不匹配/);
});
