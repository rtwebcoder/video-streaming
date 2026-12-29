import { useEffect, useRef, useState } from "react";
import { socket as s, request } from "../socket";

const rtcConfig = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

function peerView(peer) {
  return { id: peer.id, name: peer.name, mic: peer.mic, camera: peer.camera, stream: peer.stream, connectionState: peer.connectionState };
}

// Browser-to-browser WebRTC media. Socket.IO carries membership and SDP/ICE.
export default function useWebRTC(code, name, tracks, notify) {
  const [peers, setPeers] = useState([]);
  const [status, setStatus] = useState("Waiting to join");
  const [isHost, setIsHost] = useState(false);
  const [locked, setLocked] = useState(false);
  const [removed, setRemoved] = useState(false);
  const peersRef = useRef(new Map());
  const tracksRef = useRef(tracks);
  const joinedRef = useRef(false);
  const aliveRef = useRef(true);
  tracksRef.current = tracks;

  function refresh() { if (aliveRef.current) setPeers([...peersRef.current.values()].map(peerView)); }
  function getPeer(info) {
    let peer = peersRef.current.get(info.id);
    if (peer) Object.assign(peer, info);
    else {
      peer = { ...info, stream: new MediaStream(), connectionState: "connecting" };
      peersRef.current.set(info.id, peer);
    }
    if (peer.pc) return peer;
    const pc = new RTCPeerConnection(rtcConfig);
    peer.pc = pc;
    for (const track of [tracksRef.current.audio, tracksRef.current.video, tracksRef.current.screen].filter(Boolean)) pc.addTrack(track, new MediaStream([track]));
    pc.onicecandidate = (e) => e.candidate && s.emit("ice-candidate", { to: info.id, value: e.candidate });
    pc.ontrack = (e) => { e.streams[0]?.getTracks().forEach((track) => peer.stream.addTrack(track)); refresh(); };
    pc.onconnectionstatechange = () => { peer.connectionState = pc.connectionState; refresh(); };
    return peer;
  }
  async function makeOffer(info) {
    const peer = getPeer(info);
    await peer.pc.setLocalDescription(await peer.pc.createOffer());
    await request("offer", { to: info.id, value: peer.pc.localDescription });
  }

  useEffect(() => {
    if (!name) return undefined;
    aliveRef.current = true;
    joinedRef.current = false;
    setStatus("Joining meeting…");
    async function join() {
      const result = await request("join-room", { code, name, mic: Boolean(tracksRef.current.audio), camera: Boolean(tracksRef.current.video) });
      if (!aliveRef.current) return;
      if (result.error) { setStatus(result.error); notify(result.error); return; }
      joinedRef.current = true;
      setIsHost(Boolean(result.isHost)); setLocked(Boolean(result.locked)); setStatus("Connected");
      result.peers?.forEach((info) => peersRef.current.set(info.id, { ...info, stream: new MediaStream(), connectionState: "connecting" }));
      refresh();
    }
    const onJoined = async (info) => { if (joinedRef.current && info.id !== s.id) await makeOffer(info).catch((e) => notify(`Could not connect media: ${e.message}`)); };
    const onOffer = async ({ from, value }) => { const peer = getPeer({ id: from, name: from, mic: true, camera: true }); await peer.pc.setRemoteDescription(value); await peer.pc.setLocalDescription(await peer.pc.createAnswer()); await request("answer", { to: from, value: peer.pc.localDescription }); };
    const onAnswer = async ({ from, value }) => { const peer = peersRef.current.get(from); if (peer) await peer.pc.setRemoteDescription(value); };
    const onIce = async ({ from, value }) => { const peer = peersRef.current.get(from); if (peer) await peer.pc.addIceCandidate(value).catch(() => {}); };
    const onDisconnected = (id) => { const peer = peersRef.current.get(id); peer?.pc.close(); peersRef.current.delete(id); refresh(); };
    const onToggle = (key) => ({ id, value }) => { const peer = peersRef.current.get(id); if (peer) { peer[key] = value; refresh(); } };
    const onSocketConnect = () => { if (!joinedRef.current) join(); };
    const onSocketDisconnect = () => aliveRef.current && setStatus("Signaling reconnecting…");
    const onRemoved = () => { peersRef.current.forEach((p) => p.pc.close()); peersRef.current.clear(); s.emit("leave-room", {}); setStatus("You were removed from this meeting"); setRemoved(true); };
    s.on("connect", onSocketConnect); s.on("disconnect", onSocketDisconnect); s.on("user-joined", onJoined); s.on("offer", onOffer); s.on("answer", onAnswer); s.on("ice-candidate", onIce); s.on("user-disconnected", onDisconnected); s.on("toggle-mic", onToggle("mic")); s.on("toggle-camera", onToggle("camera")); s.on("room-lock-updated", setLocked); s.on("removed-from-room", onRemoved);
    if (s.connected) join();
    return () => { aliveRef.current = false; joinedRef.current = false; s.off("connect", onSocketConnect); s.off("disconnect", onSocketDisconnect); s.off("user-joined", onJoined); s.off("offer", onOffer); s.off("answer", onAnswer); s.off("ice-candidate", onIce); s.off("user-disconnected", onDisconnected); s.off("toggle-mic"); s.off("toggle-camera"); s.off("room-lock-updated", setLocked); s.off("removed-from-room", onRemoved); peersRef.current.forEach((p) => p.pc.close()); peersRef.current.clear(); if (s.connected) s.emit("leave-room", {}); };
  }, [code, name, notify]);

  useEffect(() => {
    if (!joinedRef.current) return;
    peersRef.current.forEach((peer) => {
      const senders = peer.pc.getSenders();
      const desired = [tracks.audio, tracks.video, tracks.screen].filter(Boolean);
      senders.forEach((sender) => { if (!desired.includes(sender.track)) sender.replaceTrack(null).catch(() => {}); });
      desired.forEach((track) => { const sender = senders.find((item) => item.track?.kind === track.kind); if (sender) sender.replaceTrack(track).catch(() => {}); else peer.pc.addTrack(track, new MediaStream([track])); });
    });
    s.emit("toggle-mic", Boolean(tracks.audio)); s.emit("toggle-camera", Boolean(tracks.video || tracks.screen));
  }, [tracks.audio, tracks.video, tracks.screen]);

  return { peers, status, room: null, audioBlocked: false, enableAudio: () => {}, isHost, locked, removed };
}
