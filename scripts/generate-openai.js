"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { randomInt } = crypto;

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

const DATA_PATH = path.join(__dirname,"../data/haikais.json");
const STATE_PATH = path.join(__dirname,"../data/generator-state.enc");
const SECRET_NAME = "HAIKAI_TEST_PASSWORD";
const BATCH_SIZE = 5;
const MEMORY_LIMIT = 120;
const translationSchema = obj({traducoes:arr(obj({id:{type:"integer"},en:poemSchema,es:poemSchema}))});

function seedMemory(raw) {
  let entries;
  try {entries=JSON.parse(raw);} catch {fail("HAIKAI_MEMORY_JSON inválido");}
  if(!Array.isArray(entries)||entries.length<60||!entries.every(p=>p&&typeof p.id==="string"&&typeof p.poema==="string"&&p.poema.split("\n").length===3&&typeof p.ideia==="string"&&p.ideia.trim())||new Set(entries.map(p=>p.id)).size!==entries.length)
    fail("HAIKAI_MEMORY_JSON deve conter pelo menos 60 poemas com IDs únicos e ideias");
  return entries;
}
function key(password,salt) { return crypto.pbkdf2Sync(password,salt,600000,32,"sha256"); }
function encryptState(state,password) {
  const salt=crypto.randomBytes(16),iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv("aes-256-gcm",key(password,salt),iv);
  const data=Buffer.concat([cipher.update(JSON.stringify(state),"utf8"),cipher.final()]);
  return JSON.stringify({v:1,salt:salt.toString("base64"),iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),data:data.toString("base64")})+"\n";
}
function validateState(state) {
  if(!state||state.v!==1||!Array.isArray(state.queue)||state.queue.length>BATCH_SIZE||!Array.isArray(state.memory)||!state.memory.every(p=>p&&typeof p.id==="string"&&typeof p.ideia==="string"&&p.ideia.trim()&&typeof p.poema==="string")||!state.queue.every(p=>p&&typeof p.id==="string"&&["pt","en","es"].every(k=>typeof p[k]==="string"&&lines(p[k].split("\n"))===p[k])&&state.memory.some(m=>m.id===p.id&&m.poema===p.pt))) fail("Estado da fila inválido");
  return state;
}
function decryptState(raw,password) {
  const e=JSON.parse(raw);
  if(e.v!==1) fail("Versão da fila desconhecida");
  const salt=Buffer.from(e.salt,"base64"),iv=Buffer.from(e.iv,"base64");
  const decipher=crypto.createDecipheriv("aes-256-gcm",key(password,salt),iv);
  decipher.setAuthTag(Buffer.from(e.tag,"base64"));
  return validateState(JSON.parse(Buffer.concat([decipher.update(Buffer.from(e.data,"base64")),decipher.final()]).toString("utf8")));
}
function readState(password) {
  if(!fs.existsSync(STATE_PATH)) return {v:1,queue:[],memory:[]};
  try {return decryptState(fs.readFileSync(STATE_PATH,"utf8"),password);}
  catch {fail("Não foi possível abrir a fila criptografada; confira o secret antes de alterar o estado");}
}
async function fillQueue({state,originals,previous,history,request=ask}) {
  const published=history.slice(0,30).map((poema,i)=>({id:"H-"+(i+1),poema}));
  for(let attempt=0;attempt<4;attempt++){
    const refs=sample(originals,20);
    const hints=Array.from({length:BATCH_SIZE},()=>creativeHint());
    const memory=[...previous.map(({id,ideia})=>({id:"T-"+id,ideia})),...state.memory.slice(-MEMORY_LIMIT).map(({id,ideia})=>({id,ideia}))];
    const avoid=[...originals,...history,...previous.map(p=>p.poema),...state.memory.map(p=>p.poema)];
    const generated=await request("composicao",obj({poemas:arr(poemSchema)}),STYLE+"\n"+FORM+"\n"+CREATIVE_FREEDOM+"\nEscreva 5 haikais inéditos em português. Cada poema é uma criação independente. Há um estímulo aleatório por posição: território, perspectiva e forma podem inspirar um ponto de partida, mas você pode mudar ou abandonar qualquer um deles. Não há cotas, não force combinações nem transforme ideias em fórmulas. Se o estímulo for livre, escolha tudo. Experimente pensamento abstrato, síntese e outras maneiras de pensar além de narrar cenas. A memória indica percepções específicas já exploradas: não as reescreva com outros objetos ou sinônimos. Temas amplos e palavras continuam permitidos. As referências autorais ensinam a voz, não são modelos de frases. Não imite a memória. Retorne os arrays de versos na ordem dos estímulos.",{referencias_autorais:refs,estimulos_opcionais:hints,memoria_de_ideias:memory,publicacoes_recentes:published});
    if(!Array.isArray(generated.poemas)) fail("Resposta de composição inválida");
    const candidates=[];
    for(const v of generated.poemas.slice(0,BATCH_SIZE)){
      const p=lines(v);
      if(!p||[...avoid,...candidates.map(x=>x.poema)].some(other=>similar(p,other))) continue;
      candidates.push({id:candidates.length+1,poema:p});
    }
    if(!candidates.length) continue;
    const review=await request("revisao_e_memoria",obj({revisoes:arr(obj({id:{type:"integer"},ideia:str,voz_adequada:{type:"boolean"},sem_incoerencia_evidente:{type:"boolean"},sem_copia_evidente:{type:"boolean"},repeticao_de:str}))}),FORM+"\nVocê é um revisor de requisitos mínimos e de diversidade, não um crítico literário. Não dê notas, não escolha vencedores e não julgue beleza, profundidade, humor, impacto, clareza subjetiva, estilo, tema ou gosto. voz_adequada é falsa apenas se o narrador em primeira pessoa for explicitamente feminino; personagens femininas são permitidas. sem_incoerencia_evidente é falsa apenas se um erro evidente impedir a leitura, não por paradoxo, abstração, elipse, ambiguidade ou experimentação. sem_copia_evidente é falsa apenas por cópia ou paráfrase claramente reconhecível dos originais. Para cada poema registre em ideia uma descrição específica e curta em português, de preferência até 20 palavras, da percepção central e da situação, sem interpretação excessiva. Compare o poema com a memória, as publicações recentes e candidatos anteriores do lote. Em repeticao_de retorne o ID EXATO de uma referência apenas se a percepção específica, o mecanismo poético e/ou a situação central forem suficientemente próximos para parecer uma reformulação. Exemplo: uma lesma atravessando duas placas diferentes com o mesmo efeito poético, ou uma conversa dificultada pela mão do dentista em ambos os casos. Usar o mesmo tema, objeto ou técnica com outra percepção NÃO é repetição. Não proíba temas nem penalize poemas diferentes. Na dúvida aceite e retorne string vazia. Use somente IDs exatos da memória, publicações ou candidatos anteriores B. Nunca indique o próprio candidato ou um candidato posterior. Retorne uma revisão por ID.",{originais:refs,memoria_de_ideias:memory,publicacoes_recentes:published,candidatos:candidates.map(p=>({...p,ref:"B-"+p.id}))},2200);
    const checks=review.revisoes;
    if(!Array.isArray(checks)||checks.length!==candidates.length||new Set(checks.map(x=>x.id)).size!==candidates.length||!checks.every(x=>candidates.some(p=>p.id===x.id)&&typeof x.ideia==="string"&&x.ideia.trim()&&typeof x.repeticao_de==="string")) fail("Avaliação inválida");
    const known=new Set([...memory.map(p=>p.id),...published.map(p=>p.id)]);
    const approved=[];
    for(const p of candidates){
      const check=checks.find(x=>x.id===p.id);
      if(!check.voz_adequada||!check.sem_incoerencia_evidente||!check.sem_copia_evidente) continue;
      if(check.repeticao_de.trim()&&known.has(check.repeticao_de.trim())) continue;
      approved.push({...p,ideia:check.ideia.trim()});
      known.add("B-"+p.id);
    }
    if(!approved.length) continue;
    // Translate once at replenishment. No API calls are needed while the queue has poems.
    let translated;
    for(let t=0;t<2;t++){
      const result=await request("traducoes",translationSchema,
        "Recrie cada haikai em inglês natural e espanhol natural, mantendo sentido, imagens, voz, humor, ambiguidade e musicalidade. Não acrescente explicações, ideias nem moral. Preserve exatamente três versos não vazios em cada idioma, sem título, pontuação, hífen ou apóstrofo. Use palavras e construções que dispensem pontuação sem erros de grafia. Acentos são permitidos. Narrador em primeira pessoa masculino ou neutro; personagens femininas são permitidas. Mantenha os IDs. Não altere o original português.",
        {poemas:approved.map(({id,poema})=>({id,poema}))},2200);
      const ts=result.traducoes;
      if(Array.isArray(ts)&&ts.length===approved.length&&new Set(ts.map(x=>x.id)).size===approved.length&&ts.every(x=>approved.some(p=>p.id===x.id)&&lines(x.en)&&lines(x.es))){translated=ts;break;}
    }
    if(!translated) fail("Traduções inválidas");
    const batch=approved.map(p=>{
      const tr=translated.find(x=>x.id===p.id);
      const id="N-"+crypto.randomUUID();
      return {id,pt:p.poema,en:lines(tr.en),es:lines(tr.es),ideia:p.ideia};
    });
    state.memory.push(...batch.map(p=>({id:p.id,poema:p.pt,ideia:p.ideia})));
    state.memory=state.memory.slice(-MEMORY_LIMIT);
    state.queue=sample(batch.map(({id,pt,en,es})=>({id,pt,en,es})),batch.length);
    return batch.length;
  }
  fail("Não foi possível preencher a fila");
}
async function publishNext({state,haikais,originals,previous,request=ask,now=new Date()}) {
  let generated=0;
  if(!state.queue.length) generated=await fillQueue({state,originals,previous,history:haikais.map(h=>h.pt).filter(p=>typeof p==="string"),request});
  // The existing public JSON format, dates and monotonically increasing numbers are preserved.
  const p=state.queue.shift();
  const number=haikais.reduce((max,h)=>Math.max(max,h.number||0),0)+1;
  const date=now.toISOString().split("T")[0];
  const id=now.toISOString().replace(/[:.]/g,"-");
  const entry={id,date,number,pt:p.pt,en:p.en,es:p.es};
  haikais.unshift(entry);
  return {entry,generated};
}
async function main() {
  const password=process.env[SECRET_NAME];
  if(!process.env.OPENAI_API_KEY||!process.env.AUTORAIS_JSON||!process.env.HAIKAI_MEMORY_JSON||!password) fail("Configure os quatro secrets de geração");
  let corpus;
  try {corpus=JSON.parse(process.env.AUTORAIS_JSON);} catch {fail("AUTORAIS_JSON inválido");}
  if(!Array.isArray(corpus)||corpus.length!==100||!corpus.every(p=>Array.isArray(p.versos)&&p.versos.length===3&&p.versos.every(v=>typeof v==="string"&&v.trim()))) fail("Corpus deve conter os 100 originais em três versos");
  const originals=corpus.map(p=>p.versos.join("\n"));
  const previous=seedMemory(process.env.HAIKAI_MEMORY_JSON);
  const haikais=JSON.parse(fs.readFileSync(DATA_PATH,"utf8"));
  if(!Array.isArray(haikais)||!haikais.every(h=>h&&typeof h.pt==="string")) fail("Histórico inválido");
  const state=readState(password);
  const result=await publishNext({state,haikais,originals,previous});
  validateState(state);
  const encrypted=encryptState(state,password);
  // Both files are committed and pushed together by the workflow.
  fs.writeFileSync(STATE_PATH+".tmp",encrypted,{encoding:"utf8",mode:0o600});
  fs.writeFileSync(DATA_PATH+".tmp",JSON.stringify(haikais,null,2),"utf8");
  fs.renameSync(STATE_PATH+".tmp",STATE_PATH);
  fs.renameSync(DATA_PATH+".tmp",DATA_PATH);
  console.log("Haikai #"+result.entry.number+" gerado. Novos no lote: "+result.generated+"; fila restante: "+state.queue.length+"; memória inicial: "+previous.length+"; memória de produção: "+state.memory.length+"; chamadas: "+usage.requests+"; tokens de entrada: "+usage.input+"; saída: "+usage.output+"; custo estimado US$ "+((usage.input*2+usage.output*10)/1e6).toFixed(4));
}
if(require.main===module) main().catch(e=>{console.error("Geração interrompida: "+(e instanceof Error&&/^(Configure|AUTORAIS|HAIKAI|Corpus|Histórico|Falha na API|Resposta|Não foi possível|Avaliação|Traduções|Estado)/.test(e.message)?e.message:"erro interno"));process.exitCode=1;});
module.exports={publishNext,fillQueue,seedMemory,validateState,encryptState,decryptState,lines,similar};
