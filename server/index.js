require("dotenv").config({ quiet: true });
const express = require("express");
const { Server } = require("socket.io");
const crypto = require("node:crypto");
const http = require("node:http");
const { AccessToken, RoomConfiguration, RoomServiceClient } = require("livekit-server-sdk");

function createServer(
  expiry = 60000 * (Number(process.env.ROOM_EXPIRY_MINUTES) || 30),
) {
  const MAX_MEMBERS = 10;
  const LIVEKIT_URL = process.env.LIVEKIT_URL || "ws://localhost:7880";
  const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY;
  const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET;
  const serviceUrl = LIVEKIT_URL.replace(/^wss:/, "https:").replace(/^ws:/, "http:");
  const livekitService = LIVEKIT_API_KEY && LIVEKIT_API_SECRET
    ? new RoomServiceClient(serviceUrl, LIVEKIT_API_KEY, LIVEKIT_API_SECRET)
    : null;
  const app = express();
  const origin = process.env.CLIENT_URL || "http://localhost:5173";
  app.use(require("helmet")(), require("cors")({ origin }));
  app.get("/health", (_, res) =>
    res.json({
      ok: true,
      mediaConfigured: Boolean(LIVEKIT_API_KEY && LIVEKIT_API_SECRET),
    }),
  );
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin },
    allowRequest: (req, cb) => cb(null, req.headers.origin === origin),
    maxHttpBufferSize: 65536,
  });
  const rooms = new Map(),
    limits = new Map();
  function sweep() {
    const now = Date.now();
    for (const [code, r] of rooms)
      if (!r.members.size && r.until <= now) rooms.delete(code);
    for (const [ip, l] of limits) if (l.until <= now) limits.delete(ip);
  }
  const timer = setInterval(sweep, 5000).unref();
  server.on("close", () => clearInterval(timer));
  io.on("connection", (s) => {
    const ip =
      (process.env.TRUST_PROXY === "true" &&
        s.handshake.headers["x-forwarded-for"]?.split(",").at(-1).trim()) ||
      s.handshake.address;
    let room,
      me,
      count = 0,
      reset = 0;
    const others = () =>
      room ? [...room.members.values()].filter((m) => m.id !== s.id) : [];
    function leave(immediate) {
      if (!room) return;
      room.members.delete(s.id);
      if (room.hostId === s.id)
        room.hostId = room.members.keys().next().value || null;
      for (const peer of room.members.values())
        io.to(peer.id).emit("user-disconnected", me.id);
      if (!room.members.size) {
        if (immediate) rooms.delete(room.code);
        else room.until = Date.now() + 30000;
      }
      me = room = null;
    }
    function handle(event, fn, publicEvent = false) {
      s.on(event, async (data, ack) => {
        const reply = typeof ack === "function" ? ack : () => {};
        try {
          const now = Date.now();
          if (now >= reset) {
            reset = now + 10000;
            count = 0;
          }
          if (++count > 250) throw new Error("Too many requests. Wait a moment.");
          if (publicEvent) {
            let l = limits.get(ip);
            if (!l || l.until <= now) {
              l = { until: now + 60000, n: 0 };
              limits.set(ip, l);
            }
            if (++l.n > 40) throw new Error("Too many attempts. Try again in a minute.");
          } else if (!room?.members.has(s.id)) {
            throw new Error("Join a room first.");
          }
          const fail = (error, type = "connection-error") => {
            s.emit(type, error);
            reply({ error });
          };
          const result = await fn(data, fail);
          if (result) reply(result);
        } catch (error) {
          const message = error?.message || "Request failed.";
          s.emit("connection-error", message);
          reply({ error: message });
        }
      });
    }
    handle(
      "create-room",
      (_, fail) => {
        if (room || rooms.size >= 10000)
          return fail("Cannot create a room right now.");
        let code;
        do {
          code = Array.from(
            { length: 8 },
            () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[crypto.randomInt(32)],
          ).join("");
        } while (rooms.has(code));
        rooms.set(code, {
          code,
          until: Date.now() + expiry,
          members: new Map(),
          hostId: s.id,
          locked: false,
        });
        s.emit("room-created", { code });
        return { code };
      },
      true,
    );
    for (const event of ["check-room", "join-room"])
      handle(
        event,
        async (d, fail) => {
          if (typeof d?.code !== "string" || !/^[A-Z0-9]{8}$/.test(d.code))
            return fail("Invalid room code.");
          const r = rooms.get(d.code);
          if (!r || (!r.members.size && r.until <= Date.now()))
            return fail("Room not found or expired.", "room-not-found");
          if (r.members.size >= MAX_MEMBERS && !r.members.has(s.id))
            return fail("Room is full.", "room-full");
          if (r.locked && !r.members.has(s.id))
            return fail("This meeting is locked.", "room-locked");
          if (event === "check-room") return { ok: true };
          if (
            room ||
            typeof d.name !== "string" ||
            !d.name.trim() ||
            d.name.length > 40
          )
            return fail("Already joined or invalid name.");
          if (r.members.size === 0 && !io.sockets.sockets.has(r.hostId))
            r.hostId = s.id;
          room = r;
          me = {
            id: s.id,
            name: d.name.trim(),
            mic: d.mic === true,
            camera: d.camera === true,
          };
          room.members.set(s.id, me);
          const peers = others();
          for (const peer of peers) io.to(peer.id).emit("user-joined", me);
          let token;
          if (LIVEKIT_API_KEY && LIVEKIT_API_SECRET) {
            const accessToken = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
              identity: s.id,
              name: me.name,
              ttl: "1h",
            });
            accessToken.addGrant({ roomJoin: true, room: r.code, canPublish: true, canSubscribe: true, canPublishData: true });
            accessToken.roomConfig = new RoomConfiguration({ name: r.code, maxParticipants: MAX_MEMBERS, emptyTimeout: 60 });
            token = await accessToken.toJwt();
          }
          const result = { peers, token, livekitUrl: LIVEKIT_URL, isHost: r.hostId === s.id, locked: r.locked };
          s.emit("room-joined", result);
          return result;
        },
        true,
      );
    handle("set-room-lock", (locked, fail) => {
      if (room.hostId !== s.id) return fail("Only the host can lock or unlock this meeting.");
      if (typeof locked !== "boolean") return fail("Invalid room lock state.");
      room.locked = locked;
      for (const member of room.members.values())
        io.to(member.id).emit("room-lock-updated", locked);
      return { ok: true, locked };
    });
    handle("remove-participant", async (identity, fail) => {
      if (room.hostId !== s.id) return fail("Only the host can remove participants.");
      if (typeof identity !== "string" || identity === s.id || !room.members.has(identity))
        return fail("Participant is unavailable.");
      if (!livekitService) return fail("The meeting media service is not configured.");
      try {
        await livekitService.removeParticipant(room.code, identity);
      } catch (error) {
        return fail(`Could not remove participant from the media server: ${error.message}`);
      }
      io.to(identity).emit("removed-from-room");
      return { ok: true };
    });
    for (const event of ["offer", "answer", "ice-candidate", "restart"])
      handle(event, (d, fail) => {
        const peer = room?.members.get(d?.to);
        if (!peer || peer.id === s.id) return fail("Recipient unavailable.");
        const v = d.value;
        if (
          event === "ice-candidate"
            ? typeof v?.candidate !== "string"
            : event !== "restart" &&
              (v?.type !== event || typeof v.sdp !== "string")
        )
          return fail("Invalid signal.");
        io.to(peer.id).emit(event, { from: s.id, value: v });
        return { ok: true };
      });
    for (const key of ["mic", "camera"])
      handle("toggle-" + key, (v, fail) => {
        if (typeof v !== "boolean") return fail("Invalid media state.");
        me[key] = v;
        for (const peer of others())
          io.to(peer.id).emit("toggle-" + key, { id: s.id, value: v });
        return { ok: true };
      });
    handle("send-message", (body, fail) => {
      if (typeof body !== "string" || !body.trim() || body.length > 1000)
        return fail("Message must contain 1–1000 characters.");
      for (const id of room.members.keys())
        io.to(id).emit("receive-message", {
          name: me.name,
          body: body.trim(),
          time: Date.now(),
          id: s.id,
        });
      return { ok: true };
    });
    handle("leave-room", () => {
      leave(true);
      return { ok: true };
    });
    s.on("disconnect", () => leave(false));
  });
  return { app, io, server, rooms, sweep };
}
if (require.main === module)
  createServer().server.listen(process.env.PORT || 5000);
module.exports = createServer;
