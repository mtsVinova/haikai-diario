"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomInt } = require("node:crypto");

const MODEL = "gpt-6.2-sol";
const FORM = "Exatamente três versos não vazios, sem título ou pontuação de qualquer espécie (inclusive hífen, travessão e apóstrofo). Reformule palavras que exigem pontuação ortográfica, sem erros de grafia. Acentos são permitidos. Prefira minúsculas e dicção natural. Métrica, rima e comprimento livres.";
const STYLE = "Poesia breve brasileira, íntima, observadora, curiosa, reflexiva e por vezes irônica ou sensual. Encontre poesia no mundo como ele é. Prefira palavras naturais a palavras ornamentais. Alterne cenas concretas, reflexões abstratas, humor, ciência, contradições humanas, intimidade, memória, corpo, natureza, tecnologia e pequenos gestos. Permita primeira e segunda pessoa, elipse, repetição intencional e linguagem coloquial. Não imponha uma técnica, moral, reviravolta ou metáfora no terceiro verso. Evite frases motivacionais, profundidade simulada e clichês automáticos. Não proíba palavras por frequência; evite repetir ideias, imagens e estruturas reconhecíveis. Originais são referências de sensibilidade, nunca material para copiar ou parafrasear.";
const TOPICS = ["rotina e objetos","trabalho e deslocamento","relações e intimidade","corpo e descanso","ciência e percepção","tempo e memória","animais e natureza","linguagem e criação","humor e contradições","tecnologia e vida social","infância e família","estranhos e cidade","alimentos e hábitos","identidade e transformação"];
const usage = { input:0, output:0, cached:0, requests:0 };
const str = {type:"string"};
const obj = (properties) => ({type:"object",properties,required:Object.keys(properties),additionalProperties:false});
const arr = (items) => ({type:"array",items});
const poemSchema = arr(str);
const fail = (msg) => { throw new Error(msg); };

