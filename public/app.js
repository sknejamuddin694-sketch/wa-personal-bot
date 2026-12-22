const $ = id => document.getElementById(id);
let socket;
async function api(url, options = {}) {
  const response = await fetch(url, { headers: { "Content-Type": "application/json" }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}
function showDashboard() {
  $("loginView").classList.add("hidden"); $("dashboard").classList.remove("hidden"); $("logoutBtn").classList.remove("hidden");
  if (!socket) { socket = io(); socket.on("status", renderStatus); socket.on("qr", renderQr); socket.on("log", addLog); }
  refresh();
}
function renderStatus(data) {
  $("connectionText").textContent = data.connected ? "Connected" : data.connecting ? "Connecting…" : "Disconnected";
  $("connectionHint").textContent = data.connected ? "WhatsApp session is active" : data.connecting ? "Waiting for device link" : "Not linked yet";
  $("statusDot").style.background = data.connected ? "#3cda91" : "#d69b55";
  $("autoText").textContent = data.autoReply?.enabled ? "On" : "Off";
  if (data.autoReply) { $("autoToggle").checked = data.autoReply.enabled; $("replyMessage").value = data.autoReply.message; }
  $("logs").innerHTML = ""; (data.logs || []).forEach(addLog);
}
function renderQr(data) {
  const img = $("qrImage");
  if (data) { img.src = data; img.classList.remove("hidden"); $("qrPlaceholder").classList.add("hidden"); }
  else { img.classList.add("hidden"); $("qrPlaceholder").classList.remove("hidden"); }
}
function addLog(item) {
  if ($("logs").querySelector(".muted")) $("logs").innerHTML = "";
  const row = document.createElement("div"), time = document.createElement("span"), message = document.createElement("span");
  row.className = "log-item"; time.className = "log-time"; time.textContent = new Date(item.time).toLocaleTimeString(); message.textContent = item.message;
  row.append(time, message); $("logs").prepend(row); while ($("logs").children.length > 50) $("logs").lastChild.remove();
}
async function refresh() { try { const data = await api("/api/status"); renderStatus(data); const qr = await api("/api/qr"); renderQr(qr.qr); } catch {} }
$("loginForm").addEventListener("submit", async e => { e.preventDefault(); $("loginError").textContent = ""; try { await api("/api/login", { method: "POST", body: JSON.stringify({ password: $("password").value }) }); showDashboard(); } catch (err) { $("loginError").textContent = err.message; } });
$("pairBtn").addEventListener("click", async () => {
  const phoneNumber = $("phoneNumber").value.replace(/\D/g, ""), result = $("pairResult");
  result.textContent = "Requesting pairing code…"; $("pairBtn").disabled = true;
  try { const data = await api("/api/pairing-code", { method: "POST", body: JSON.stringify({ phoneNumber }) }); result.textContent = `Pairing code: ${data.code}\nWhatsApp → Linked devices → Link with phone number instead.`; }
  catch (err) { result.textContent = err.message; }
  finally { $("pairBtn").disabled = false; }
});
$("connectBtn").addEventListener("click", async () => { $("connectBtn").disabled = true; $("connectBtn").textContent = "Starting…"; try { await api("/api/connect", { method: "POST", body: "{}" }); } catch (e) { alert(e.message); } finally { $("connectBtn").disabled = false; $("connectBtn").textContent = "Start connection"; refresh(); } });
$("disconnectBtn").addEventListener("click", async () => { if (!confirm("Log out this WhatsApp session? You will need to link it again.")) return; try { await api("/api/disconnect", { method: "POST", body: "{}" }); } catch (e) { alert(e.message); } });
$("saveReply").addEventListener("click", async () => { try { const data = await api("/api/autoreply", { method: "POST", body: JSON.stringify({ enabled: $("autoToggle").checked, message: $("replyMessage").value }) }); $("replyFeedback").textContent = "Settings saved."; renderStatus({ autoReply: data.autoReply, connected: $("connectionText").textContent === "Connected" }); } catch (e) { $("replyFeedback").textContent = e.message; } });
$("logoutBtn").addEventListener("click", async () => { await api("/api/logout", { method: "POST", body: "{}" }).catch(() => {}); location.reload(); });
api("/api/status").then(showDashboard).catch(() => {});
