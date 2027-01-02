// npx tsx tools/coach-eval/run.mts <serverRoot> <cases.json> <out.jsonl> <version> <plain|llm|openrouter:MODEL> <explain,hint,followup> <from> <to> [lang] [endpoint]
import {readFileSync,appendFileSync,writeFileSync,existsSync} from 'node:fs'; import {resolve} from 'node:path';
const [,,root,casesF,out,version,mode,kinds,from,to,lang='en',endpoint='http://127.0.0.1:18080']=process.argv as string[];
process.env.DB_PATH=`${out}.${from}.db`; process.env.STOCKFISH_PATH??='/usr/games/stockfish';
const imp=(p:string)=>import(resolve(root!,p)) as Promise<any>;
const {db,setSetting}=await imp('src/db.ts'); db.prepare(`INSERT OR IGNORE INTO users (id, username, password_hash, role) VALUES (1,'a','x','user')`).run();
if(mode==='llm'){setSetting('llm_provider','vllm');setSetting('vllm_url',endpoint);setSetting('vllm_model','gemma3-4b');}
// openrouter:<model> uses the paid model. The key is never given here: the cloud
// environment's proxy puts it on the request (NODE_USE_ENV_PROXY=1), or set OPENROUTER_API_KEY.
if(mode!.startsWith('openrouter:')){process.env.OPENROUTER_API_KEY??='sk-or-v1-placeholder';setSetting('llm_provider','openrouter');setSetting('openrouter_model',mode!.slice(11));}
const C=await imp('src/coach/coaching.ts'); const X=await imp('src/coach/explain.ts');
const cases=(JSON.parse(readFileSync(casesF!,'utf8')) as any[]).slice(Number(from),Number(to));
const done=new Set(existsSync(out!)?readFileSync(out!,'utf8').split('\n').filter(Boolean).map(l=>{const r=JSON.parse(l);return r.id+r.kind+r.version+r.lang}):[]);
const put=(r:any)=>appendFileSync(out!,JSON.stringify(r)+'\n');
for(const c of cases){
 const base={id:c.id,version,lang,fen:c.fen,san:c.san,best_san:c.best_san,classification:c.classification,cp_loss:c.cp_loss,elo:c.elo,previous:c.previous,best_pv:c.best_pv,reply_pv:c.reply_pv};
 const color=c.fen.split(' ')[1]==='w'?'white':'black';
 for(const k of kinds!.split(',')){ if(done.has(c.id+k+version+lang))continue; const t=Date.now();
  try{
   const p={fen:c.fen,player:color==='white'?'White':'Black',played_san:c.san,best_san:c.best_san,classification:c.classification,cp_loss:c.cp_loss,history:c.history,user_perspective:true} as any;
   if(k==='explain'&&mode==='plain'){const r=await C.explainCoaching({fen:c.fen,played_san:c.san,best_san:c.best_san,classification:c.classification,userId:1,ownMove:true,playerColor:color,best_pv:c.best_pv,reply_pv:c.reply_pv,previous:c.previous},lang,'intermediate');put({...base,kind:k,source:'plain',text:C.fallbackText(r.facts,lang),reasons:r.reasons??null,mistakeKind:r.mistakeKind,ms:Date.now()-t});}
   else if(k==='explain'){const r=await X.coachExplain(p,1,lang,'intermediate');put({...base,kind:k,source:r.source,text:r.text,ms:Date.now()-t});}
   else if(k==='hint'){let s='';const r=await X.coachHint(c.fen,c.history,1,lang,'intermediate',(x:string)=>{s+=x});put({...base,kind:k,source:r.source??'llm',text:s,ms:Date.now()-t});}
   else if(k==='followup'){const q=`Why is ${c.best_san} better?`;const s=await X.coachFollowup(p,[{role:'user',text:q}],1,lang,'intermediate',new AbortController().signal);put({...base,kind:k,source:'llm',question:q,text:s,ms:Date.now()-t});}
  }catch(e){put({...base,kind:k,source:'error',text:'',error:String(e)});}
 }}
try{console.log(JSON.stringify(db.prepare('SELECT purpose, COUNT(*) calls, SUM(input_tokens) tokens_in, SUM(output_tokens) tokens_out, SUM(cost_usd) usd FROM llm_usage GROUP BY purpose').all()));}catch{/* an old version without the table */}
console.log('done',cases.length);process.exit(0);
