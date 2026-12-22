require("dotenv").config();

const express = require("express");
const http = require("http");
const session = require("express-session");
const { Server } = require("socket.io");
const QRCode = require("qrcode");
const path = require("path");
const fs = require("fs");
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require("@whiskeysockets/baileys");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const PASSWORD = process.env.DASHBOARD_PASSWORD;
const SECRET = process.env.SESSION_SECRET;

if (!PASSWORD || !SECRET || PASSWORD.startsWith("change-this")) {
  console.error("Set DASHBOARD_PASSWORD and SESSION_SECRET in the service environment.");
  process.exit(1);
}
app.set("trust proxy", 1);
const sessionMiddleware = session({
  name: "wa_bot_session", secret: SECRET, resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: "auto", maxAge: 8 * 60 * 60 * 1000 }
});
app.use(express.json({ limit: "20kb" }));
app.use(sessionMiddleware);
app.use(express.static(path.join(__dirname, "public")));
io.engine.use(sessionMiddleware);
const authRequired = (req, res, next) => req.session?.authenticated ? next() : res.status(401).json({ error: "Login required" });

app.post("/api/login", (req, res) => {
  const supplied = String(req.body.password || "");
  const a = Buffer.from(supplied), b = Buffer.from(PASSWORD);
  if (a.length !== b.length || !require("crypto").timingSafeEqual(a, b)) return res.status(401).json({ error: "Incorrect password" });
  req.session.authenticated = true;
  res.json({ ok: true });
});
app.post("/api/logout", authRequired, (req, res) => req.session.destroy(() => res.json({ ok: true })));

let sock = null, connecting = false, connected = false, latestQr = null;
let autoReply = { enabled: false, message: "Thanks for your message! I will reply soon." };
let recentLogs = [];
function log(message) {
  const item = { time: new Date().toISOString(), message: String(message).slice(0, 300) };
  recentLogs.unshift(item); recentLogs = recentLogs.slice(0, 50); io.emit("log", item);
}
function status() { return { connected, connecting, autoReply, logs: recentLogs }; }

async function startWhatsApp() {
  if (connecting || connected) return;
  connecting = true; latestQr = null; io.emit("status", status());
  try {
    fs.mkdirSync(path.join(__dirname, "auth_info"), { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(path.join(__dirname, "auth_info"));
    sock = makeWASocket({ auth: state, printQRInTerminal: false, browser: ["WA Personal Bot", "Chrome", "1.0.0"], markOnlineOnConnect: false, syncFullHistory: false });
    sock.ev.on("creds.update", saveCreds);
    sock.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
      if (qr) { latestQr = await QRCode.toDataURL(qr); io.emit("qr", latestQr); log("Linking QR is ready."); }
      if (connection === "open") { connected = true; connecting = false; latestQr = null; io.emit("qr", null); log("WhatsApp connected."); io.emit("status", status()); }
      if (connection === "close") {
        connected = false; connecting = false; io.emit("status", status());
        const code = lastDisconnect?.error?.output?.statusCode;
        log(`Connection closed (${code || "unknown"}).`);
        if (code !== DisconnectReason.loggedOut) setTimeout(() => startWhatsApp().catch(e => log(e.message)), 4000);
        else log("Session logged out; link the device again.");
      }
    });
    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify" || !autoReply.enabled) return;
      for (const msg of messages) {
        if (!msg.message || msg.key.fromMe || msg.key.remoteJid === "status@broadcast") continue;
        const jid = msg.key.remoteJid;
        if (!jid || jid.endsWith("@g.us")) continue;
        try { await sock.sendMessage(jid, { text: autoReply.message }); log("Auto-replied to a personal chat."); }
        catch (e) { log(`Auto-reply failed: ${e.message}`); }
      }
    });
  } catch (e) { connecting = false; log(`Start failed: ${e.message}`); io.emit("status", status()); throw e; }
}
app.get("/healthz", (_req, res) => res.json({ ok: true }));
app.get("/api/status", authRequired, (_req, res) => res.json(status()));
app.get("/api/qr", authRequired, (_req, res) => res.json({ qr: latestQr }));
app.post("/api/pairing-code", authRequired, async (req, res) => {
  const phoneNumber = String(req.body.phoneNumber || "").replace(/\D/g, "");
  if (!/^\d{8,15}$/.test(phoneNumber)) return res.status(400).json({ error: "Enter country code and number, digits only (8–15 digits)." });
  if (connected) return res.status(409).json({ error: "WhatsApp is already connected." });
  try {
    if (!sock) await startWhatsApp();
    if (!sock) throw new Error("WhatsApp socket is not ready. Try again shortly.");
    const code = await sock.requestPairingCode(phoneNumber);
    latestQr = null; io.emit("qr", null); log("Pairing code generated.");
    res.json({ ok: true, code });
  } catch (e) { log(`Pairing code request failed: ${e.message}`); res.status(500).json({ error: e.message || "Could not generate pairing code" }); }
});
app.post("/api/connect", authRequired, async (_req, res) => { try { await startWhatsApp(); res.json({ ok: true }); } catch { res.status(500).json({ error: "Could not start WhatsApp connection" }); } });
app.post("/api/disconnect", authRequired, async (_req, res) => {
  try { if (sock) await sock.logout(); sock = null; connected = false; connecting = false; latestQr = null; io.emit("qr", null); io.emit("status", status()); log("WhatsApp logged out."); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.post("/api/autoreply", authRequired, (req, res) => {
  const enabled = Boolean(req.body.enabled), message = String(req.body.message || "").trim().slice(0, 1000);
  if (enabled && !message) return res.status(400).json({ error: "Enter an auto-reply message" });
  autoReply = { enabled, message: message || autoReply.message }; io.emit("status", status()); res.json({ ok: true, autoReply });
});
io.use((socket, next) => socket.request.session?.authenticated ? next() : next(new Error("Unauthorized")));
io.on("connection", socket => { socket.emit("status", status()); socket.emit("qr", latestQr); });
app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
server.listen(PORT, HOST, () => console.log(`WA Personal Bot listening on ${HOST}:${PORT}`));
