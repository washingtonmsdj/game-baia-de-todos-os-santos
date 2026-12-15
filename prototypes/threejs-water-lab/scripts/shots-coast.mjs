// Capturas antes/depois da costa (Chrome headless via CDP + Vite do lab).
import {mkdirSync, writeFileSync} from 'node:fs';
const endpoint='http://127.0.0.1:9223/json', base='http://127.0.0.1:5173', out=process.env.OUT_DIR||'/home/claude/coast/shots';
mkdirSync(out,{recursive:true});
const VIEWS={
 'td-cairu':[[-262,150,-300],[-262,0,-301]],
 'td-cais-saida':[[-235,95,-262],[-235,0,-261]],
 'td-costa-geral':[[-200,520,-330],[-200,0,-329]],
 'tp-cais-saida':[[-232,11.2,-274],[-248,5,-256]],
 'tp-passarela-pier':[[-258,10.5,-292],[-292,6.5,-328]],
 'tp-mar-para-cais':[[-275,3.2,-236],[-236,4,-262]],
 'tp-pier-do-mar':[[-330,4,-282],[-295,6,-325]],
};
const R={};
for(const modo of ['0','1']){
 const created=await (await fetch(endpoint.replace(/\/json$/,'/json/new?')+encodeURIComponent(`${base}/coast-lab.html?costa=${modo}`),{method:'PUT'})).json();
 const ws=new WebSocket(created.webSocketDebuggerUrl);await new Promise((ok,f)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',f,{once:true});});
 let id=1;const pend=new Map();const errors=[];
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.method==='Runtime.exceptionThrown')errors.push(m.params?.exceptionDetails?.exception?.description??m.params?.exceptionDetails?.text);if(m.id&&pend.has(m.id)){const h=pend.get(m.id);pend.delete(m.id);m.error?h.rej(new Error(JSON.stringify(m.error))):h.res(m.result);}});
 const send=(method,params={})=>new Promise((res,rej)=>{const k=id++;pend.set(k,{res,rej});ws.send(JSON.stringify({id:k,method,params}));});
 const ev=async(x)=>{const r=await send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true,timeout:600000});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;};
 await send('Runtime.enable');await send('Page.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
 for(let i=0;i<400;i++){if(await ev('!!window.__COAST_LAB_READY__'))break;if(errors.length)throw new Error(errors.join('|'));await new Promise(r=>setTimeout(r,1000));}
 R[modo]={info:await ev('window.__COAST_LAB__.info'),views:{}};
 for(const [k,[p,l]] of Object.entries(VIEWS)){
  R[modo].views[k]=await ev(`window.__COAST_LAB__.view(${JSON.stringify(p)},${JSON.stringify(l)})`);
  const s=await send('Page.captureScreenshot',{format:'jpeg',quality:82});writeFileSync(`${out}/${modo==='1'?'depois':'antes'}-${k}.jpg`,Buffer.from(s.data,'base64'));
 }
 R[modo].erros=errors;ws.close();
}
writeFileSync(`${out}/shots.json`,JSON.stringify(R,null,1));console.log(JSON.stringify(R,null,1));
