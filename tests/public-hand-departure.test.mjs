import test from 'node:test';
import assert from 'node:assert/strict';
import {readActions,readActionsIncremental} from '../dist/reader/native-reader.js';
import {handChange,PublicHandTracker} from '../dist/reader/public-hand.js';
import {publicHand} from '../dist/domain/public-hand.js';
import {scene} from './fixtures/scenes.mjs';
import {DuelStore} from '../dist/domain/store.js';
import {handOverlayEntries} from '../dist/domain/overlay-layout.js';
const ref=o=>({get:k=>o[k]});
const list=a=>ref({_size:a.length,_items:{at:i=>a[i],getBaseAddress:()=>65536}});
const hidden=o=>({get:k=>{if(k==='dataint')throw Error('hidden source identity read');return o[k];}});
const action=(code,from,to,bits=5,player=1)=>ref({datal:hidden({datatype:1,databyte0:from,databyte1:player}),datac:ref({datatype:3,databyte1:code}),datar:ref({datatype:to===null?0:1,databyte0:to,databyte1:player,boolbits:bits})});
function log(rows){
 const base=[],names=[],actions=[],batches=[],chains=[];
 for(const row of rows){
  if(row.name!==undefined){base.push(ref({loglabel:'ShowCardName',dataindex:names.length}));names.push(ref({cardid:row.name,team:false}));}
  else if(row.chain){base.push(ref({loglabel:'ShowChain',dataindex:chains.length}));chains.push(ref(row.chain));}
  else if(row.action){base.push(ref({loglabel:'ShowAction',dataindex:actions.length}));actions.push(row.action);}
  else if(row.batch){base.push(ref({loglabel:'CardMoveMulti',dataindex:batches.length}));batches.push(ref({actionDatas:list(row.batch)}));}
  else base.push(ref({loglabel:row.label??'SeparateLine',dataindex:0}));
 }
 return ref({m_LogBaseItemList:list(base),m_DataList_ShowCardName:list(names),m_DataList_ShowAction:list(actions),m_DataList_MoveMulti:list(batches),m_DataList_ShowChain:list(chains)});
}

const view=(events,count)=>publicHand({...scene(),logLength:100,counts:{...scene().counts,opponentHand:count},publicHandEvents:events});
const talent = {chain:{type:1,cardid:15296,team:true}};

test('our Triple Tactics Talent deducts only the named selection, including one copy of duplicates',()=>{
 for(const myTeam of [0,1])for(const selected of [100,200]){
  const opponent=1-myTeam;
  const rows=[talent,{name:selected},{action:action(23,13,null,5,opponent)},
   {batch:[action(33,13,15,5,opponent)]}];
  const full=readActions(log(rows),myTeam);
  assert.equal(full.handChanges.find(c=>c.type==='leave')?.cardId,selected);
  let history=null;
  for(let length=1;length<=rows.length;length++){
   const partial=readActionsIncremental(log(rows.slice(0,length)),myTeam,'talent',history);
   assert.deepEqual(partial.result,readActions(log(rows.slice(0,length)),myTeam));
   history=partial.history;
  }
  const tracker=new PublicHandTracker();
  tracker.update('talent',3,4,[100,100,200,300],[],1);
  const events=tracker.update('talent',4,3,[],full.handChanges,2);
  assert.deepEqual(view(events,3).cards,selected===100?[{id:100,count:1},{id:200,count:1},{id:300,count:1}]:[{id:100,count:2},{id:300,count:1}]);
  assert.deepEqual(view(events,3).uncertainCards,[]);
 }
});

