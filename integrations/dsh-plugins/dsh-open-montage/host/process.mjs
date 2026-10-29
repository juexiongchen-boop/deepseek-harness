/** Owned subprocesses use literal argv, bounded output, and awaited tree teardown. */
import { spawn } from 'node:child_process';
export function cleanEnv() {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key])=>!/(KEY|SECRET|TOKEN|PASSWORD)/i.test(key))), PYTHONUTF8:'1', PYTHONUNBUFFERED:'1' };
}
export function startProcess(command,args,{cwd,timeoutMs=0,onLine=()=>{}}={}) {
  const child=spawn(command,args,{cwd,env:cleanEnv(),windowsHide:true,detached:process.platform!=='win32',stdio:['pipe','pipe','pipe']});
  let output='',error='',pending='',timedOut=false,closed=false,stopping;
  const done=new Promise(resolve=>{
    child.on('error',err=>{error=err.message;});
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
    child.stdout.on('data',text=>{output=(output+text).slice(-262144);pending+=text;const lines=pending.split('\n');pending=lines.pop();if(pending.length>262144)pending=pending.slice(-262144);for(const line of lines)onLine(line);});
    child.stderr.on('data',text=>{error=(error+text).slice(-32768);});
    child.once('close',(exitCode,signal)=>{closed=true;clearTimeout(timer);resolve({exitCode,signal,timedOut,output,error});});
  });
  async function stop(){
    if(closed)return done;
    if(stopping)return stopping;
    stopping=(async()=>{
      if(child.pid){
        if(process.platform==='win32'){
          const killer=spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
          await new Promise((resolve,reject)=>{killer.once('error',reject);killer.once('close',resolve);});
        }else{try{process.kill(-child.pid,'SIGKILL');}catch(e){if(e.code!=='ESRCH')throw e;}}
      }
      return done;
    })();return stopping;
  }
  const timer=timeoutMs>0?setTimeout(()=>{timedOut=true;void stop().catch(err=>{error+='\n'+err.message;child.kill();});},timeoutMs):undefined;
  timer?.unref();child.stdin.on('error',()=>{/* A worker can exit before consuming its input; close reports its failure. */});
  return {child,done,stop};
}
