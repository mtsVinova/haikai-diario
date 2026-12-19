import { NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const cookie = "haikai_admin";
const reply = (data: unknown, status=200) => NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
function equal(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
function sign(s:string){const key=process.env.ADMIN_SESSION_SECRET;if(!key||key.length<32)throw Error("Configuração de sessão ausente");return createHmac("sha256",key).update(s).digest("hex");}
function authorized(req:NextRequest){const [exp,sig]= (req.cookies.get(cookie)?.value||"").split(".");return !!sig&&Number(exp)>Date.now()&&equal(sig,sign(exp));}
async function db(query:string,method="GET",body?:unknown){
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY,url=process.env.SUPABASE_URL;
 if(!key||!url)throw Error("Banco não configurado");
 const headers:Record<string,string>={apikey:key,"Content-Type":"application/json",Prefer:"return=representation"};
 if(!key.startsWith("sb_secret_"))headers.Authorization="Bearer "+key;
 const res=await fetch(url.replace(/\/$/,"")+"/rest/v1/"+(query.startsWith("rpc/")?query:"haikai_curadoria"+query),{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:"no-store"});
 if(!res.ok)throw Error("Banco: HTTP "+res.status);return res.json();
}
export async function GET(req:NextRequest){try{if(!authorized(req))return reply({error:"Entre para continuar"},401);return reply(await db("?select=id,pt,status,created_at,queue_position&order=queue_position.asc&limit=1000"));}catch{return reply({error:"Falha na conexão ou configuração"},503);}}
export async function POST(req:NextRequest){
 try{
 if(req.headers.get("origin")!==req.nextUrl.origin)return reply({error:"Origem inválida"},403);
 const b=await req.json();
 if(b.action==="login"){
 const allowed=await db("rpc/haikai_login_attempt","POST",{p_bucket:"admin-global"});
 if(!allowed)return reply({error:"Muitas tentativas. Aguarde 15 minutos."},429);
 const password=process.env.ADMIN_PASSWORD;
 if(!password)return reply({error:"Configure a senha administrativa"},503);
 if(typeof b.password!=="string"||!equal(b.password,password))return reply({error:"Senha inválida"},401);
 const exp=String(Date.now()+30*86400000),res=reply({ok:true});
 res.cookies.set(cookie,exp+"."+sign(exp),{httpOnly:true,secure:true,sameSite:"strict",path:"/",maxAge:30*86400});return res;
 }
 if(!authorized(req))return reply({error:"Sessão expirada"},401);
 if(b.action==="logout"){const res=reply({ok:true});res.cookies.delete(cookie);return res;}
 if(b.action==="generate"){
 const count=Number(b.count),token=process.env.GITHUB_CURADORIA_TOKEN;
 if(![5,10,20,30].includes(count))return reply({error:"Quantidade inválida"},400);
 if(!token)return reply({error:"Token de geração ainda não configurado"},503);
 const res=await fetch("https://api.github.com/repos/mtsVinova/haikai-diario/actions/workflows/generate-curadoria.yml/dispatches",{method:"POST",headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json","Content-Type":"application/json","X-GitHub-Api-Version":"2022-11-28"},body:JSON.stringify({ref:process.env.VERCEL_ENV==="production"?"main":(process.env.CURADORIA_REF||"curadoria-admin"),inputs:{quantidade:String(count)}})});
 return res.ok?reply({ok:true}):reply({error:"GitHub recusou geração: HTTP "+res.status},503);
 }
 if(b.action==="move"){
 if(!/^[0-9a-f-]{36}$/i.test(b.id||""))return reply({error:"ID inválido"},400);
 const moved=await db("rpc/haikai_move","POST",{p_id:b.id,p_direction:b.direction});
 return moved?reply({ok:true}):reply({error:"Posição indisponível"},409);
 }
 if(!/^[0-9a-f-]{36}$/i.test(b.id||""))return reply({error:"ID inválido"},400);
 if(b.action==="delete"){
 if(typeof b.id!=="string"||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(b.id))return reply({error:"ID inválido"},400);
 const rows=await db("?id=eq."+b.id+"&status=eq.rejected","DELETE");
 return rows.length?reply({ok:true}):reply({error:"Poema não encontrado ou não está reprovado"},409);
 }
 if(!["approved","rejected","pending"].includes(b.status))return reply({error:"Estado inválido"},400);
 const pt=typeof b.pt==="string"?b.pt.trim():null;
 if(pt!==null&&(pt.length>2000||pt.split("\n").length!==3||!pt.split("\n").every((s:string)=>/^[\p{L}\p{M}]+(?: +[\p{L}\p{M}]+)*$/u.test(s))))return reply({error:"Use três versos sem pontuação"},400);
 const rows=await db("?id=eq."+b.id+"&status=in.(pending,approved,rejected)","PATCH",{status:b.status,reviewed_at:new Date().toISOString(),...(pt!==null?{pt,en:null,es:null}:{})});
 return rows.length?reply({ok:true}):reply({error:"Poema indisponível"},409);
 }catch{return reply({error:"Falha na operação"},503);}
}