test('a reveal, interrupted selection, ambiguous batch or different resolution cannot name a Talent return',()=>{
 const pick={action:action(23,13,null)}, back={action:action(33,13,15)};
 for(const rows of [
  [talent,{name:200},{action:action(31,13,null)},back],
  [talent,{name:200},pick,{label:'ShowTag'},back],
  [talent,{name:200},pick,{label:'SeparateLine'},back],
  [talent,{name:200},pick,{chain:{type:3}},back],
  [talent,{name:200},pick,{name:300},pick,back],
  [talent,{name:200},{batch:[pick.action,pick.action]},back],
  [talent,{name:200},pick,{batch:[back.action,back.action]}],
  [{chain:{...talent.chain,team:false}},{name:200},pick,back],
  [{chain:{...talent.chain,type:0}},{name:200},pick,back],
  [{chain:{...talent.chain,cardid:14907}},{name:200},pick,back],
  [talent,pick,back],
 ]){
  const changes=readActions(log(rows),0).handChanges;
  const leaves=changes.filter(c=>c.type==='leave');
  assert.ok(leaves.length);
  assert.ok(leaves.every(c=>c.cardId===undefined));
 }
 const named=readActions(log([talent,{name:200},pick,{name:300},back]),0);
 assert.equal(named.handChanges.find(c=>c.type==='leave').cardId,300);
});

test('Talent return keeps the other cards across count-first and log-first frames',()=>{
 const all=[100,100,200,300], remaining=[100,100,300];
 for(const order of ['same','count-first','log-first','visible-count-first','visible-log-first']){
  const rows=[talent,{name:200},{action:action(23,13,null)}];
  // When the remaining hand itself stays visible there need not be a named selection.
  if(order==='visible-count-first') rows.splice(1);
  const returned=[...rows,{action:action(33,13,15)}],store=new DuelStore();
  let tick=10;
  const frame=(entries,count,cards)=>{
   const data=readActions(log(entries),0);
   store.accept({...scene(),timestamp:++tick,logLength:data.logLength,counts:{...scene().counts,opponentHand:count},
    publicHandObservation:{cards,changes:data.handChanges,talentsResolution:data.talentsResolution}});
   return store.view(tick);
  };
  frame(rows,4,all);
  if(order==='count-first')frame(rows,3,[]);
  if(order==='visible-count-first'){
   assert.deepEqual(frame(rows,3,remaining).publicHand.uncertainCards,[]);
   frame(rows,3,[]);
  }
  if(order==='log-first'||order==='visible-log-first')frame(returned,4,order==='log-first'?[]:all);
  for(let i=0;i<2;i++){
   const state=frame(returned,3,[]);
   assert.deepEqual(state.publicHand.cards,[{id:100,count:2},{id:300,count:1}],order);
   assert.deepEqual(state.publicHand.uncertainCards,[],order);
   assert.ok(handOverlayEntries(state.publicHand,3).every(card=>!card.possible));
  }
 }
});

test('an anonymous Talent return preserves only provable copies, and a late named return repairs a count discrepancy',()=>{
 for(const named of [false,true]){
  const tracker=new PublicHandTracker(),start=[talent],all=[100,100,200,300];
  const result=(rows,count,cards,now)=>{
   const data=readActions(log(rows),0);
   return tracker.update('talent-late',data.logLength,count,cards,data.handChanges,now,true,undefined,{},true,undefined,data.talentsResolution);
  };
  result(start,4,all,0);
  result(start,3,[],100);
  result(start,3,[],2000);
  const rows=[...start,...(named?[{name:200}]:[]),{action:action(33,13,15)}];
  const events=result(rows,3,[],2100);
  assert.deepEqual(view(events,3).cards,named?[{id:100,count:2},{id:300,count:1}]:[{id:100,count:1}]);
  assert.equal(view(events,3).uncertainCards.length,named?0:3);
  assert.deepEqual(result(rows,3,[],2200),events);
 }
});


test('a delayed hand count resolves the same logged Talent return after the animation timeout',()=>{
 for(const visible of [[],[100,100,200,300]]){
  const t=new PublicHandTracker(),changes=[{key:'3:0',index:3,type:'leave',cardId:200,talentsReturn:0}];
  t.update('late-count',3,4,[100,100,200,300],[],0);
  t.update('late-count',4,4,visible,changes,100);
  t.update('late-count',4,4,visible,changes,2000);
  t.update('late-count',4,4,[],changes,2200);
  const final=t.update('late-count',4,3,[],changes,2500);
  assert.deepEqual(view(final,3).cards,[{id:100,count:2},{id:300,count:1}]);
  assert.deepEqual(view(final,3).uncertainCards,[]);
  assert.deepEqual(t.update('late-count',4,3,[],changes,2600),final);
 }
});