function sample(xs,n) {
  const a = [...xs];
  for(let i=a.length-1;i>0;i--) {const j=randomInt(i+1); [a[i],a[j]]=[a[j],a[i]];}
  return a.slice(0,n);
}
function lines(v) {
  if(!Array.isArray(v)||v.length!==3||!v.every(x=>typeof x==="string" && /^[\p{L}\p{M}]+(?: +[\p{L}\p{M}]+)*$/u.test(x.trim()))) return null;
  return v.map(x=>x.trim()).join("\n");
}
function norm(s) {return s.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}\s]/gu," ").replace(/\s+/g," ").trim();}
function similar(a,b) {
  const aa=norm(a),bb=norm(b);
  if(aa===bb) return true;
  const x=new Set(aa.split(" ")),y=new Set(bb.split(" "));
  const overlap=[...x].filter(w=>y.has(w)).length;
  if(overlap/Math.max(1,new Set([...x,...y]).size)>=0.65) return true;
  const bLines=new Set(b.split("\n").map(norm));
  if(a.split("\n").some(l=>norm(l).split(" ").length>=3 && bLines.has(norm(l)))) return true;
  const tokens=aa.split(" ");
  for(let i=0;i<=tokens.length-5;i++) if((" "+bb+" ").includes(" "+tokens.slice(i,i+5).join(" ")+" ")) return true;
  return false;
}
async function ask(name,schema,instructions,input,max=2500) {
  const res=await fetch("https://api.openai.com/v1/responses",{
    method:"POST",
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+process.env.OPENAI_API_KEY},
    body:JSON.stringify({model:MODEL,store:false,reasoning:{effort:"low"},max_output_tokens:max,instructions,input:JSON.stringify(input),text:{format:{type:"json_schema",name,schema,strict:true}}}),
    signal:AbortSignal.timeout(120000)
  });
  if(!res.ok) fail("Falha na API: HTTP "+res.status);
  const data=await res.json();
  usage.requests++;
  usage.input+=data.usage?.input_tokens||0;
  usage.output+=data.usage?.output_tokens||0;
  usage.cached+=data.usage?.input_tokens_details?.cached_tokens||0;
  if(data.status!=="completed") fail("Resposta incompleta da API");
  const raw=(data.output||[]).filter(x=>x.type==="message").flatMap(x=>x.content||[]).filter(x=>x.type==="output_text").map(x=>x.text).join("");
  try {return JSON.parse(raw);} catch {fail("Resposta estruturada inválida");}
}
async function main() {
  if(!process.env.OPENAI_API_KEY || !process.env.AUTORAIS_JSON) fail("Configure OPENAI_API_KEY e AUTORAIS_JSON");
  let corpus;
  try {corpus=JSON.parse(process.env.AUTORAIS_JSON);} catch {fail("AUTORAIS_JSON inválido");}
  if(!Array.isArray(corpus)||corpus.length!==100||!corpus.every(p=>Array.isArray(p.versos)&&p.versos.length===3&&p.versos.every(v=>typeof v==="string"&&v.trim()))) fail("Corpus deve conter os 100 originais em três versos");
  const originals=corpus.map(p=>p.versos.join("\n"));
  const history=JSON.parse(fs.readFileSync(path.join(__dirname,"../data/haikais.json"),"utf8")).map(h=>h.pt).filter(p=>typeof p==="string");
  // 20 originals reserved for blind editorial comparison later, never sampled by generator.
  const pool=sample(originals,80);
  const heldout=originals.filter(p=>!pool.includes(p));
  const accepted=[];
  const attempts=6;
  for(let i=0;i<attempts&&accepted.length<30;i++){
    const generated=await ask("candidatos",obj({poemas:arr(poemSchema)}),STYLE+"\n"+FORM+"\nCrie dez poemas inéditos em português. Varie radicalmente observação, ritmo e estrutura. Use os exemplos apenas para entender a voz. O histórico é somente uma referência do que evitar repetir. Retorne dez arrays de três versos.",{referencias:sample(pool,20),territorios:sample(TOPICS,7),historico_recente:history.slice(0,12),candidatos_anteriores:accepted.slice(-15)});
    for(const v of generated.poemas||[]){
      const p=lines(v);
      if(!p||[...originals,...history,...accepted].some(other=>similar(p,other))) continue;
      accepted.push(p);
      if(accepted.length===30) break;
    }
    console.log("Candidatos válidos: "+accepted.length+"/30");
  }
  if(accepted.length!==30) fail("Não foi possível obter 30 candidatos distintos dentro do limite de tentativas");
  const results=[];
  for(let i=0;i<30;i+=10){
    const poems=accepted.slice(i,i+10).map((poema,j)=>({id:i+j+1,poema}));
    const ranked=await ask("avaliacao",obj({avaliacoes:arr(obj({id:{type:"integer"},nota:{type:"integer"},publicavel:{type:"boolean"}}))}),STYLE+"\n"+FORM+"\nAvalie cada candidato independentemente, de 0 a 100, por naturalidade, originalidade, coerência, identidade poética e economia expressiva. Penalize paráfrases e clichês. Marque publicável somente se a qualidade for genuína. Não force um vencedor. Retorne uma avaliação por ID, sem reproduzir os exemplos.",{referencias:sample(pool,20),historico_recente:history.slice(0,20),candidatos:poems});
    const scores=ranked.avaliacoes;
    if(scores.length!==10||new Set(scores.map(s=>s.id)).size!==10||!scores.every(s=>poems.some(p=>p.id===s.id)&&Number.isInteger(s.nota)&&s.nota>=0&&s.nota<=100)) fail("Avaliação inválida");
    const winner=scores.filter(s=>s.publicavel&&s.nota>=75).sort((a,b)=>b.nota-a.nota)[0];
    let translation=null;
    if(winner){
      const pt=poems.find(p=>p.id===winner.id).poema;
      for(let t=0;t<2&&!translation;t++){
        const versions=await ask("traducao",obj({en:poemSchema,es:poemSchema}),FORM+"\nRecrie este poema em inglês e espanhol, preservando significado e naturalidade, sem literalidade mecânica. Não use contrações com apóstrofo ou palavras com hífen.",{pt},1200);
        const en=lines(versions.en),es=lines(versions.es);
        if(en&&es) translation={pt,en,es};
      }
    }
    results.push({candidatos:poems.map(p=>({...p,...scores.find(s=>s.id===p.id)})),vencedor_id:winner?.id??null,traducoes:translation});
  }
  const estimatedUsd=(usage.input*2+usage.output*10)/1e6;
  const output={modelo:MODEL,modo:"teste sem publicação",originais_reservados:heldout.length,uso:usage,custo_estimado_usd:estimatedUsd,grupos:results};
  const target=process.env.HAIKAI_OUTPUT||path.join(process.cwd(),"haikai-v2-teste.json");
  fs.writeFileSync(target,JSON.stringify(output,null,2),{encoding:"utf8",mode:0o600});
  console.log("Teste concluído. Chamadas: "+usage.requests+"; entrada: "+usage.input+"; saída: "+usage.output+"; custo estimado sem descontos: US$ "+estimatedUsd.toFixed(4));
}
if(require.main===module) main().catch(e=>{console.error("Teste interrompido: "+(e instanceof Error && /^(Configure|AUTORAIS|Corpus|Falha na API|Resposta|Não foi possível|Avaliação)/.test(e.message)?e.message:"erro interno"));process.exitCode=1;});
module.exports={lines,similar};
