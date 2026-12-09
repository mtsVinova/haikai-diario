"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomInt } = require("node:crypto");

const MODEL = "gpt-6.2-sol";
const FORM = "Exatamente três versos não vazios, sem título ou pontuação de qualquer espécie (inclusive hífen, travessão e apóstrofo). Reformule palavras que exigem pontuação ortográfica, sem erros de grafia. Acentos são permitidos. Prefira minúsculas e dicção natural. Métrica, rima e comprimento livres. Quando houver narrador em primeira pessoa, sua voz deve ser masculina ou sem marca de gênero. Personagens femininas e referências a mulheres são permitidas. Nunca atribua ao narrador adjetivos ou particípios femininos. Preserve essa regra em inglês e espanhol.";
const STYLE = "Poesia breve brasileira, íntima, observadora, curiosa, reflexiva e por vezes irônica ou sensual. Encontre poesia no mundo como ele é. Prefira palavras naturais a palavras ornamentais. Alterne cenas concretas, reflexões abstratas, humor, ciência, contradições humanas, intimidade, memória, corpo, natureza, tecnologia e pequenos gestos. Permita primeira e segunda pessoa, elipse, repetição intencional e linguagem coloquial. Não imponha uma técnica, moral, reviravolta ou metáfora no terceiro verso. Evite frases motivacionais, profundidade simulada e clichês automáticos. Não proíba palavras por frequência; evite repetir ideias, imagens e estruturas reconhecíveis. Originais são referências de sensibilidade, nunca material para copiar ou parafrasear.";
const CREATIVE_FREEDOM = "Os poemas podem ser contemplativos, filosóficos, engraçados, sensuais, melancólicos, banais, experimentais ou qualquer outra coisa que surja naturalmente. Não há categorias obrigatórias nem proporções a cumprir. Um poema pode ter apenas três palavras ou versos longos. Não é obrigatório ter cena concreta, surpresa, metáfora, lição ou mensagem profunda. A clareza não exige explicar tudo; ambiguidade produtiva e elipse são bem-vindas. Humor basta por si. Não escreva para obter aprovação de um júri. Escreva como quem encontra poesia enquanto vive.";
const TERRITORIES = ["ciência e fenômenos físicos","existência e consciência","natureza e animais","amor e intimidade","infância e memória","corpo e envelhecimento","tecnologia e futuro","sociedade e convenções","trabalho e dinheiro","tempo e impermanência","linguagem e identidade","sonhos e realidade","arte e criação","cidade e desconhecidos","hábitos e liberdade","completamente livre"];
const PERSPECTIVES = ["humor","paradoxo","contemplação","inversão de perspectiva","introspecção","absurdo","curiosidade","experimentação","ternura","questionamento","contradição humana","associação inesperada","observação direta","completamente livre"];
const FORMS = ["minimalismo de poucas palavras","reflexão abstrata","aforismo","imagem sensorial","diálogo implícito","repetição intencional","fragmento","narrativa breve","jogo de linguagem","contraste","expressão direta","completamente livre"];
function creativeHint() {
  if(randomInt(5)===0) return {livre:true};
  return {territorio:sample(TERRITORIES,1)[0],perspectiva:sample(PERSPECTIVES,1)[0],forma:sample(FORMS,1)[0]};
}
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
  if(Math.min(x.size,y.size)>=8 && overlap/Math.max(1,new Set([...x,...y]).size)>=0.8) return true;
  const bLines=new Set(b.split("\n").map(norm));
  if(a.split("\n").some(l=>norm(l).split(" ").length>=6 && bLines.has(norm(l)))) return true;
  const tokens=aa.split(" ");
  for(let i=0;i<=tokens.length-7;i++) if((" "+bb+" ").includes(" "+tokens.slice(i,i+7).join(" ")+" ")) return true;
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
  // Private memory is mandatory for this experiment. No poems or ideas are logged.
  let previous;
  try {previous=JSON.parse(process.env.HAIKAI_MEMORY_JSON||"");}
  catch {fail("Configure HAIKAI_MEMORY_JSON com a memória dos três testes");}
  if(!Array.isArray(previous)) fail("Configure HAIKAI_MEMORY_JSON: esperado um array JSON");
  console.log("Memória recebida: "+previous.length+" registros; esperado: 90");
  if(previous.length!==90) fail("Configure HAIKAI_MEMORY_JSON com 90 registros; recebidos: "+previous.length);
  const invalid=previous.filter(p=>!(p&&typeof p.id==="string"&&typeof p.poema==="string"&&p.poema.split("\n").length===3&&typeof p.ideia==="string"&&p.ideia.trim())).length;
  if(invalid) fail("Configure HAIKAI_MEMORY_JSON: "+invalid+" registros com estrutura inválida");
  if(new Set(previous.map(p=>p.id)).size!==90) fail("Configure HAIKAI_MEMORY_JSON: identificadores duplicados");
  const accepted=[];
  const avoid=[...originals,...history,...previous.map(p=>p.poema)];
  const published=history.slice(0,30).map((poema,i)=>({id:"H-"+(i+1),poema}));
  let rejectedForm=0,rejectedDuplicate=0,rejectedReview=0,rejectedIdea=0;
  const attempts=45;
  for(let attempt=0;attempt<attempts&&accepted.length<30;attempt++){
    const n=1;
    const refs=sample(originals,20);
    const hints=Array.from({length:n},()=>creativeHint());
    const memory=[...previous.map(({id,ideia})=>({id,ideia})),...accepted.map(p=>({id:"N-"+p.id,ideia:p.ideia}))];
    const generated=await ask("composicao",obj({poemas:arr(poemSchema)}),STYLE+"\n"+FORM+"\n"+CREATIVE_FREEDOM+"\nEscreva um único haikai inédito em português. O estímulo aleatório de território, perspectiva e forma pode inspirar um ponto de partida, mas você pode mudar ou abandonar qualquer um deles. Não há cotas, não force combinações nem transforme ideias em fórmulas. Se o estímulo for livre, escolha tudo. Experimente pensamento abstrato, síntese e outras maneiras de pensar além de narrar cenas. A memória indica percepções específicas já exploradas: não as reescreva com outros objetos ou sinônimos. Temas amplos e palavras continuam permitidos. As referências autorais ensinam a voz, não são modelos de frases. Não imite a memória. Evite inventar situações artificiais apenas para produzir um efeito poético. Uma observação simples basta quando contém algo interessante; não force profundidade. Retorne exatamente um array de três versos dentro de poemas.",{referencias_autorais:refs,estimulos_opcionais:hints,memoria_de_ideias:memory,publicacoes_recentes:published});
    const candidates=[];
    if(!Array.isArray(generated.poemas)||generated.poemas.length!==1){rejectedForm++;continue;}
    for(const v of generated.poemas){
      const p=lines(v);
      if(!p){rejectedForm++;continue;}
      if([...avoid,...accepted.map(x=>x.poema),...candidates.map(x=>x.poema)].some(other=>similar(p,other))){rejectedDuplicate++;continue;}
      candidates.push({id:candidates.length+1,poema:p});
    }
    if(candidates.length){
      const review=await ask("revisao_e_memoria",obj({revisoes:arr(obj({id:{type:"integer"},ideia:str,voz_adequada:{type:"boolean"},sem_incoerencia_evidente:{type:"boolean"},sem_copia_evidente:{type:"boolean"},repeticao_de:str}))}),FORM+"\nVocê é um revisor de requisitos mínimos e de diversidade, não um crítico literário. Não dê notas, não escolha vencedores e não julgue beleza, profundidade, humor, impacto, clareza subjetiva, estilo, tema ou gosto. voz_adequada é falsa apenas se o narrador em primeira pessoa for explicitamente feminino; personagens femininas são permitidas. sem_incoerencia_evidente é falsa apenas se um erro evidente impedir a leitura ou se a relação entre os versos for manifestamente incoerente, não por paradoxo, abstração, elipse, ambiguidade, humor ou experimentação. Não rejeite simplesmente por banalidade. sem_copia_evidente é falsa apenas por cópia ou paráfrase claramente reconhecível dos originais. Para cada poema registre em ideia uma descrição específica e curta em português, de preferência até 20 palavras, da percepção central e da situação, sem interpretação excessiva. Compare o poema com a memória e as publicações recentes. Em repeticao_de retorne o ID EXATO de uma referência apenas se a percepção específica, o mecanismo poético e/ou a situação central forem suficientemente próximos para parecer uma reformulação. Exemplo: uma lesma atravessando duas placas diferentes com o mesmo efeito poético, ou uma conversa dificultada pela mão do dentista em ambos os casos. Usar o mesmo tema, objeto ou técnica com outra percepção NÃO é repetição. Não proíba temas nem penalize poemas diferentes. Na dúvida aceite e retorne string vazia. Use apenas IDs exatos presentes na memória ou nas publicações recentes. Nunca indique o próprio candidato. Retorne uma revisão por ID.",{originais:refs,memoria_de_ideias:memory,publicacoes_recentes:published,candidatos:candidates.map(p=>({...p,ref:"B-"+p.id}))},2200);
      const checks=review.revisoes;
      if(!Array.isArray(checks)||checks.length!==candidates.length||new Set(checks.map(x=>x.id)).size!==candidates.length||!checks.every(x=>candidates.some(p=>p.id===x.id)&&typeof x.ideia==="string"&&x.ideia.trim()&&typeof x.repeticao_de==="string")) fail("Avaliação inválida");
      const known=new Set([...memory.map(p=>p.id),...published.map(p=>p.id)]);
      for(const p of candidates){
        const check=checks.find(x=>x.id===p.id);
        if(!check.voz_adequada||!check.sem_incoerencia_evidente||!check.sem_copia_evidente){rejectedReview++;continue;}
        const repeated=check.repeticao_de.trim();
        if(repeated&&known.has(repeated)){rejectedIdea++;continue;}
        // Only treat references to real earlier accepted candidates as valid.
        accepted.push({id:accepted.length+1,poema:p.poema,ideia:check.ideia.trim()});
        known.add("B-"+p.id);
      }
    }
    console.log("Poemas válidos: "+accepted.length+"/30");
  }
  if(accepted.length!==30) fail("Não foi possível obter 30 poemas válidos dentro do limite de tentativas");
  const results=[];
  for(let i=0;i<30;i+=10) results.push({candidatos:accepted.slice(i,i+10)});
  const estimatedUsd=(usage.input*2+usage.output*10)/1e6;
  const output={modelo:MODEL,modo:"quarto teste individual sem publicação",metodo:"um poema por chamada com estímulos opcionais e memória semântica sem ranking",versao_calibracao:5,referencias_por_poema:20,poemas_anteriores_para_antirrepeticao:previous.length,publicacoes_recentes_para_antirrepeticao:published.length,rejeicoes:{forma:rejectedForm,repeticao_textual:rejectedDuplicate,repeticao_de_ideia:rejectedIdea,revisao_basica:rejectedReview},uso:usage,custo_estimado_usd:estimatedUsd,grupos:results};
  const target=process.env.HAIKAI_OUTPUT||path.join(process.cwd(),"haikai-v2-teste-4.json");
  fs.writeFileSync(target,JSON.stringify(output,null,2),{encoding:"utf8",mode:0o600});
  console.log("Memória carregada: "+previous.length+" poemas de teste; "+published.length+" publicações recentes. Rejeições por ideia repetida: "+rejectedIdea+"; textuais: "+rejectedDuplicate+"; forma: "+rejectedForm+"; revisão básica: "+rejectedReview);
  console.log("Teste concluído. Chamadas: "+usage.requests+"; entrada: "+usage.input+"; saída: "+usage.output+"; custo estimado sem descontos: US$ "+estimatedUsd.toFixed(4));
}
if(require.main===module) main().catch(e=>{console.error("Teste interrompido: "+(e instanceof Error && /^(Configure|AUTORAIS|Corpus|Falha na API|Resposta|Não foi possível|Avaliação)/.test(e.message)?e.message:"erro interno"));process.exitCode=1;});
module.exports={lines,similar};