test('setting a hidden monster from four cards retains public hand candidates in overlays',()=>{
 for(const known of [[100,200],[100,100]]){
  const store=new DuelStore(),base=scene();
  store.catalog={100:{id:100,category:'monster'},200:{id:200,category:'monster'}};
  const snap=(count,cards,changes,logLength)=>({...base,busy:false,logLength,counts:{...base.counts,opponentHand:count},publicHandObservation:{cards,changes}});
  store.accept(snap(4,known,[],1));
  const before=handOverlayEntries(store.view().publicHand,4);
  // The hidden source throws if anyone attempts to inspect its identity.
  const changes=handChange(action(36,13,2,9),1,0,0);
  assert.equal(changes[0].cardId,undefined);
  store.accept(snap(3,[],changes,2));
  const hand=store.view().publicHand;
  assert.deepEqual(hand.cards,known[0]===known[1]?[{id:100,count:1}]:[]);
  assert.deepEqual(hand.uncertainCards,known[0]===known[1]?[{id:100,count:1}]:[{id:100,count:1},{id:200,count:1}]);
  const after=handOverlayEntries(hand,3);
  assert.deepEqual(after.map(c=>c.slot),before.map(c=>c.slot));
  assert.deepEqual(after.map(c=>c.possible),known[0]===known[1]?[false,true]:[true,true]);
  store.accept(snap(3,[],changes,2));
  assert.deepEqual(handOverlayEntries(store.view().publicHand,3),after);
  assert.deepEqual(handOverlayEntries(hand,0),[]);
  assert.equal(handOverlayEntries(hand,1).length,1);
  // Subsequent public evidence consumes the known identity, not all records.
  store.accept(snap(2,[],[...changes,{key:'2:0',index:2,type:'leave',cardId:100}],3));
  const remaining=handOverlayEntries(store.view().publicHand,2);
  assert.equal(remaining.length,1);
  assert.equal(remaining[0].id,known[1]);
 }
});

test('public face-up return enters once, preserves duplicate copies and can leave again',()=>{
 // Actual 2026-10-18 public return #235: source 2/bits13 -> hand13/bits9.
 const bounce=ref({datal:hidden({datatype:1,databyte0:2,databyte1:1,boolbits:13}),datac:ref({datatype:3,databyte1:33}),datar:ref({datatype:1,databyte0:13,databyte1:1,boolbits:9})});
 const changes=readActions(log([{label:'SeparateLine'},{name:12307},{action:bounce}]),0).handChanges;
 assert.equal(changes[0].cardId,12307);
 const tracker=new PublicHandTracker();tracker.update('bounce',1,1,[12307],[],0);
 const events=tracker.update('bounce',3,2,[],changes,1);
 assert.deepEqual(view(events,2).cards,[{id:12307,count:2}]);
 assert.deepEqual(view(tracker.update('bounce',3,2,[],changes,2),2).cards,[{id:12307,count:2}]);
 assert.deepEqual(view(tracker.update('bounce',4,1,[],[...changes,{key:'3:0',index:3,type:'leave',cardId:12307}],3),1).cards,[{id:12307,count:1}]);
});

test('return without a public name never reads hidden source identities',()=>{
 for(const bits of [undefined,9,1]){
  const bounce=ref({datal:hidden({datatype:1,databyte0:2,databyte1:1,boolbits:bits}),datac:ref({datatype:3,databyte1:33}),datar:ref({datatype:1,databyte0:13,databyte1:1,boolbits:9})});
  assert.equal(handChange(bounce,2,0,0)[0].cardId,undefined);
 }
});

