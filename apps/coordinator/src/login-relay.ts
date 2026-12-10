import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';

// Ephemeral request/reply only: auth input must never enter the command ledger.
export class LoginRelay<Op, Result extends {state:string}> {
  constructor(private frame:'claude_login_request'|'provider_login_request', private unavailable:Result) {}
  private pending = new Map<string, {ws:WebSocket; finish:(result:Result)=>void}>();
  request(ws:WebSocket,runtime:string,localId:string,owner:string, operation:Op):Promise<Result> {
    if (this.pending.size >= 16 || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 65536) return Promise.resolve(this.unavailable);
    return new Promise(resolve => {
      const id = randomUUID();
      const finish = (result:Result) => { clearTimeout(timer); this.pending.delete(id); resolve(result); };
      const timeout = () => finish(this.unavailable);
      const timer = setTimeout(timeout,10_000);
      this.pending.set(id,{ws,finish});
      ws.send(JSON.stringify({v:1,type:this.frame,id,runtime,localId,owner,operation}), err => { if (err) timeout(); });
    });
  }
  response(ws:WebSocket,id:string,result:Result) { const req = this.pending.get(id); if (req?.ws === ws) req.finish(result); }
  disconnect(ws:WebSocket) { for (const req of this.pending.values()) if (req.ws === ws) req.finish(this.unavailable); }
}
