import {pcInitial, capabilities, continuous, request, type Reply, type Request, type Result, type State} from './protocol.ts';

// One phone request in flight. A native generation can be retried without
// consuming another sequence number or executing an operation twice.
export class Session {
  readonly id = crypto.randomUUID();
  readonly peer:string;
  readonly phone:string;
  readonly pc:string;
  private last:number;
  private receiving?: { generation: string; at: number };
  private seq=-1;
  private cached?:{packet:string; reply:Reply};
  state:State='connecting';

  constructor(peer:string,pc:string,q:Request,now:number) {
    if(!peer || q.action!=='hello' || q.pc!==null && q.pc!==pc)throw Error('Confirm this workspace again.');
    this.peer=peer;
    this.phone=q.phone;
    this.pc=pc;
    this.last=now;
  }
  valid(now:number) {
    return this.active() && continuous(this.receiving?.at ?? this.last, now);
  }
  private active() {
    return !['interrupted','paused','revoked'].includes(this.state);
  }
  observeTransfer(generation: string, startedBy: number, receivedSince: number, now: number, verifiedReply = false) {
    // The native receiver verifies consecutive, authenticated chunk progress.
    // Keep a provisional window until the complete upload passes replay and order checks.
    if (this.receiving?.generation !== generation) this.receiving = undefined;
    if (!this.active() || receivedSince <= this.last || !continuous(receivedSince, now) ||
        !continuous(this.last, Math.max(startedBy, this.last))) return;
    if (verifiedReply) {
      this.last = receivedSince;
      this.receiving = undefined;
    } else {
      this.receiving = { generation, at: Math.max(this.receiving?.at ?? receivedSince, receivedSince) };
    }
  }
  interrupt(state:'paused'|'interrupted'|'revoked'='interrupted'){
    this.cached=undefined;
    this.receiving=undefined;
    this.state=state;
  }
  async exchange(peer:string, input:unknown, run:(q:Request)=>Promise<{result:Result;pcRev:number;baseline:string|null}>,clock=Date.now) {
    try {
      const q=request(input);
      const packet=JSON.stringify(q);
      if(!this.valid(clock())||peer!==this.peer||q.phone!==this.phone||
         (q.action!=='hello'&&(q.session!==this.id||q.pc!==this.pc)))throw Error('Session expired. Reconnect.');
      if(this.cached?.packet===packet){
        this.receiving=undefined;
        if(!this.valid(clock()))throw Error('Session expired. Reconnect.');
        return this.cached.reply;
      }
      if(q.seq!==this.seq+1||q.requestId===this.cached?.reply.requestId||
        (q.action==='hello'&&q.pc!==null&&q.pc!==this.pc))throw Error('Out of order. Reconnect.');
      this.seq=q.seq;
      this.last=clock();
      this.receiving=undefined;
      const {result,pcRev,baseline}=await run(q);
      if(!this.valid(clock()))throw Error('Connection interrupted.');
      const reply:Reply={v:2,session:this.id,pc:this.pc,phone:this.phone,seq:q.seq,requestId:q.requestId,
        phoneRev:q.phoneRev,pcRev,baseline,capabilities:[...capabilities,pcInitial],...result};
      this.state=result.action==='live'?'live':result.action==='review'||result.action==='pending'?
        'awaiting-review':result.action==='error'?'interrupted':'catching-up';
      this.cached={packet,reply};
      return reply;
    } catch(error) {
      this.interrupt();
      throw error;
    }
  }
}