// Observed public schema: hand(13) -> monster(3), SPSUMMON(3), rightBits=7;
// adjacent ShowCardName is Digital Bug Cocoondenser (12305).
test('public special summon removes exactly Cocoondenser, not the effect owner or other hand cards',()=>{
 const data=readActions(log([{label:'SeparateLine'},{name:12307},{action:action(11,2,null)},{name:12305},{action:action(3,13,3,7)}]),0);
 assert.deepEqual(data.handChanges,[{key:'4:0',index:4,type:'leave',cardId:12305}]);
 const tracker=new PublicHandTracker();tracker.update('a',1,3,[12305,12307,100],[],0);
 const after=tracker.update('a',5,2,[],data.handChanges,1000);
 assert.deepEqual(view(after,2).cards,[{id:100,count:1},{id:12307,count:1}]);assert.deepEqual(view(after,2).uncertainCards,[]);
 assert.deepEqual(view(tracker.update('a',5,2,[],data.handChanges,1500),2),view(after,2));
});
test('a public departure consumes one duplicate and removes an uncertain copy too',()=>{
 const tracker=new PublicHandTracker();tracker.update('a',1,3,[12305,12305,100],[],0);
 const move={key:'1:0',index:1,type:'leave',cardId:12305};
 assert.deepEqual(view(tracker.update('a',2,2,[],[move],500),2).cards,[{id:100,count:1},{id:12305,count:1}]);
 const events=[{key:'r',index:0,type:'reveal',cards:[12305,100]},{key:'u',index:1,type:'invalidate'},{key:'l',index:2,type:'leave',cardId:12305}];
 assert.deepEqual(view(events,1).uncertainCards,[{id:100,count:1}]);
});
test('spell activation from hand to field is a departure, in-hand effect and card selection are not',()=>{
 const data=readActions(log([{name:5236},{action:action(11,13,9)},{name:100},{action:action(11,13,null)},{name:100},{action:action(23,13,7)}]),0);
 assert.deepEqual(data.handChanges,[{key:'1:0',index:1,type:'leave',cardId:5236}]);
});
test('public graveyard departures can match names without inspecting source identities',()=>{
 for(const code of [24,25])assert.deepEqual(handChange(action(code,13,16),1,0,0,ref({cardid:12305})),[{key:'1:0',index:1,type:'leave',cardId:12305}]);
});
test('hidden movements without public name rows stay anonymous',()=>{
 const forbidden={get:()=>{throw Error('name read for hidden/non-public action');}};
 for(const [code,to,bits] of [[13,7,9],[14,7,9],[36,2,9],[33,15,1],[3,2,9]]){
  const result=handChange(action(code,13,to,bits),1,0,0);
  assert.equal(result[0].type,'leave');assert.equal(result[0].cardId,undefined);
 }
 assert.equal(handChange(action(3,13,2),1,0,0)[0].cardId,undefined);
 for(const id of [0,-1,65536,undefined])assert.equal(handChange(action(3,13,2),1,0,0,ref({cardid:id}))[0].cardId,undefined);
 assert.deepEqual(handChange(action(1,13,null),1,0,0,forbidden).map(c=>c.type),['enter']);
});
test('an old effect name cannot leak across separators or be assigned to multiple moves',()=>{
 const data=readActions(log([{name:12307},{label:'SeparateLine'},{action:action(3,13,3,7)},{name:12305},{batch:[action(3,13,1),action(3,13,2)]}]),0);
 assert.equal(data.handChanges.length,3);assert.equal(data.handChanges.every(c=>c.cardId===undefined),true);
});
test('field-to-material movements following a summon do not remove another hand copy',()=>{
 const data=readActions(log([{name:12305},{action:action(3,13,3,7)},{name:12305},{action:action(28,3,5,133)},{name:12305},{action:action(30,18,null)}]),0);
 const departures=data.handChanges.filter(c=>c.type==='leave');
 assert.equal(departures.length,1);assert.equal(departures[0].cardId,12305);
 assert.equal(data.handChanges.filter(c=>c.type==='fieldReveal').length,1);
});

