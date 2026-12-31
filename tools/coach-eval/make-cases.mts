// npx tsx tools/coach-eval/make-cases.mts <games.pgn> <out.json> <n> <shard> <shards>: one real mistake per game, engine lines at depth 16.
import {readFileSync,writeFileSync} from 'node:fs'; import {Chess} from 'chess.js';
import {classifyByWpDrop,refineClassification,cpToWinPct,cpLossForPly,winDropForPly,mateToCp} from '../../server/src/chess/classifier.js';
import {createAnalysisEngine} from '../../server/src/chess/engine.js';
const [,,f,out,nS,sh,shs]=process.argv; const N=Number(nS),K=Number(sh),M=Number(shs);
const games=readFileSync(f!,'utf8').split(/\n\n(?=\[Event )/);
let seed=0; const rnd=(s:number)=>{let x=Math.imul(s^0x9e3779b9,0x85ebca6b);x^=x>>>13;x=Math.imul(x,0xc2b2ae35);return((x^x>>>16)>>>0)/2**32;};
const BAD=['inaccuracy','mistake','blunder','miss']; const eng=createAnalysisEngine();await eng.start();await eng.setOption('Hash','64');await eng.setOption('Threads','1');
const san=(fen:string,pv:string[])=>{const c=new Chess(fen);const o:string[]=[];for(const u of pv){try{o.push(c.move({from:u.slice(0,2),to:u.slice(2,4),promotion:u[4]}).san)}catch{break}}return o;};
const cases:any[]=[]; const t0=Date.now();
for(let gi=K;gi<games.length&&cases.length<N;gi+=M){
 const g=games[gi]!;const c=new Chess();try{c.loadPgn(g)}catch{continue}
 const hist=c.history({verbose:true});const ev=[...g.matchAll(/\[%eval (#?-?[\d.]+)\]/g)].map(m=>m[1]!.startsWith('#')?mateToCp(Number(m[1]!.slice(1))):Math.round(Number(m[1])*100));
 if(ev.length<hist.length-1)continue; const h=c.getHeaders();
 const cand:number[]=[];
 for(let i=6;i<hist.length&&i<ev.length;i++){const w=hist[i]!.color==='w'?1:-1;const a=ev[i-1]!*w,b=ev[i]!*w;const wb=cpToWinPct(a),wa=cpToWinPct(b);const cls=classifyByWpDrop(winDropForPly(a,b,wb,wa),cpLossForPly(a,b),false);if(['inaccuracy','mistake','blunder'].includes(cls))cand.push(i);}
 if(!cand.length)continue;
 // try up to 3 candidates; the class must also hold with our own depth-16 search
 for(let t=0;t<Math.min(3,cand.length);t++){const i=cand[Math.floor(rnd(gi*31+t)*cand.length)]!;const m=hist[i]!;const col=m.color==='w'?1:-1;
  const B=await eng.evaluateMulti(m.before,16,3);const af=new Chess(m.after);if(af.isGameOver())continue;const A=await eng.evaluateMulti(m.after,16,1);
  const cp=(x:any)=>x.mate!=null?mateToCp(x.mate):x.cp??0; const b0=cp(B.candidates[0]),a0=-cp(A.candidates[0]);const bestS=san(m.before,B.candidates[0]!.pv);
  if(!bestS.length||bestS[0]===m.san)continue;
  const cpl=cpLossForPly(b0,a0);const base=classifyByWpDrop(winDropForPly(b0,a0,cpToWinPct(b0),cpToWinPct(a0)),cpl,false);
  const cls=refineClassification({base,isBest:false,cpLoss:cpl,fenBefore:m.before,fenAfter:m.after,sideToMove:m.color==='w'?'white':'black',playerEvalBeforeCp:b0,playerEvalAfterCp:a0,ply:i+1,legalMoveCount:new Chess(m.before).moves().length,candidatePlayerCps:B.candidates.map(cp),pvAfterPlayed:A.candidates[0]!.pv,inBook:false});
  if(!BAD.includes(cls))continue;
  cases.push({id:`${gi}-${i+1}`,elo:Number(m.color==='w'?h.WhiteElo:h.BlackElo),ply:i+1,fen:m.before,fen_after:m.after,san:m.san,previous:i?{fen:hist[i-1]!.before,san:hist[i-1]!.san}:null,classification:cls,cp_loss:cpl,mover_cp_before:b0,mover_cp_after:a0,best_san:bestS[0],best_pv:bestS,reply_pv:san(m.after,A.candidates[0]!.pv),alternatives:B.candidates.map((x:any)=>({san:san(m.before,x.pv)[0],mover_cp:cp(x),pv:san(m.before,x.pv).slice(0,8)})),history:hist.slice(0,i).map(x=>x.san),next_played:hist[i+1]?.san??null});
  break;}
}
writeFileSync(out!,JSON.stringify(cases,null,1));const cc:any={};for(const x of cases)cc[x.classification]=(cc[x.classification]??0)+1;console.log(cases.length,cc,Date.now()-t0,'ms');process.exit(0);
