require("dotenv").config();
const express=require("express"),http=require("http"),session=require("express-session");
const {Server}=require("socket.io"),QRCode=require("qrcode"),path=require("path"),fs=require("fs"),crypto=require("crypto");
const {default:makeWASocket,useMultiFileAuthState,DisconnectReason,fetchLatestBaileysVersion}=require("@whiskeysockets/baileys");
const app=express(),server=http.createServer(app),io=new Server(server);
const PORT=Number(process.env.PORT||3000),HOST=process.env.HOST||"0.0.0.0";
app.set("trust proxy",1);app.use(express.json({limit:"20kb"}));
app.use(session({name:"wa_bot_session",secret:process.env.SESSION_SECRET||"wa-session-change-this",resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:"lax",secure:"auto"}}));
app.use(express.static(path.join(__dirname,"public")));
const DATA=path.join(__dirname,"data"),AUTH=path.join(__dirname,"auth_info");
fs.mkdirSync(DATA,{recursive:true});fs.mkdirSync(AUTH,{recursive:true});
const DB=path.join(DATA,"accounts.json");
let accounts={};
try{accounts=JSON.parse(fs.readFileSync(DB,"utf8"))}catch{}
function save(){fs.writeFileSync(DB,JSON.stringify(Object.fromEntries([...registry].map(([id,a])=>[id,{id:a.id,name:a.name,apiKey:a.apiKey,createdAt:a.createdAt}])) ,null,2))}
const registry=new Map();
for(const [id,a] of Object.entries(accounts)){registry.set(id,{...a,sock:null,connected:false,connecting:false,qr:null,logs:[],autoReply:{enabled:false,message:"Thanks for your message! I will reply soon."}})}
function log(a,msg){const x={time:new Date().toISOString(),message:String(msg).slice(0,250)};a.logs.unshift(x);a.logs=a.logs.slice(0,50);io.emit("log",{accountId:a.id,...x})}
function publicAccount(a){return{id:a.id,name:a.name,connected:a.connected,connecting:a.connecting,apiKey:a.apiKey,createdAt:a.createdAt,autoReply:a.autoReply}}
function findKey(key){return [...registry.values()].find(a=>a.apiKey===key)}
async function start(a){
 if(a.connecting||a.connected)return;a.connecting=true;io.emit("status",publicAccount(a));
 try{
  const folder=path.join(AUTH,a.id);fs.mkdirSync(folder,{recursive:true});
  const {state,saveCreds}=await useMultiFileAuthState(folder);
  const {version}=await fetchLatestBaileysVersion();
  a.sock=makeWASocket({auth:state,version,printQRInTerminal:false,browser:["Ubuntu","Chrome","20.0.0"],markOnlineOnConnect:false,syncFullHistory:false,connectTimeoutMs:60000,defaultQueryTimeoutMs:60000});
  a.sock.ev.on("creds.update",saveCreds);
  a.sock.ev.on("connection.update",async({connection,lastDisconnect,qr})=>{
   if(qr){a.qr=await QRCode.toDataURL(qr);io.emit("qr",{accountId:a.id,qr:a.qr});}
   if(connection==="open"){a.connected=true;a.connecting=false;a.qr=null;log(a,"WhatsApp connected.");io.emit("status",publicAccount(a));}
   if(connection==="close"){a.connected=false;a.connecting=false;io.emit("status",publicAccount(a));const code=lastDisconnect?.error?.output?.statusCode;log(a,"Connection closed: "+(code||"unknown"));if(code!==DisconnectReason.loggedOut)setTimeout(()=>start(a).catch(e=>log(a,e.message)),4000);}
  });
  a.sock.ev.on("messages.upsert",async({messages,type})=>{if(type!=="notify"||!a.autoReply.enabled)return;for(const m of messages){const jid=m.key.remoteJid;if(!m.message||m.key.fromMe||!jid||jid==="status@broadcast"||jid.endsWith("@g.us"))continue;try{await a.sock.sendMessage(jid,{text:a.autoReply.message});log(a,"Auto-replied to a personal chat.")}catch(e){log(a,e.message)}}});
 }catch(e){a.connecting=false;log(a,"Start failed: "+e.message);throw e}
}
app.get("/healthz",(_q,s)=>s.json({ok:true,service:"wa-personal-bot",accounts:registry.size}));
app.get("/api/accounts",(_q,s)=>s.json({accounts:[...registry.values()].map(publicAccount)}));
app.post("/api/accounts",(_q,s)=>{
 const id=crypto.randomUUID().slice(0,8),a={id,name:"WhatsApp "+(registry.size+1),apiKey:"wa_"+crypto.randomBytes(24).toString("hex"),createdAt:new Date().toISOString(),sock:null,connected:false,connecting:false,qr:null,logs:[],autoReply:{enabled:false,message:"Thanks for your message! I will reply soon."}};
 registry.set(id,a);save();s.status(201).json({account:publicAccount(a),apiKey:a.apiKey});
});
app.post("/api/accounts/:id/pairing-code",async(q,s)=>{
 const a=registry.get(q.params.id);if(!a)return s.status(404).json({error:"Account not found"});
 const phone=String(q.body.phoneNumber||"").replace(/\D/g,"");if(!/^\d{8,15}$/.test(phone))return s.status(400).json({error:"Use country code and number, digits only."});
 try{
  if(a.sock){try{a.sock.end(undefined)}catch{}a.sock=null;a.connecting=false;a.connected=false;}
  await start(a);
  if(!a.sock)throw Error("WhatsApp socket did not start.");
  const sock=a.sock,deadline=Date.now()+30000;
  while(Date.now()<deadline&&!sock.ws?.isOpen){if(a.sock!==sock)throw Error("WhatsApp socket restarted. Retry once.");await new Promise(resolve=>setTimeout(resolve,250));}
  if(!sock.ws?.isOpen)throw Error("WhatsApp server connection timed out. Please retry.");
  const code=await sock.requestPairingCode(phone);
  a.qr=null;log(a,"Pairing code generated for phone ending "+phone.slice(-4)+".");
  s.json({ok:true,code,accountId:a.id});
 }catch(e){log(a,"Pairing code failed: "+e.message);s.status(502).json({ok:false,error:"WhatsApp connection failed: "+(e.message||"unknown error")+". Wait 15 seconds and request a fresh code."})}
});
app.post("/api/accounts/:id/connect",async(q,s)=>{const a=registry.get(q.params.id);if(!a)return s.status(404).json({error:"Account not found"});try{await start(a);s.json({ok:true})}catch(e){s.status(500).json({error:e.message})}});
app.post("/api/accounts/:id/disconnect",async(q,s)=>{const a=registry.get(q.params.id);if(!a)return s.status(404).json({error:"Account not found"});try{if(a.sock)await a.sock.logout();a.sock=null;a.connected=false;a.connecting=false;a.qr=null;s.json({ok:true})}catch(e){s.status(500).json({error:e.message})}});
app.get("/api/accounts/:id/qr",(q,s)=>{const a=registry.get(q.params.id);if(!a)return s.status(404).json({error:"Account not found"});s.json({qr:a.qr})});
app.post("/api/accounts/:id/autoreply",(q,s)=>{const a=registry.get(q.params.id);if(!a)return s.status(404).json({error:"Account not found"});a.autoReply={enabled:Boolean(q.body.enabled),message:String(q.body.message||"").trim().slice(0,1000)||"Thanks for your message!"};s.json({autoReply:a.autoReply})});
app.get("/api/status",(_q,s)=>s.json({accounts:[...registry.values()].map(publicAccount)}));
// API: GET /send?q=919876543210&msg=hello&key=wa_xxx
app.get("/send",async(q,s)=>{
 const key=String(q.query.key||""),a=findKey(key);
 if(!a)return s.status(401).json({ok:false,error:"Invalid API key"});
 const to=String(q.query.q||"").replace(/\D/g,""),msg=String(q.query.msg||"").trim();
 if(!/^\d{8,15}$/.test(to)||!msg)return s.status(400).json({ok:false,error:"Required: q=phone number and msg=message"});
 if(!a.connected||!a.sock)return s.status(409).json({ok:false,error:"WhatsApp account is not connected",accountId:a.id});
 try{const jid=to+"@s.whatsapp.net";const result=await a.sock.sendMessage(jid,{text:msg.slice(0,4000)});log(a,"API message sent to "+to);return s.json({ok:true,accountId:a.id,to,messageId:result?.key?.id||null})}
 catch(e){return s.status(502).json({ok:false,error:"WhatsApp send failed",details:e.message})}
});
io.on("connection",socket=>{socket.emit("accounts",[...registry.values()].map(publicAccount));for(const a of registry.values())socket.emit("qr",{accountId:a.id,qr:a.qr})});
app.get("*",(_q,s)=>s.sendFile(path.join(__dirname,"public","index.html")));
server.listen(PORT,HOST,()=>{
 console.log("WA Control Panel listening on "+HOST+":"+PORT);
 // Restore WhatsApp sessions after a process restart when auth files are present.
 setTimeout(()=>{
  for(const a of registry.values()){
   start(a).catch(e=>log(a,"Session restore failed: "+e.message));
  }
 },3000);
});
