import type {HandChange} from '../domain/model.js';
import type {Ref} from './collections.js';
export type {HandChange} from '../domain/model.js';
export {PublicHandTracker} from '../domain/public-hand-tracker.js';
const movement=new Set([2,3,4,5,6,7,8,9,13,14,15,18,20,21,22,24,25,26,27,28,29,33,34,35,36,39,46,47,48,49,50,51,52]);
const stationary=new Set([0,10,11,12,16,17,19,23,30,31,32,37,38,40]);

/** Read no identity at all unless the game's hand-display flag is explicitly open. */
export function visibleHand(hand:Ref[]):number[]{
  const cards:number[]=[];
  for(const entry of hand){
    const hidden=entry.get('m_IsHide');
    if(hidden===true)continue;
    if(hidden!==false)throw Error('公开手牌显示状态无法确认');
    const id=entry.get('m_Mrk');
    if(!Number.isInteger(id)||id<=0||id>65535)throw Error('公开手牌编号无法确认');
    cards.push(id);
  }
  return cards;
}

/** Identity comes from the game's adjacent public name row, never a hidden
 * operand. A hidden destination does not undo a name already shown in the log. */
function publicCardName(name?:Ref):number|undefined {
  const id=name?.get('cardid');
  return Number.isInteger(id)&&id>0&&id<=65535?id:undefined;
}

export type TalentsSelection = {resolution:number;selectionSeen:boolean;selectedId?:number};
type TalentsReturn = {resolution:number;selectedId?:number};

/** Only our resolving Triple Tactics Talent can pair this public hand selection
 * with the immediately following single return to the opponent's main deck. */
export class TalentsHandLog {
  state?:TalentsSelection;
  constructor(private myTeam:number,previous?:TalentsSelection){
    if(previous)this.state={...previous};
  }
  row(label:string,index:number,chain:Ref|undefined,items:(Ref|undefined)[],publicName?:Ref):TalentsReturn|undefined{
    if(label==='ShowChain'){
      this.state=undefined;
      if(chain?.get('type')===1&&chain.get('cardid')===15296){
        const team=chain.get('team');
        if(team===true||team===this.myTeam)this.state={resolution:index,selectionSeen:false};
      }
      return;
    }
    const state=this.state;
    if(!state)return;
    const selectedId=state.selectedId;
    delete state.selectedId;
    if(label==='ShowCardName'||label==='ShowText'||label==='ShowTag'||label==='CardMoveMultiHeader')return;
    if((label!=='ShowAction'&&label!=='CardMoveMulti')||items.length!==1||!items[0]){
      this.state=undefined;return;
    }
    const action=items[0],left=action.get('datal'),center=action.get('datac'),right=action.get('datar');
    if(left.get('datatype')!==1||center.get('datatype')!==3||left.get('databyte0')!==13||left.get('databyte1')!==1-this.myTeam)return;
    if(center.get('databyte1')===23&&right.get('datatype')===0){
      if(!state.selectionSeen)state.selectedId=publicCardName(publicName);
      state.selectionSeen=true;
    }
    if(center.get('databyte1')===33&&right.get('datatype')===1&&right.get('databyte0')===15&&right.get('databyte1')===1-this.myTeam){
      this.state=undefined;
      return {resolution:state.resolution,selectedId};
    }
  }
}

/** A resolved hand-to-grave movement makes this individual card public, even
 * inside a multi-card fusion-material batch with no separate name rows.
 * Never call this for a hidden destination, deck card, or mere selection. */
function graveDepartureName(left:Ref):number|undefined {
  const packed=left.get('dataint');
  if(!Number.isInteger(packed)||packed< -2147483648||packed>4294967295)return;
  const id=packed&65535;
  return id>0?id:undefined;
}

