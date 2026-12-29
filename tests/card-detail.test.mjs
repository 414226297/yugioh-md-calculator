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

const endpoint='https://ygocdb.com/api/v0/card/';
const aleister={id:3409,name:'召唤师 阿莱斯特',kind:1,ydk_id:86120752,alt_ydk_ids:[86120751]};
const prints=parseCatalog([aleister,{...aleister,id:12843}]);
const canonical={cid:12843,id:86120751,text:{md_name:aleister.name,types:'怪兽',desc:'效果'}};
const missing=()=>new Response(null,{status:404});

test('a primary lookup returning a canonical ID succeeds without another request',async()=>{
 const urls=[];
 const detail=await downloadCardDetail(3409,86120752,async url=>{
  urls.push(url);
  return Response.json({...canonical,altart:86120752});
 },prints);
 assert.deepEqual(urls,[endpoint+86120752]);
 assert.equal(detail.source,'https://ygocdb.com/card/86120751');
});

test('404 retries confirmed art with the original identity, image, cache key and shared deadline',async()=>{
 const calls=[];
 const detail=await downloadCardDetail(3409,86120752,async(url,options)=>{
  calls.push({url,...options});
  return calls.length===1?missing():Response.json(canonical);
 },prints);
 assert.deepEqual(calls.map(c=>c.url),[endpoint+86120752,endpoint+86120751]);
 assert.ok(calls.every(c=>c.redirect==='manual'&&c.signal instanceof AbortSignal&&c.signal===calls[0].signal));
 assert.equal(detail.id,3409);
 assert.equal(detail.password,86120752);
 assert.equal(detail.image,'https://cdn.233.momobako.com/ygopro/pics/86120752.jpg!half');
 assert.equal(detail.source,'https://ygocdb.com/card/86120751');
 assert.equal(cachedCardDetail({3409:detail},prints,3409,86120752),detail);
});

test('404 tries valid distinct passwords in catalog order and stops at first success',async()=>{
 const urls=[];
 const card={...prints[3409],alternatePasswords:[null,-1,0,0.5,1e9,'2',86120752,3,3,86120751,4]};
 await downloadCardDetail(3409,86120752,async url=>{
  urls.push(url);
  return url===endpoint+86120751?Response.json(canonical):missing();
 },{...prints,3409:card});
 assert.deepEqual(urls,[endpoint+86120752,endpoint+3,endpoint+86120751]);
});

test('no guesses for the two v0.3.5 gaps, stale rows or malformed lists',async()=>{
 const gaps=parseCatalog([
  {id:3123,name:'邪心教典',kind:13,ydk_id:100461002,alt_ydk_ids:[]},
  {id:3124,name:'向未来的希望－永望荣合',kind:14,ydk_id:100461003,alt_ydk_ids:[]}
 ]);
 for(const [id,password,catalog] of [
  [3123,100461002,gaps],[3124,100461003,gaps],[3409,86120752,{}],
  ...[{id:1},{password:1},{alternatePasswords:'123'}].map(change=>[3409,86120752,{3409:{...prints[3409],...change}}])
 ]){
  const urls=[];
  await assert.rejects(downloadCardDetail(id,password,async url=>{urls.push(url);return missing();},catalog),/暂时无法获取/);
  assert.deepEqual(urls,[endpoint+password]);
 }
});

test('exhausted alternatives never restore an overridden broken art password',async()=>{
 const catalog=parseCatalog([{id:4749,name:'左轮枪龙',kind:1,ydk_id:81480461,alt_ydk_ids:[81480460]}]);
 const urls=[];
 await assert.rejects(downloadCardDetail(4749,catalog[4749].password,async url=>{
  urls.push(url);
  return missing();
 },catalog),/暂时无法获取/);
 assert.deepEqual(urls,[endpoint+81480460]);
 urls.length=0;
 await assert.rejects(downloadCardDetail(3409,86120752,async url=>{
  urls.push(url);
  return missing();
 },prints),/暂时无法获取/);
 assert.deepEqual(urls,[endpoint+86120752,endpoint+86120751]);
});

test('only a 404 from the requested URL permits another lookup',async()=>{
 const catalog={...prints,3409:{...prints[3409],alternatePasswords:[86120751,2]}};
 for(const fail of [
  ...[302,403,429,500].map(status=>()=>new Response(null,{status})),
  ()=>({ok:false,status:404,url:'https://other.invalid/'}),
  ()=>({ok:true,status:200,url:'https://other.invalid/',json:async()=>canonical}),
  ()=>{throw Error('network');},()=>new Response('invalid'),
  ()=>Response.json({...canonical,cid:9999}),()=>Response.json({...canonical,id:123}),
  ()=>Response.json({...canonical,text:{}})
 ]){
  for(const after404 of [false,true]){
   const urls=[];
   await assert.rejects(downloadCardDetail(3409,86120752,async url=>{
    urls.push(url);
    return after404&&urls.length===1?missing():fail();
   },catalog));
   assert.deepEqual(urls,after404?[endpoint+86120752,endpoint+86120751]:[endpoint+86120752]);
  }
 }
});
