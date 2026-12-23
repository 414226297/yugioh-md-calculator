import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCatalog} from '../dist/data/catalog.js';
import {cachedCardDetail,downloadCardDetail,parseCardDetail} from '../dist/data/card-detail.js';
const raw={id:94344242,cid:12307,text:{md_name:'电子光虫－焊接网蜘蛛',types:'[怪兽|效果] 昆虫/光\n[★3] 500/1500',desc:'①：效果\n②：效果'}};
test('catalog preserves password mapping and detail identity is checked against both IDs',()=>{
 assert.equal(parseCatalog([{id:12307,name:'蜘蛛',kind:1,level:3,ydk_id:94344242}])[12307].password,94344242);
 assert.equal(parseCardDetail(raw,12307,94344242).description,raw.text.desc);
 for(const bad of [{...raw,id:1},{...raw,cid:1},{...raw,text:{name:'卡'}}])assert.throws(()=>parseCardDetail(bad,12307,94344242));
});
test('detail fetch uses fixed endpoint, rejects redirects and invalid identifiers',async()=>{
 const detail=await downloadCardDetail(12307,94344242,async(url,options)=>{assert.equal(url,'https://ygocdb.com/api/v0/card/94344242');assert.equal(options.redirect,'manual');return new Response(JSON.stringify(raw));});
 assert.match(detail.image,/94344242.jpg!half$/);
 await assert.rejects(downloadCardDetail(12307,94344242,async()=>new Response(null,{status:302,headers:{location:'https://other.invalid'}})));
 await assert.rejects(downloadCardDetail(12307,NaN,async()=>{throw Error('should not fetch');}),/编号无效/);
});

test('Light and Darkness alternate prints use verified canonical text online and offline',async()=>{
 const name='光与暗的战士 混沌士兵',password=70405001;
 const catalog=parseCatalog([3191,22977,23034].map(id=>({id,name,kind:1,ydk_id:password})));
 const response={id:password,cid:22977,text:{md_name:name,types:'仪式',desc:'效果'}};
 const canonical=parseCardDetail(response,22977,password);
 for(const id of [3191,23034]){
  const detail=await downloadCardDetail(id,password,async()=>Response.json(response),catalog);
  assert.deepEqual(detail,{...canonical,id});
  assert.deepEqual(cachedCardDetail({22977:canonical},catalog,id,password),detail);
  assert.throws(()=>parseCardDetail(response,id,password,{}));
  for(const change of [{password:1},{name:'另一张卡'}]){
   const mismatch={...catalog,22977:{...catalog[22977],...change}};
   assert.throws(()=>parseCardDetail(response,id,password,mismatch));
   assert.equal(cachedCardDetail({22977:canonical},mismatch,id,password),undefined);
  }
 }
 assert.equal(canonical.id,22977);
});

test('early MD IDs require matching name and password when the official ID is absent',()=>{
 const card={id:3105,name:'真红眼超越黑龙',kind:1,ydk_id:17242022};
 const catalog=parseCatalog([card]);
 const result={cid:23358,id:card.ydk_id,text:{md_name:card.name,types:'怪兽',desc:'效果'}};
 assert.equal(parseCardDetail(result,3105,card.ydk_id,catalog).id,3105);
 assert.throws(()=>parseCardDetail({...result,text:{...result.text,md_name:'另一张卡'}},3105,card.ydk_id,catalog));
 assert.throws(()=>parseCardDetail(result,3105,card.ydk_id,{...catalog,23358:{password:123}}));
 assert.throws(()=>parseCardDetail({...result,id:1},3105,card.ydk_id,catalog));
});
test('alternate art accepts only catalogued passwords and keeps its own image',()=>{
 const catalog=parseCatalog([{id:3409,name:'召唤师 阿莱斯特',kind:1,ydk_id:86120752,alt_ydk_ids:[86120751,null,-1]},
  {id:12843,name:'召唤师 阿莱斯特',kind:1,ydk_id:86120752}]);
 const result={cid:12843,id:86120751,text:{md_name:'召唤师 阿莱斯特',types:'怪兽',desc:'效果'}};
 const detail=parseCardDetail(result,3409,86120752,catalog);
 assert.equal(detail.password,86120752);
 assert.match(detail.image,/86120752.jpg/);
 assert.throws(()=>parseCardDetail({...result,id:86120750},3409,86120752,catalog));
 assert.throws(()=>parseCardDetail({...result,cid:9999},3409,86120752,catalog));
});
test('broken picture mappings use verified replacements until upstream changes',()=>{
 const input=[{id:3125,ydk_id:101403030},{id:4749,ydk_id:81480461,alt_ydk_ids:[81480460]},{id:22330,ydk_id:101303084,alt_ydk_ids:[22984000]}];
 const cards=parseCatalog(input.map(c=>({...c,kind:1,name:'测试'})));
 assert.deepEqual(input.map(c=>cards[c.id].password),[10000100,81480460,22984000]);
 assert.equal(parseCatalog([{id:3125,ydk_id:12345,name:'测试',kind:1}])[3125].password,12345);
});
