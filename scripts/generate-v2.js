"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomInt } = require("node:crypto");

const MODEL = "gpt-6.2-sol";
const FORM = "Exatamente três versos não vazios, sem título ou pontuação de qualquer espécie (inclusive hífen, travessão e apóstrofo). Reformule palavras que exigem pontuação ortográfica, sem erros de grafia. Acentos são permitidos. Prefira minúsculas e dicção natural. Métrica, rima e comprimento livres. Quando houver narrador em primeira pessoa, sua voz deve ser masculina ou sem marca de gênero. Personagens femininas e referências a mulheres são permitidas. Nunca atribua ao narrador adjetivos ou particípios femininos. Preserve essa regra em inglês e espanhol.";
const STYLE = "Poesia breve brasileira, íntima, observadora, curiosa, reflexiva e por vezes irônica ou sensual. Encontre poesia no mundo como ele é. Prefira palavras naturais a palavras ornamentais. Alterne cenas concretas, reflexões abstratas, humor, ciência, contradições humanas, intimidade, memória, corpo, natureza, tecnologia e pequenos gestos. Permita primeira e segunda pessoa, elipse, repetição intencional e linguagem coloquial. Não imponha uma técnica, moral, reviravolta ou metáfora no terceiro verso. Evite frases motivacionais, profundidade simulada e clichês automáticos. Não proíba palavras por frequência; evite repetir ideias, imagens e estruturas reconhecíveis. Originais são referências de sensibilidade, nunca material para copiar ou parafrasear.";
const CALIBRATION = "O gosto do autor é a referência editorial. As notas humanas de 1 a 5 são preferências observadas, não rótulos universais. Valorize clareza sem banalidade, descoberta, humor natural, emoção sem sentimentalismo e imagens concretas quando úteis. Reflexão abstrata direta e minimalismo também são válidos. Não premie obscuridade, detalhes arbitrários ou um terceiro verso fabricado para parecer profundo. Um poema engraçado pode merecer nota máxima sem ser filosófico. Não reproduza nem reformule exemplos avaliados; aprenda os critérios, não os assuntos. Não presuma que toda nota baixa tem a mesma causa.";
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
  let feedback;
  try { feedback=JSON.parse(process.env.HAIKAI_FEEDBACK_JSON||""); } catch {fail("Configure HAIKAI_FEEDBACK_JSON com as avaliações do primeiro teste");}
  if(!Array.isArray(feedback)||feedback.length!==30||new Set(feedback.map(p=>p.id)).size!==30||!feedback.every(p=>Number.isInteger(p.id)&&p.id>=1&&p.id<=30&&typeof p.poema==="string"&&Number.isInteger(p.nota)&&p.nota>=1&&p.nota<=5)) fail("Avaliação humana inválida");
  const quotas=[
    ["filosofia e existência",6],
    ["cotidiano e observação",6],
    ["amor e intimidade",4],
    ["paradoxos e inversões",4],
    ["ciência e natureza",3],
    ["minimalismo extremo",3],
    ["humor e crítica humana",2],
    ["experimentação livre",2]
  ];
  const categories=sample(quotas.flatMap(([category,n])=>Array(n).fill(category)),30);
  const slots=categories.map((categoria,i)=>({id:i+1,categoria}));
  const accepted=[];
  const avoid=[...originals,...history,...feedback.map(p=>p.poema)];
  const preferred=feedback.filter(p=>p.nota>=4);
  const referenceFeedback=()=>[...sample(preferred,7),...sample(feedback.filter(p=>p.nota<=2),5),...sample(feedback.filter(p=>p.nota===3),3)];
  for(let i=0;i<30;i+=10){
    const batch=slots.slice(i,i+10);
    for(let attempt=0;attempt<4;attempt++){
      const missing=batch.filter(slot=>!accepted.some(p=>p.id===slot.id));
      if(!missing.length) break;
      const generated=await ask("candidatos",obj({poemas:arr(obj({id:{type:"integer"},versos:poemSchema,voz_adequada:{type:"boolean"}}))}),STYLE+"\n"+FORM+"\n"+CALIBRATION+"\nCrie exatamente um poema por ID solicitado, respeitando a categoria correspondente, que é uma orientação criativa, não uma fórmula. Em minimalismo extremo tente 3 a 8 palavras no total, sem sacrificar sentido. Em filosofia permita pensamento abstrato sem uma cena. Em humor permita humor como finalidade suficiente. Varie a extensão e a estrutura; não transforme toda situação em narrativa. voz_adequada deve ser verdadeira somente se a voz em primeira pessoa for masculina ou sem marca de gênero. Não envie poemas fora da regra de gênero.",{tarefas:missing,referencias_autorais:sample(pool,20),avaliacoes_humanas:referenceFeedback(),territorios:sample(TOPICS,7),historico_recente:history.slice(0,12),candidatos_anteriores:accepted.slice(-15).map(p=>p.poema)});
      for(const v of generated.poemas||[]){
        const slot=missing.find(p=>p.id===v.id);
        if(!slot||accepted.some(p=>p.id===v.id)||v.voz_adequada!==true) continue;
        const p=lines(v.versos);
        if(!p||[...avoid,...accepted.map(x=>x.poema)].some(other=>similar(p,other))) continue;
        accepted.push({...slot,poema:p});
      }
      console.log("Candidatos válidos: "+accepted.length+"/30");
    }
    if(batch.some(slot=>!accepted.some(p=>p.id===slot.id))) fail("Não foi possível preencher todas as categorias dentro do limite de tentativas");
  }
  accepted.sort((a,b)=>a.id-b.id);
  const results=[];
  for(let i=0;i<30;i+=10){
    const poems=accepted.slice(i,i+10);
    const ranked=await ask("avaliacao",obj({avaliacoes:arr(obj({id:{type:"integer"},nota:{type:"integer"},voz_adequada:{type:"boolean"},publicavel:{type:"boolean"}}))}),STYLE+"\n"+FORM+"\n"+CALIBRATION+"\nEstime a nota que o autor daria a cada candidato usando os exemplos com notas humanas como âncoras. Escala: 1 ruim, 2 fraco, 3 regular, 4 bom, 5 excelente. Use toda a escala quando justificado e avalie independentemente de categoria. Não confunda obscuridade com profundidade nem penalize humor ou abstração por si mesmos. Verifique também se o narrador é masculino ou sem marca de gênero; voz feminina do narrador implica voz_adequada falsa e impede publicação. Personagens femininas não constituem erro. Publicável somente com nota 4 ou 5 e voz adequada. Não force vencedor. Retorne uma avaliação por ID.",{referencias:sample(pool,15),avaliacoes_humanas:feedback,historico_recente:history.slice(0,20),candidatos:poems});
    const scores=ranked.avaliacoes;
    if(scores.length!==10||new Set(scores.map(s=>s.id)).size!==10||!scores.every(s=>poems.some(p=>p.id===s.id)&&Number.isInteger(s.nota)&&s.nota>=1&&s.nota<=5)) fail("Avaliação inválida");
    const winner=scores.filter(s=>s.publicavel&&s.voz_adequada&&s.nota>=4).sort((a,b)=>b.nota-a.nota)[0];
    let translation=null;
    if(winner){
      const pt=poems.find(p=>p.id===winner.id).poema;
      for(let t=0;t<2&&!translation;t++){
        const versions=await ask("traducao",obj({en:poemSchema,es:poemSchema,voz_adequada:{type:"boolean"}}),FORM+"\nRecrie este poema em inglês e espanhol preservando significado, voz masculina ou neutra do narrador e naturalidade. Não mude o gênero de personagens. Não use contrações com apóstrofo ou palavras com hífen. Confirme voz_adequada somente se ambas as traduções cumprirem a regra.",{pt},1200);
        const en=lines(versions.en),es=lines(versions.es);
        if(en&&es&&versions.voz_adequada) translation={pt,en,es};
      }
    }
    results.push({candidatos:poems.map(p=>{const score=scores.find(s=>s.id===p.id);return {...p,...score,publicavel:score.publicavel&&score.voz_adequada&&score.nota>=4};}),vencedor_id:winner?.id??null,traducoes:translation});
  }
  const estimatedUsd=(usage.input*2+usage.output*10)/1e6;
  const output={modelo:MODEL,modo:"segundo teste sem publicação",escala_nota:"1 a 5",versao_calibracao:2,avaliacoes_humanas_utilizadas:feedback.length,originais_reservados:heldout.length,uso:usage,custo_estimado_usd:estimatedUsd,grupos:results};
  const target=process.env.HAIKAI_OUTPUT||path.join(process.cwd(),"haikai-v2-teste.json");
  fs.writeFileSync(target,JSON.stringify(output,null,2),{encoding:"utf8",mode:0o600});
  console.log("Teste concluído. Chamadas: "+usage.requests+"; entrada: "+usage.input+"; saída: "+usage.output+"; custo estimado sem descontos: US$ "+estimatedUsd.toFixed(4));
}
if(require.main===module) main().catch(e=>{console.error("Teste interrompido: "+(e instanceof Error && /^(Configure|AUTORAIS|Corpus|Falha na API|Resposta|Não foi possível|Avaliação)/.test(e.message)?e.message:"erro interno"));process.exitCode=1;});
module.exports={lines,similar};
