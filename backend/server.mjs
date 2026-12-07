import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {timingSafeEqual} from 'node:crypto';
const origin=process.env.SITE_ORIGIN, token=process.env.ADMIN_TOKEN;
if(!origin||!token||token.length<32)throw Error('Set SITE_ORIGIN and ADMIN_TOKEN (32+ characters)');
const db=new DatabaseSync(process.env.DB_PATH||'inquiries.sqlite');
db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS inquiries (id TEXT PRIMARY KEY, received TEXT NOT NULL, data TEXT NOT NULL)');
const insert=db.prepare('INSERT OR IGNORE INTO inquiries VALUES (?,?,?)');
const limits=new Map();
const fields={name:100,business:150,location:120,budget:100,email:254,message:3000};
const reply=(res,code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
http.createServer(async(req,res)=>{try{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/inquiries'&&req.method==='GET'){
 const a=Buffer.from(req.headers.authorization||''),b=Buffer.from('Bearer '+token);if(a.length!==b.length||!timingSafeEqual(a,b))return reply(res,401,{ok:false});
 return reply(res,200,db.prepare('SELECT * FROM inquiries ORDER BY received DESC').all().map(r=>({id:r.id,received:r.received,...JSON.parse(r.data)})));}
 if(path!=='/api/inquiry')return reply(res,404,{ok:false});
 if(req.headers.origin!==origin)return reply(res,403,{ok:false});
 res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');
 if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}if(req.method!=='POST')return reply(res,405,{ok:false});
 if(!req.headers['content-type']?.startsWith('application/json'))return reply(res,415,{ok:false});
 const now=Date.now(),ip=req.socket.remoteAddress;for(const [key,value] of limits)if(now-value.start>600000)limits.delete(key);const rate=limits.get(ip)||{start:now,count:0};if(++rate.count>20)return reply(res,429,{ok:false});limits.set(ip,rate);
 let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>24000){reply(res,413,{ok:false});return;}}
 let input;try{input=JSON.parse(raw);}catch{return reply(res,400,{ok:false});}if(!input||typeof input!=='object'||input.website||typeof input.requestId!=='string'||!/^[a-f0-9-]{32,36}$/i.test(input.requestId))return reply(res,400,{ok:false});
 const data={};for(const [key,max] of Object.entries(fields)){const value=input[key];if(typeof value!=='string'||value.length>max||(!value.trim()&&key!=='message'))return reply(res,400,{ok:false});data[key]=value.trim();}if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))return reply(res,400,{ok:false});
 const existing=db.prepare('SELECT data FROM inquiries WHERE id=?').get(input.requestId);if(existing&&existing.data!==JSON.stringify(data))return reply(res,409,{ok:false});
 insert.run(input.requestId,new Date().toISOString(),JSON.stringify(data));return reply(res,200,{ok:true});
 }catch(e){console.error('Request failed:',e.message);if(!res.headersSent)reply(res,500,{ok:false});else res.end();}}).listen(Number(process.env.PORT||8787),'0.0.0.0');
