import test from 'node:test';
import assert from 'node:assert/strict';
import { MediaPeer } from '../src/mediaPeer.mjs';

class Stream {
  constructor(tracks = []) { this.tracks = [...tracks]; }
  getTracks() { return [...this.tracks]; }
  addTrack(track) { if (!this.tracks.includes(track)) this.tracks.push(track); }
  removeTrack(track) { this.tracks = this.tracks.filter(t => t !== track); }
}
class PC {
  constructor() { this.transceivers = []; this.ice = []; this.signalingState = 'stable'; }
  addTransceiver(kind) {
    const transceiver = { receiver: { track: { kind } }, direction: 'sendrecv',
      sender: { track: null, async replaceTrack(track) { this.track = track; }, setStreams() {} } };
    this.transceivers.push(transceiver);
    return transceiver;
  }
  getTransceivers() { return this.transceivers; }
  async createOffer() { return { type: 'offer', sdp: 'audio,video' }; }
  async createAnswer() { return { type: 'answer', sdp: 'audio,video' }; }
  async setLocalDescription(value) { this.localDescription = value; }
  async setRemoteDescription(value) {
    this.remoteDescription = value;
    if (!this.transceivers.length) ['audio', 'video'].forEach(kind => this.addTransceiver(kind));
  }
  async addIceCandidate(candidate) {
    assert.ok(this.remoteDescription, 'ICE must wait for SDP');
    this.ice.push(candidate);
  }
  close() { this.closed = true; }
}
function fixture() {
  const state = { tracks: {}, sent: [], streams: [] };
  state.peer = new MediaPeer({ PeerConnection: PC, Stream,
    getTracks: () => state.tracks,
    send: async (type, value) => state.sent.push({type, value}),
    onStream: stream => state.streams.push(stream), onState() {}, onError(error) { throw error; },
  });
  return state;
}
test('devices enabled after joining use negotiated slots through repeated mute/unmute', async () => {
  const f = fixture();
  await f.peer.start();
  const slots = [...f.peer.pc.getTransceivers()];
  assert.equal(slots.length, 2);
  const audio = { kind: 'audio', id: 'mic' }, video = { kind: 'video', id: 'camera' };
  f.tracks = { audio, video };
  await f.peer.updateTracks();
  assert.equal(slots[0].sender.track, audio);
  assert.equal(slots[1].sender.track, video);
  f.tracks = {};
  await f.peer.updateTracks();
  assert.equal(slots[0].sender.track, null);
  f.tracks = { audio, video };
  await f.peer.updateTracks();
  assert.equal(slots[0].sender.track, audio);
  assert.deepEqual(f.peer.pc.getTransceivers(), slots);
  assert.equal(f.sent.filter(s => s.type === 'offer').length, 1);
});
test('answerer sends audio and video through offered slots, with early ICE preserved', async () => {
  const f = fixture();
  f.tracks = { audio: {kind: 'audio'}, video: {kind: 'video'} };
  const candidate = { candidate: 'early-candidate' };
  await f.peer.signal('ice-candidate', candidate);
  assert.equal(f.peer.pc.ice.length, 0);
  await f.peer.signal('offer', {type: 'offer', sdp: 'audio,video'});
  assert.equal(f.peer.pc.getTransceivers().length, 2);
  assert.equal(f.peer.slots.audio.sender.track, f.tracks.audio);
  assert.equal(f.peer.slots.video.sender.track, f.tracks.video);
  assert.deepEqual(f.peer.pc.ice, [candidate]);
  assert.equal(f.sent.at(-1).type, 'answer');
});
test('screen replaces camera without a second video sender and restores camera', async () => {
  const f = fixture();
  const camera = {kind: 'video', id: 'camera'}, screen = {kind: 'video', id: 'screen'};
  f.tracks = {video: camera};
  await f.peer.start();
  f.tracks = {video: camera, screen};
  await f.peer.updateTracks();
  assert.equal(f.peer.slots.video.sender.track, screen);
  f.tracks = {video: camera};
  await f.peer.updateTracks();
  assert.equal(f.peer.slots.video.sender.track, camera);
  assert.equal(f.peer.pc.getTransceivers().length, 2);
});
test('streamless audio/video tracks reach playback and refresh when unmuted', () => {
  const f = fixture();
  const video = {kind: 'video', id: 'v'}, audio = {kind: 'audio', id: 'a'};
  f.peer.pc.ontrack({track: video, streams: []});
  f.peer.pc.ontrack({track: audio, streams: []});
  assert.deepEqual(f.streams.at(-1).getTracks(), [video, audio]);
  const before = f.streams.at(-1);
  video.onunmute();
  assert.notEqual(f.streams.at(-1), before);
});
test('closed peers do not send queued signaling or attach further tracks', async () => {
  const f = fixture();
  const starting = f.peer.start();
  f.peer.close();
  await starting;
  assert.equal(f.sent.length, 0);
  assert.equal(f.peer.pc.getTransceivers().length, 0);
});
