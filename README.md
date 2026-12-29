# ConnectLive

Group browser meetings for up to 10 people. React/Vite and Tailwind render the client; Express/Socket.IO owns temporary room codes, membership and chat. LiveKit (open-source and self-hostable) is the WebRTC SFU for media. Each participant publishes one set of tracks to the SFU, which forwards subscriptions; the browser does not create a full mesh. No database, recording, login, paid SDK or hosted media service is required.

## Local setup

**Already running?** Open http://localhost:5173 and check http://localhost:5000/health. If both respond, don't start another copy or bypass Vite's lock. Press Ctrl+C in a failed watcher that says “Waiting for file changes”. If your prompt already ends in the desired folder, skip the directory change. From the project root you can also run `npm --prefix server run dev` and `npm --prefix client run dev` in separate terminals.

Install Node.js 24 LTS with npm and Docker Desktop. From the project root start the local SFU first with `docker compose up -d`. The dev container advertises `127.0.0.1` for same-computer testing; to test from other devices, set `LIVEKIT_NODE_IP` in the project-root `.env` to the host's LAN IP and use that host IP in `LIVEKIT_URL`. The dev container uses LiveKit's local-only `devkey` / `secret` credentials; do not use these on a public deployment. Start the app from the project root in two different terminals:

**Terminal 1 — backend (port 5000).** If already in `server`, skip `cd server`. Node runs the source directly. Use `npm start` or `npm run dev` (auto-restart on edits), not both. The optional server `npm run build` only checks syntax.

~~~sh
cd server
npm ci
npm test
npm start
~~~

**Terminal 2 — frontend (port 5173).** Open a new terminal at the project root. If starting inside `server`, use `cd ../client` instead of `cd client`. Only the client produces a production bundle.

~~~sh
cd client
npm ci
npm run build
npm run dev
~~~

Open http://localhost:5173 (not 127.0.0.1). The backend defaults to port 5000; GET /health returns JSON. Copy `server/.env.example` to `server/.env` (required for the local development credentials). The backend sends a short-lived LiveKit token and browser-reachable `LIVEKIT_URL` after room admission. For a remote browser, set `LIVEKIT_URL` to a public `wss://` URL; `ws://localhost:7880` works only on the same computer.

Create a meeting, copy the invite, enable desired devices, enter a name and join. The lobby does not reserve a seat. Both the backend membership map and LiveKit room config enforce the ten-participant maximum. Use headphones for local testing.

## Protocol and boundaries

Use Socket.IO v4 over WebSocket. Pass payload then acknowledgment callback; errors return {error} and emit connection-error, room-full or room-not-found. No client-supplied sender identity or room routing after admission. Socket.IO handles membership and chat only; SDP/ICE media signaling is not used. Media tokens are signed with the backend-only LiveKit API secret and grant room join, publish and subscribe for one hour.

| Client event | Payload | Result |
| --- | --- | --- |
| create-room | {} | room-created and ack {code}, eight random base32 symbols |
| check-room | {code} | {ok:true} if available |
| join-room | {code,name,mic,camera} | room-joined and ack {peers,token,livekitUrl}; existing members get user-joined with public member data |
| send-message | string, 1–1000 characters | receive-message {id,name,time,body} to members, server timestamp in ms |
| leave-room | {} | user-disconnected with departing socket ID; transport loss triggers same notice |

Chat and leave acknowledge {ok:true}. The UI keeps only the last 200 messages in memory. Chat is transport encrypted in production, not end-to-end encrypted. Names are self-reported. Treat links like passwords: anyone holding one can take an open seat. URLs can appear in browser history or hosting logs. SFU transport encryption is not end-to-end encryption. No automatic recording; other users could still capture their screen.

Unused rooms expire after ROOM_EXPIRY_MINUTES (30 by default); explicit last leave deletes immediately, unexpected last disconnect allows 30 seconds for reconnect. Sweep every five seconds. No active room timeout. Restarting the process loses all rooms. Limits: 40 create/check/join attempts per IP per minute, 250 handled events per socket per ten seconds, 64 KiB packet cap. Origin checks are not authentication. Keep TRUST_PROXY=false unless the backend is accessible only behind a trusted proxy that appends the real client IP as the last X-Forwarded-For entry. Otherwise clients could spoof it. Use edge abuse controls for public traffic.

## Production deployment requirements

The client can be hosted on Vercel and the Express service on Render or another HTTPS host, but this is not a complete media deployment by itself. LiveKit is a separate SFU and needs a host that supports its signaling WebSocket plus the documented UDP/TCP media ports. Point backend `LIVEKIT_URL` at the public `wss://` LiveKit endpoint; keep `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` server-side; set `CLIENT_URL` to the exact frontend origin; and set frontend `VITE_SERVER_URL` to the HTTPS backend URL. Configure TLS, firewall/media ports and TURN on the SFU host as required by target networks. Ordinary static or serverless frontend hosting cannot run the SFU.

The current room map is process-local and therefore requires one backend instance. Horizontal scaling needs shared room state, distributed rate limiting and coordinated LiveKit room lifecycle. This repository does not include hosting credentials or a public SFU endpoint, so a public deployment URL cannot be claimed from local code changes alone.

## TURN and troubleshooting

LiveKit owns ICE negotiation and forwarding. Local Docker uses loopback development networking; it does not prove connectivity across the public internet. For restrictive NATs, deploy LiveKit with its supported TURN/TLS configuration or a separately managed coturn service, a public DNS name, trusted certificate and appropriately firewalled relay ports. TURN infrastructure and media traffic may cost money; no hosted or paid service is configured here.

- Server unavailable: check health, exact origin, correct port, WSS upgrade (101) and cold starts. If behind a shared proxy check rate limits.
- Invalid/full: check for typos or stale tabs; create a fresh invite after expiry or server restart.
- No devices: grant site and OS permissions, close competing apps and toggle again. Labels may appear only after permission. Check output volume and browser autoplay permissions.
- Stuck connecting: inspect chrome://webrtc-internals and LiveKit server logs. Verify the public LiveKit URL, certificates, clock sync and firewall/UDP ports. Use lower quality on slow links.
- Sharing: use a desktop browser with screen capture permission. Available surfaces depend on browser and OS. Stop from browser UI or the controls. Sharing replaces outgoing video, not microphone; camera can remain active for restoration.

## Verification checklist

Run `npm test` in server and `npm run build` in client. These are software checks, not evidence of real browser media. Manual acceptance still needs multiple browsers/devices and an accessible SFU:

- [ ] Create distinct rooms, copy code and link, reload a direct invite, try malformed, expired and full codes. Verify the eleventh participant is rejected and empty-room cleanup.
- [ ] Join with 2, 3, 5 and 10 browsers/devices. Confirm audio/video subscriptions and actual browser `getStats()` packet/frame counters; check cellular and restricted-network relay cases separately.
- [ ] Deny camera and mic separately; retry, switch devices, mute, disable video, check remote avatar, lower quality and confirm hardware indicators turn off on leave.
- [ ] Share tab, window and display; cancel picker, stop both ways, verify camera restoration. Test fullscreen, participants, timer, theme, keyboard navigation and portrait/landscape layouts.
- [ ] Send chat with Enter, verify timestamps, unread count and scrolling. Try whitespace, long text and literal HTML. Check isolation from a different room.
- [ ] Disconnect one browser, reconnect, interrupt both networks briefly, verify media resumes or errors are shown. Leave all, test stale link and expiry. Verify nonmembers cannot publish, subscribe or chat.

