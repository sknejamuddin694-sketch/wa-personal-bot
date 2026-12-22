# WA Personal Bot

Private WhatsApp personal dashboard using Node.js, Express, Socket.IO and Baileys.

## Deploy on Render
- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Add environment variables `DASHBOARD_PASSWORD` and `SESSION_SECRET` with long random values.
- Health check path: `/healthz`

## Use
1. Open the service URL and sign in with DASHBOARD_PASSWORD.
2. Enter your own WhatsApp number in international format, digits only (example: 919876543210).
3. Press Get pairing code. On your phone open WhatsApp > Linked devices > Link a device > Link with phone number instead.
4. Enter the code. Alternatively press Start connection and scan the QR.
5. Auto reply can be enabled for one-to-one incoming chats. Group chats are ignored.

## Important
Baileys is an unofficial WhatsApp Web client, not the official WhatsApp Business API. Compatibility can change and WhatsApp may restrict unofficial clients. Use only your own account and never share pairing codes, QR codes, or auth files.

Render's free web services can sleep and have ephemeral filesystems. That means the WhatsApp session may disconnect or be lost on restart/redeploy. For reliable persistent 24/7 linking, use a paid persistent disk/service or a VPS. Dashboard login sessions and auto-reply settings are in memory and reset on restart.
