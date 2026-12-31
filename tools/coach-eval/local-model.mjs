// OpenAI-compatible chat endpoint over a local GGUF, one request at a time.
// node local-model.mjs <model.gguf> [port] [threads]. Needs `npm i node-llama-cpp` in a folder of its own.
import {getLlama, LlamaChatSession} from "node-llama-cpp"; import http from "node:http";
const llama=await getLlama({gpu:false,build:"never"}); const model=await llama.loadModel({modelPath:process.argv[2]});
const threads=Number(process.argv[4]||3);
const ctx=await model.createContext({contextSize:6144,threads}); const seq=ctx.getSequence(); let q=Promise.resolve();
const grammar=await llama.getGrammarFor("json");
async function run(b,signal,onTextChunk){ if(signal.aborted) throw new Error('client gone'); const ms=b.messages; const sys=ms.filter(m=>m.role==="system").map(m=>m.content).join("\n"); const rest=ms.filter(m=>m.role!=="system"); const last=rest.pop();
 const s=new LlamaChatSession({contextSequence:seq,systemPrompt:sys,autoDisposeSequence:false});
 s.setChatHistory([{type:"system",text:sys},...rest.map(m=>m.role==="user"?{type:"user",text:m.content}:{type:"model",response:[m.content]})]);
 const json=b.response_format&&b.response_format.type!=="text"; const t0=Date.now();
 const text=await s.prompt(last.content,{signal,onTextChunk,temperature:b.temperature??0.2,maxTokens:b.max_tokens??b.max_completion_tokens??400,...(json?{grammar}:{})}); s.dispose(); console.log(Date.now()-t0,"ms",text.length,"chars"); return text;}
http.createServer(async(req,res)=>{ if(req.url.endsWith("/models")){res.setHeader("content-type","application/json");return res.end(JSON.stringify({object:"list",data:[{id:"gemma3-4b",object:"model"}]}));}
 let d="";for await(const c of req)d+=c; if(!d){res.statusCode=404;return res.end("{}")} const b=JSON.parse(d); const ac=new AbortController(); res.on("close",()=>{if(!res.writableEnded)ac.abort()});
 const send=t=>res.write(`data: ${JSON.stringify({choices:[{index:0,delta:{content:t},finish_reason:null}]})}\n\n`);
 let beat; if(b.stream){res.setHeader("content-type","text/event-stream");res.write(": ok\n\n");beat=setInterval(()=>res.write(": ping\n\n"),5000);}
 const p=q.then(()=>run(b,ac.signal,b.stream?send:undefined)); q=p.catch(()=>{}); p.catch(()=>{}).finally(()=>clearInterval(beat)); try{const text=await p;
 if(b.stream){res.write(`data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`);res.end("data: [DONE]\n\n");}
 else{res.setHeader("content-type","application/json");res.end(JSON.stringify({choices:[{index:0,message:{role:"assistant",content:text},finish_reason:"stop"}],usage:{prompt_tokens:0,completion_tokens:0}}));}}catch(e){console.error(String(e));if(res.headersSent)return res.end();res.statusCode=500;res.end(JSON.stringify({error:{message:String(e)}}));}
}).listen(Number(process.argv[3]||18080),"127.0.0.1",()=>console.log("up"));