/** Decode zone transitions once for all movement actions, independent of effects. */
export function handChange(a:Ref,index:number,sub:number,myTeam:number,publicName?:Ref,priorDraw?:{key:string;action:Ref},effectActive=true,talents?:TalentsReturn):HandChange[]{
  const l=a.get('datal'),m=a.get('datac'),r=a.get('datar'),key=`${index}:${sub}`;
  const action=m.get('databyte1'),from=l.get('databyte0'),player=l.get('databyte1');
  const rightType=r.get('datatype'),to=rightType===1?r.get('databyte0'):null;
  const target=to===null?null:r.get('databyte1'),opponent=1-myTeam;
  const leaves=from===13&&player===opponent,enters=to===13&&target===opponent;
  const scope=from>=13&&(to===null||to>=13)?{scope:'hand' as const}:{};
  if(m.get('datatype')!==3||l.get('datatype')!==1)return leaves||enters?[{key,index,type:'invalidate',...scope}]:[];
  // Draw encodes destination on the left; no hidden draw identity is read.
  if(action===1)return player===opponent?[{key,index,type:'enter',source:'draw'}]:[];
  // Public hand disclosure is a log event even when its visual display was
  // too brief to sample. It identifies a card; it is not another draw.
  if(action===31&&leaves&&to===null){
    const id=publicCardName(publicName);if(id===undefined)return [];
    const prior=priorDraw?.action,left=prior?.get('datal'),middle=prior?.get('datac');
    const drawn=left?.get('datatype')===1&&left.get('databyte0')===13&&left.get('databyte1')===opponent&&middle?.get('datatype')===3&&middle.get('databyte1')===1;
    return [{key,index,type:'handReveal',cardId:id,...(drawn?{drawKey:priorDraw!.key}:{})}];
  }
  const destination=to!==null&&Number.isInteger(to)&&to>=0&&to<=18&&(target===0||target===1);
  const activationLeaves=action===11&&leaves&&destination&&to!<=12;
  const moved=destination&&(movement.has(action)||activationLeaves);
  const field:HandChange[]=[];
  // Track monster-zone occupancy using public moves, never hidden card IDs.
  if(moved&&target===opponent&&to!>=0&&to!<=6&&!leaves&&(player!==target||from!==to))field.push({key:`${key}:occupy`,index,type:'fieldSet',slot:to!});
  if(player===opponent&&from>=0&&from<=6&&moved&&(to!==from||target!==player)){
    const id=publicCardName(publicName);
    field.push({key:`${key}:monster`,index,type:id===undefined?'fieldLeave':'fieldReveal',slot:from,...(id===undefined?{}:{cardId:id})});
  }
  // Confirmation discloses a card at its existing location; it does not leave.
  if(action===17&&player===opponent&&from>=7&&from<=11){
    const id=publicCardName(publicName);
    if(id!==undefined)field.push({key:`${key}:field`,index,type:'fieldConfirm',slot:from,cardId:id});
  }
  if(moved&&(action===13||action===14)&&!leaves&&target===opponent&&to!>=7&&to!<=11){
    const id=publicCardName(publicName);
    field.push({key:`${key}:set`,index,type:'fieldSet',slot:to!,...(id===undefined?{}:{cardId:id})});
  }
  if(player===opponent&&from>=7&&from<=11&&(action===11||moved&&(to!==from||target!==player))){
    const id=publicCardName(publicName);
    field.push({key:`${key}:field`,index,type:id===undefined?'fieldLeave':'fieldReveal',slot:from,...(id===undefined?{}:{cardId:id})});
  }
  if(!leaves&&!enters)return field;
  if(stationary.has(action)&&!activationLeaves)return field;
  if(!moved)return [...field,{key,index,type:'invalidate',...scope}];
  if(leaves&&enters)return [...field,{key,index,type:'invalidate',...scope}];
  const id=publicCardName(publicName)??talents?.selectedId??(leaves&&to===16?graveDepartureName(l):undefined);
  // Ordinary vertical sets were observed with center flags 65/97; indented
  // effect movements use 81/113. A separator alone cannot prove a normal set.
  const flags=action===14?m.get('boolbits'):undefined;
  const normalSet=leaves&&action===14&&!effectActive&&(flags===65||flags===97)&&target===opponent&&to!>=7&&to!<=11;
  return [...field,{key,index,type:leaves?'leave':'enter',...(talents?{talentsReturn:talents.resolution}:{}),...(id===undefined?{}:{cardId:id}),...(enters&&from===15&&action===26&&id!==undefined?{source:'search' as const}:{}),...(normalSet?{normalSet:true}:{}),...(leaves&&(action===13||action===14)&&target===opponent&&to!>=0&&to!<=11?{slot:to!}:{})}];
}
/** Read only location/team/face flags, never the identity of a set card. */
function backrowSlots(cards:Ref[],myTeam:number,faceUp:boolean):number[]{
 const slots=new Set<number>();
 for(const card of cards){
  const team=card.get('team'),slot=card.get('cardLocator')?.get('cardPlace')?.get('position');
  if(team!==1-myTeam||!Number.isInteger(slot)||slot<7||slot>11)continue;
  const face=card.get('isFace');if(typeof face!=='boolean')throw Error('盖放状态待确认');
  if(face===faceUp)slots.add(slot);
 }
 return [...slots].sort((a,b)=>a-b);
}


export const facedownBackrow=(cards:Ref[],myTeam:number)=>backrowSlots(cards,myTeam,false);
export const faceupBackrow=(cards:Ref[],myTeam:number)=>backrowSlots(cards,myTeam,true);
