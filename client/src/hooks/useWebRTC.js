import { useEffect, useRef, useState } from 'react';
import { socket as s, request } from '../socket';
import { MediaPeer } from '../mediaPeer.mjs';

const rtcConfig = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

export default function useWebRTC(code, name, tracks, notify) {
  const [peers, setPeers] = useState([]);
  const [status, setStatus] = useState('Waiting to join');
  const [isHost, setIsHost] = useState(false);
  const [locked, setLocked] = useState(false);
  const [removed, setRemoved] = useState(false);
  const tracksRef = useRef(tracks);
  const syncRef = useRef(() => {});
  tracksRef.current = tracks;

  useEffect(() => {
    if (!name) return;
    let alive = true, joined = false, joining = false, epoch = 0;
    let waiting = [];
    const members = new Map();
    const refresh = () => {
      if (alive) setPeers([...members.values()].map(({ media, ...view }) => view));
    };
    const report = error => alive && notify(`Media connection: ${error.message}`);
    function member(info) {
      let peer = members.get(info.id);
      if (!peer) {
        peer = { name: 'Participant', mic: false, camera: false,
          connectionState: 'connecting', ...info };
        members.set(info.id, peer);
      } else Object.assign(peer, info);
      return peer;
    }
    function connection(id) {
      const peer = member({ id });
      if (!peer.media) {
        peer.media = new MediaPeer({
          config: rtcConfig,
          getTracks: () => tracksRef.current,
          send: async (event, value) => {
            if (!alive || !joined || members.get(id) !== peer) return;
            const result = await request(event, { to: id, value });
            if (result.error) throw Error(result.error);
          },
          onStream: stream => { peer.stream = stream; refresh(); },
          onState: state => {
            peer.connectionState = state;
            refresh();
            if (state === 'failed') notify('A media connection failed. Try the same Wi-Fi; some networks need a TURN relay.');
          },
          onError: report,
        });
      }
      return peer.media;
    }
    function clearPeers() {
      members.forEach(peer => peer.media?.close());
      members.clear();
      refresh();
    }
    function sync() {
      if (!joined) return;
      members.forEach(peer => peer.media?.updateTracks().catch(report));
      s.emit('toggle-mic', Boolean(tracksRef.current.audio));
      s.emit('toggle-camera', Boolean(tracksRef.current.video || tracksRef.current.screen));
    }
    syncRef.current = sync;
    function dispatch(action) {
      if (!alive) return;
      if (!joined) { if (joining) waiting.push(action); return; }
      action();
    }
    async function join() {
      if (!alive || joined || joining) return;
      joining = true;
      const attempt = ++epoch;
      setStatus('Joining meeting…');
      const current = tracksRef.current;
      const result = await request('join-room', {
        code, name, mic: Boolean(current.audio), camera: Boolean(current.video || current.screen),
      });
      if (!alive || attempt !== epoch) return;
      joining = false;
      if (result.error) { waiting = []; setStatus(result.error); notify(result.error); return; }
      // Preserve metadata and live connections when signals beat the join ack.
      result.peers?.forEach(member);
      joined = true;
      setIsHost(Boolean(result.isHost));
      setLocked(Boolean(result.locked));
      setStatus('Connected');
      refresh();
      const pending = waiting;
      waiting = [];
      pending.forEach(action => action());
      sync();
    }
    const onJoined = info => dispatch(() => {
      if (info.id === s.id) return;
      member(info);
      connection(info.id).start().catch(report);
      refresh();
    });
    const signals = Object.fromEntries(['offer', 'answer', 'ice-candidate', 'restart']
      .map(type => [type, ({ from, value }) => dispatch(() => {
        connection(from).signal(type, value).catch(report);
      })]));
    const onDisconnected = id => dispatch(() => {
      members.get(id)?.media?.close();
      members.delete(id);
      refresh();
    });
    const toggle = key => ({ id, value }) => dispatch(() => {
      const peer = members.get(id);
      if (peer) { peer[key] = value; refresh(); }
    });
    const onMic = toggle('mic'), onCamera = toggle('camera');
    const onSocketDisconnect = () => {
      ++epoch;
      joined = joining = false;
      waiting = [];
      clearPeers();
      if (alive) setStatus('Signaling reconnecting…');
    };
    const onRemoved = () => {
      joined = joining = false;
      ++epoch;
      waiting = [];
      clearPeers();
      setRemoved(true);
    };
    const handlers = {
      connect: join, disconnect: onSocketDisconnect, 'user-joined': onJoined,
      ...signals, 'user-disconnected': onDisconnected, 'toggle-mic': onMic,
      'toggle-camera': onCamera, 'room-lock-updated': setLocked,
      'removed-from-room': onRemoved,
    };
    Object.entries(handlers).forEach(([event, fn]) => s.on(event, fn));
    if (s.connected) join();
    return () => {
      alive = false;
      ++epoch;
      syncRef.current = () => {};
      Object.entries(handlers).forEach(([event, fn]) => s.off(event, fn));
      clearPeers();
      if (s.connected) s.emit('leave-room', {});
    };
  }, [code, name, notify]);

  useEffect(() => { syncRef.current(); }, [tracks.audio, tracks.video, tracks.screen]);
  return { peers, status, isHost, locked, removed };
}
