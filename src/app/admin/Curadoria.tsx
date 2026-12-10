"use client";
import {useEffect,useState} from "react";
type Poem={id:string;pt:string;status:string;queue_position:number};
export default function Curadoria(){
 const [rows,setRows]=useState<Poem[]>([]),[logged,setLogged]=useState(false),[password,setPassword]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false),[tab,setTab]=useState("pending"),[edit,setEdit]=useState("");
 const current=rows.find(p=>p.status===tab);
 async function load(){const r=await fetch("/api/admin",{cache:"no-store"});if(r.status===401){setLogged(false);return;}if(!r.ok)throw Error("Não foi possível conectar ao banco");setRows(await r.json());setLogged(true);}
 useEffect(()=>{load().catch(e=>setError(e.message));},[]);
 useEffect(()=>{setEdit(current?.pt||"");},[current?.id,current?.pt]);
 async function action(body:unknown){setBusy(true);setError("");try{const r=await fetch("/api/admin",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error);await load();setPassword("");}catch(e){setError(e instanceof Error?e.message:"Erro");}finally{setBusy(false);}}
 const count=(s:string)=>rows.filter(p=>p.status===s).length;
 return <main style={{maxWidth:560,margin:"auto",padding:"2rem",fontFamily:"system-ui",minHeight:"100dvh"}}>
 <h1>três linhas · curadoria</h1>{error&&<p role="alert">{error}</p>}
 {!logged?<form onSubmit={e=>{e.preventDefault();action({action:"login",password});}}><label>Senha administrativa<br/><input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label><button disabled={busy}>Entrar</button></form>:<>
 <p>{count("pending")} pendentes · {count("approved")} aprovados · {count("approved")/2} dias de fila</p>
 <nav style={{display:"flex",gap:8,flexWrap:"wrap"}}>{[["pending","Avaliar"],["approved","Fila"],["rejected","Reprovados"],["published","Publicados"]].map(([s,label])=><button key={s} disabled={tab===s} onClick={()=>setTab(s)}>{label} ({count(s)})</button>)}</nav>
 {tab==="pending"?current?<section style={{marginTop:24}}><textarea aria-label="Editar poema" rows={6} style={{width:"100%",fontSize:20,lineHeight:1.6}} value={edit} onChange={e=>setEdit(e.target.value)}/><div style={{display:"flex",gap:12,marginTop:12}}><button disabled={busy} onClick={()=>action({id:current.id,status:"rejected",pt:edit})}>Reprovar</button><button disabled={busy} onClick={()=>action({id:current.id,status:"approved",pt:edit})}>Aprovar</button></div></section>:<p>Nenhum poema aguardando avaliação.</p>:rows.filter(p=>p.status===tab).map(p=><article key={p.id} style={{borderBottom:"1px solid #aaa",padding:"1rem 0"}}><p style={{whiteSpace:"pre-wrap"}}>{p.pt}</p>{tab!=="published"&&<button disabled={busy} onClick={()=>action({id:p.id,status:"pending"})}>Voltar para avaliação</button>}</article>)}
 <footer style={{marginTop:32}}><button disabled={busy} onClick={()=>load().catch(e=>setError(e.message))}>Atualizar</button> <button disabled={busy} onClick={()=>action({action:"logout"})}>Sair</button></footer></>}
 </main>;
}
