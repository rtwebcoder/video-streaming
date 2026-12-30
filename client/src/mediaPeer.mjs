// Reserve audio and video even when devices start off. Existing members offer.
export class MediaPeer {
  constructor({ config, getTracks, send, onStream, onState, onError,
    PeerConnection = RTCPeerConnection, Stream = MediaStream }) {
    this.pc = new PeerConnection(config);
    this.remote = new Stream();
    this.local = new Stream();
    this.getTracks = getTracks;
    this.send = send;
    this.pendingIce = [];
    this.queue = Promise.resolve();
    this.slots = {};
    this.closed = false;
    this.initiator = false;
    this.restarts = 0;
    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate && !this.closed) {
        Promise.resolve(send('ice-candidate', candidate.toJSON())).catch(onError);
      }
    };
    this.pc.ontrack = ({ track }) => {
      // Transceivers can deliver streamless tracks.
      this.remote.getTracks().filter(t => t.kind === track.kind && t.id !== track.id)
        .forEach(t => this.remote.removeTrack(t));
      this.remote.addTrack(track);
      const publish = () => {
        if (!this.closed) onStream(new Stream(this.remote.getTracks()));
      };
      track.onunmute = publish;
      track.onended = () => { this.remote.removeTrack(track); publish(); };
      publish();
    };
    this.pc.onconnectionstatechange = () => {
      if (this.closed) return;
      onState(this.pc.connectionState);
      if (this.pc.connectionState === 'failed' && this.restarts++ < 2) {
        this.restart().catch(onError);
      }
    };
  }

  run(task) {
    const next = this.queue.then(() => !this.closed && task());
    this.queue = next.catch(() => {});
    return next;
  }

  async syncTracks() {
    const tracks = this.getTracks();
    for (const [kind, track] of Object.entries({
      audio: tracks.audio || null,
      video: tracks.screen || tracks.video || null,
    })) {
      const sender = this.slots[kind]?.sender;
      if (sender && sender.track !== track) await sender.replaceTrack(track);
    }
  }

  updateTracks() { return this.run(() => this.syncTracks()); }

  start() {
    return this.run(async () => {
      if (this.initiator) return;
      this.initiator = true;
      for (const kind of ['audio', 'video']) {
        this.slots[kind] = this.pc.addTransceiver(kind, {
          direction: 'sendrecv', streams: [this.local],
        });
      }
      await this.syncTracks();
      await this.pc.setLocalDescription(await this.pc.createOffer());
      if (!this.closed) await this.send('offer', this.pc.localDescription);
    });
  }

  signal(type, value) {
    return this.run(async () => {
      if (type === 'ice-candidate') {
        if (this.pc.remoteDescription) await this.pc.addIceCandidate(value);
        else this.pendingIce.push(value);
        return;
      }
      if (type === 'restart') {
        if (this.initiator) await this.offerRestart();
        return;
      }
      await this.pc.setRemoteDescription(value);
      if (type === 'offer') {
        // Reuse offered slots; extra transceivers here would remain unnegotiated.
        for (const transceiver of this.pc.getTransceivers()) {
          const kind = transceiver.receiver.track.kind;
          this.slots[kind] = transceiver;
          transceiver.direction = 'sendrecv';
          transceiver.sender.setStreams?.(this.local);
        }
        await this.syncTracks();
        await this.pc.setLocalDescription(await this.pc.createAnswer());
        if (!this.closed) await this.send('answer', this.pc.localDescription);
      }
      for (const candidate of this.pendingIce.splice(0)) {
        await this.pc.addIceCandidate(candidate);
      }
    });
  }

  async offerRestart() {
    if (this.pc.signalingState !== 'stable') return;
    await this.pc.setLocalDescription(await this.pc.createOffer({ iceRestart: true }));
    if (!this.closed) await this.send('offer', this.pc.localDescription);
  }

  restart() {
    return this.run(() => this.initiator
      ? this.offerRestart() : this.send('restart', {}));
  }

  close() {
    this.closed = true;
    this.pendingIce = [];
    this.pc.ontrack = this.pc.onicecandidate = this.pc.onconnectionstatechange = null;
    this.remote.getTracks().forEach(track => {
      track.onunmute = track.onended = null;
    });
    this.pc.close();
  }
}
