/** Adopts healthy Backlot servers and supervises only processes it starts. */
import { createServer } from 'node:net';
import { startProcess } from './process.mjs';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function freePort(port){return new Promise(resolve=>{const server=createServer();server.once('error',()=>resolve(false));server.listen(port,'127.0.0.1',()=>server.close(()=>resolve(true)));});}
export function createSidecar(config){
  let worker=null,disposed=false,pending=null,failures=0,nextAttempt=0;
  const status={state:'starting',ok:false,owned:false,port:config.ports[0],pid:null,error:null};
  async function probe(port){try{const res=await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(config.probeMs)});const json=await res.json();return res.ok&&json.ok===true&&json.app==='backlot';}catch{return false;}}
  async function tick(){
    if(disposed||status.state==='broken'||Date.now()<nextAttempt)return;
    if(pending)return pending;
    pending=(async()=>{
      for(const port of config.ports){if(await probe(port)){if(disposed)return;Object.assign(status,{state:'online',ok:true,owned:!!worker&&port===status.port,port,error:null});failures=0;return;}}
      if(disposed)return;
      if(worker){await worker.stop();worker=null;}
      let port;for(const candidate of config.ports){if(await freePort(candidate)){port=candidate;break;}}
      if(!port)throw new Error('Backlot 候选端口均被其他服务占用');
      if(disposed)return;
      Object.assign(status,{state:'starting',ok:false,owned:true,port,error:null});
      const owned=startProcess(config.python,['-m','backlot','serve','--port',String(port)],{cwd:config.root});worker=owned;status.pid=owned.child.pid;owned.child.stdin.end();
      let finished;owned.done.then(result=>{finished=result;});
      const deadline=Date.now()+config.startupMs;
      while(!disposed&&Date.now()<deadline&&!finished){if(await probe(port)){Object.assign(status,{state:'online',ok:true,error:null});return;}await pause(300);}
      if(disposed)return;
      await owned.stop();worker=null;throw new Error(finished?.error?.slice(-500)||'Backlot 启动超时');
    })().catch(error=>{if(disposed)return;failures++;Object.assign(status,{state:failures>=config.maxFailures?'broken':'offline',ok:false,owned:false,error:error.message});nextAttempt=Date.now()+config.restartDelaysMs[Math.min(failures-1,config.restartDelaysMs.length-1)];}).finally(()=>{pending=null;});return pending;
  }
  let lastProbe=0;const watchdog=setInterval(()=>{if(Date.now()-lastProbe>=config.watchdogMs){lastProbe=Date.now();void tick();}},config.watchdogMs);watchdog.unref();
  const retryTimer=setInterval(()=>{if(!status.ok)void tick();},Math.min(...config.restartDelaysMs));retryTimer.unref();
  void tick();
  return {status,async retry(){failures=0;nextAttempt=0;status.state='starting';await tick();return status;},async dispose(){disposed=true;clearInterval(watchdog);clearInterval(retryTimer);if(worker)await worker.stop();await pending;if(worker)await worker.stop();}};
}
