const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { io } = require("socket.io-client");
process.env.LIVEKIT_API_KEY ||= "testkey";
process.env.LIVEKIT_API_SECRET ||= "testsecret";
const { TokenVerifier } = require("livekit-server-sdk");
const create = require("../index");
async function setup(t) {
  const app = create();
  app.server.listen(0, "127.0.0.1");
  await once(app.server, "listening");
  const clients = [];
  t.after(() => {
    clients.forEach((c) => c.disconnect());
    app.io.close();
  });
  for (let i = 0; i < 11; i++) {
    const c = io("http://127.0.0.1:" + app.server.address().port, {
      transports: ["websocket"],
      extraHeaders: {
        Origin: process.env.CLIENT_URL || "http://localhost:5173",
      },
      reconnection: false,
    });
    clients.push(c);
    await once(c, "connect");
  }
  const [a, b, c] = clients;
  const { code } = await a.emitWithAck("create-room", {});
  return { a, b, c, clients, code, ...app };
}
test(
  "room capacity, signaling authorization, chat and cleanup",
  { timeout: 10000 },
  async (t) => {
    const { a, b, c, clients, code, rooms } = await setup(t);
    assert.match(code, /^[A-Z0-9]{8}$/);
    const d = { code, name: "Guest" };
    assert.ok((await c.emitWithAck("join-room", { ...d, code: "!" })).error);
    const host = await a.emitWithAck("join-room", d);
    assert.equal(typeof host.token, "string");
    assert.equal(host.livekitUrl, process.env.LIVEKIT_URL || "ws://localhost:7880");
    const claims = await new TokenVerifier(
      process.env.LIVEKIT_API_KEY,
      process.env.LIVEKIT_API_SECRET,
    ).verify(host.token);
    assert.equal(claims.video.room, code);
    assert.equal(claims.roomConfig.maxParticipants, 10);
    assert.equal((await b.emitWithAck("join-room", d)).peers[0].id, a.id);
    await c.emitWithAck("join-room", d);
    for (const client of clients.slice(3, 10)) await client.emitWithAck("join-room", d);
    assert.match((await clients[10].emitWithAck("join-room", d)).error, /full/);
    const signal = { to: b.id, value: { type: "offer", sdp: "test" } };
    for (const event of [
      "offer",
      "answer",
      "ice-candidate",
      "send-message",
      "toggle-camera",
    ])
      assert.ok((await clients[10].emitWithAck(event, signal)).error);
    assert.equal((await a.emitWithAck("offer", { ...signal, to: c.id })).ok, true);
    const received = once(b, "offer");
    await a.emitWithAck("offer", signal);
    assert.equal((await received)[0].from, a.id);
    assert.ok((await a.emitWithAck("send-message", "  ")).error);
    const message = once(b, "receive-message");
    await a.emitWithAck("send-message", "hello");
    assert.equal((await message)[0].body, "hello");
    const gone = once(a, "user-disconnected");
    b.disconnect();
    await gone;
    for (const client of clients.slice(0, 10))
      if (client.connected) await client.emitWithAck("leave-room", {});
    assert.equal(rooms.size, 0);
  },
);
test(
  "concurrent joins cannot exceed ten members",
  { timeout: 10000 },
  async (t) => {
    const { clients, code } = await setup(t);
    const results = await Promise.all(
      clients.map((client, i) =>
        client.emitWithAck("join-room", { code, name: `Guest ${i}` }),
      ),
    );
    assert.equal(results.filter((result) => !result.error).length, 10);
    assert.equal(results.filter((result) => /full/.test(result.error || "")).length, 1);
  },
);
test(
  "only the host can lock a meeting and locked rooms reject new members",
  { timeout: 10000 },
  async (t) => {
    const { a, b, c, code } = await setup(t);
    await a.emitWithAck("join-room", { code, name: "Host" });
    await b.emitWithAck("join-room", { code, name: "Guest" });
    assert.equal((await a.emitWithAck("set-room-lock", true)).locked, true);
    assert.match((await b.emitWithAck("set-room-lock", false)).error, /Only the host/);
    assert.match((await b.emitWithAck("remove-participant", a.id)).error, /Only the host/);
    assert.match((await c.emitWithAck("join-room", { code, name: "Late guest" })).error, /locked/);
    assert.equal((await a.emitWithAck("set-room-lock", false)).locked, false);
  },
);
test(
  "expired codes rejected before sweep and removed afterward",
  { timeout: 10000 },
  async (t) => {
    const { a, rooms, code, sweep } = await setup(t);
    rooms.get(code).until = Date.now() - 1;
    assert.match(
      (await a.emitWithAck("join-room", { code, name: "A" })).error,
      /expired/,
    );
    sweep();
    assert.equal(rooms.size, 0);
  },
);
test(
  "creation and lookup share an IP rate limit",
  { timeout: 10000 },
  async (t) => {
    const { a, code } = await setup(t);
    for (let i = 0; i < 39; i++) await a.emitWithAck("check-room", { code });
    assert.match((await a.emitWithAck("create-room", {})).error, /Too many/);
  },
);