test('recorded chain return and hand-to-material sequence adds and removes the exact public card',()=>{
 const returned=ref({datal:hidden({datatype:1,databyte0:3,databyte1:1,boolbits:15}),datac:ref({datatype:3,databyte1:33}),datar:ref({datatype:1,databyte0:13,databyte1:1,boolbits:9})});
 const rows=[{label:'ShowChain'},{name:12305},{action:returned}];
 const tracker=new PublicHandTracker();tracker.update('chain',1,1,[100],[],0);
 let changes=readActions(log(rows),0).handChanges;
 assert.deepEqual(changes,[{key:'2:0:monster',index:2,type:'fieldReveal',slot:3,cardId:12305},{key:'2:0',index:2,type:'enter',cardId:12305}]);
 assert.deepEqual(view(tracker.update('chain',3,2,[],changes,1),2).cards,[{id:100,count:1},{id:12305,count:1}]);
 rows.push({name:12336},{action:action(11,12,null)},{label:'ShowChain'},{name:12305},{action:action(28,13,5,133)});
 changes=readActions(log(rows),0).handChanges;
 const result=tracker.update('chain',rows.length,1,[],changes,2);
 assert.deepEqual(view(result,1).cards,[{id:100,count:1}]);assert.deepEqual(view(result,1).uncertainCards,[]);
 assert.deepEqual(tracker.update('chain',rows.length,1,[],changes,3),result);
});

test('material departure consumes one recorded duplicate and does not use stale effect owner names',()=>{
 const tracker=new PublicHandTracker();tracker.update('mat',1,3,[12305,12305,100],[],0);
 const data=readActions(log([{label:'ShowChain'},{name:12305},{action:action(28,13,5,133)}]),0);
 assert.deepEqual(view(tracker.update('mat',3,2,[],data.handChanges,1),2).cards,[{id:100,count:1},{id:12305,count:1}]);
 const anonymous=readActions(log([{name:12336},{label:'ShowChain'},{action:action(28,13,5,133)}]),0).handChanges;
 assert.equal(anonymous[0].type,'leave');assert.equal(anonymous[0].cardId,undefined);
 const forbidden={get:()=>{throw Error('non-public material name');}};
 assert.equal(handChange(action(28,13,5,129),1,0,0)[0].cardId,undefined);
 assert.equal(handChange(action(33,13,15,133),1,0,0)[0].cardId,undefined);
});

test('public log names identify every supported hand departure independently of destination visibility flags',()=>{
 const movements=[2,3,4,5,6,7,8,9,13,14,15,18,20,21,22,24,25,26,27,28,29,33,34,35,36,39,49,51];
 for(const code of movements)for(const to of [0,5,7,12,14,15,16,17,18])for(const bits of [1,5,7,9,13,15,129,133]){
  const result=handChange(action(code,13,to,bits),1,0,0,ref({cardid:12305}));
  assert.equal(result[0].type,'leave',`${code}/${to}/${bits}`);assert.equal(result[0].cardId,12305);
  const tracker=new PublicHandTracker();tracker.update('matrix',1,2,[12305,100],[],0);
  const events=tracker.update('matrix',2,1,[],result,1);
  assert.deepEqual(view(events,1).cards,[{id:100,count:1}]);
  assert.deepEqual(tracker.update('matrix',2,1,[],result,2),events);
 }
});

test('a valid public name does not turn selection, an in-hand effect or malformed coordinates into departures',()=>{
 const forbidden={get:()=>{throw Error('non-movement name access');}};
 for(const code of [0,10,12,16,17,19,23,30,31,32,37,38,40])assert.deepEqual(handChange(action(code,13,7),1,0,0,forbidden),[]);
 assert.deepEqual(handChange(action(11,13,null),1,0,0,forbidden),[]);
 for(const to of [-1,19,NaN])assert.equal(handChange(action(33,13,to),1,0,0,forbidden)[0].type,'invalidate');
 assert.equal(handChange(action(99,13,16),1,0,0,forbidden)[0].type,'invalidate');
});

test('one-item batches use adjacent public names while multi-card batches remain anonymous',()=>{
 const single=readActions(log([{name:12305},{batch:[action(33,13,15,1)]}]),0);
 assert.equal(single.handChanges[0].cardId,12305);
 const multiple=readActions(log([{name:12305},{batch:[action(33,13,15,1),action(33,13,15,1)]}]),0);
 assert.equal(multiple.handChanges.length,2);assert.equal(multiple.handChanges.every(c=>c.cardId===undefined),true);
});
