import {isCardPassword} from './catalog.js';
import type {Card,Deck,Snapshot} from '../domain/model.js';

const hour=60*60*1000;
/** Automatic requests are throttled even when the upstream has not added a card yet. */
export class CatalogRefresh {
  private lastAttempt:number|null=null;
  private failed=false;
  constructor(private fetchedAt=0,private invalid=false){}
  due(now:number,missing:boolean|(()=>boolean)){
    if(this.lastAttempt!==null&&now>=this.lastAttempt&&now-this.lastAttempt<hour)return false;
    if(this.failed||this.invalid||!Number.isFinite(this.fetchedAt)||this.fetchedAt<=0||now<this.fetchedAt||now-this.fetchedAt>=24*hour)return true;
    return typeof missing==='function'?missing():missing;
  }
  start(now:number){this.lastAttempt=now;}
  finish(now:number,success:boolean){this.failed=!success;if(success){this.fetchedAt=now;this.invalid=false;}}
}

/** Only inspect identities already supplied to the assistant, never hidden game data. */
export function missingCatalogCards(cards:Record<number,Card>,deck:Deck|null,snapshot:Snapshot|null):boolean {
  const missing=(id:number)=>{
    const card=cards[id];
    return id>0 && (!card?.name || !card.category || !isCardPassword(card.password));
  };
  for(const candidate of [deck,snapshot?.deck,snapshot?.cachedPreparationDeck]){
    if(!candidate)continue;
    for(const zone of [candidate.main,candidate.extra]){
      if(Object.keys(zone).some(id=>missing(Number(id))))return true;
    }
  }
  const observation=snapshot?.publicHandObservation;
  if(snapshot?.moves?.some(move=>missing(move.cardId)) || observation?.cards?.some(missing))return true;
  if(observation?.changes?.some(change=>change.cardId!==undefined && missing(change.cardId)))return true;
  return snapshot?.publicHandEvents?.some(event=>{
    if(event.type==='reveal')return event.cards.some(missing);
    return (event.type==='enter' || event.type==='leave') && event.cardId!==null && missing(event.cardId);
  }) ?? false;
}
