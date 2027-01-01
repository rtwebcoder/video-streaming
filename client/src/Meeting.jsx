import { useEffect, useState, useRef, useMemo } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  MonitorOff,
  MessageSquare,
  Users,
  Settings,
  Maximize,
  PhoneOff,
  Copy,
  Link,
  Send,
  X,
  ZoomIn,
  ZoomOut,
  Focus,
  Grid2X2,
} from "lucide-react";
import { socket, request } from "./socket";
import useWebRTC from "./hooks/useWebRTC";
import MicLevel from "./components/MicLevel";

function Tile({ stream, local, camera, mic, name, connectionState, focused, hidden, onFocus }) {
  const ref = useRef();
  const audioRef = useRef();
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [zoom, setZoom] = useState(1);
  useEffect(() => { setZoom(1); }, [camera]);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const videoTracks = stream?.getVideoTracks() || [];
    video.srcObject = videoTracks.length ? new MediaStream(videoTracks) : null;
    // Video always plays muted; autoplay restrictions on sound must not hide it.
    video.muted = true;
    if (video.srcObject) video.play().catch(() => {});
    return () => { video.srcObject = null; };
  }, [stream]);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let alive = true;
    const audioTracks = stream?.getAudioTracks() || [];
    audio.srcObject = audioTracks.length ? new MediaStream(audioTracks) : null;
    audio.muted = false;
    setAudioBlocked(false);
    if (audio.srcObject) audio.play().catch(error => {
      if (alive && error.name === 'NotAllowedError') setAudioBlocked(true);
    });
    return () => { alive = false; audio.srcObject = null; };
  }, [stream]);
  return (
    <div className={`tile${local ? " tile-local" : " tile-remote"}${focused ? " focused" : ""}`} hidden={hidden}>
      <div className="tile-media">
      <video
        ref={ref}
        muted
        playsInline
        autoPlay
        style={{ opacity: camera ? 1 : 0, transform: `scale(${zoom})` }}
      />
      {!camera && <b>{name[0]?.toUpperCase()}</b>}
      </div>
      <div className="tile-footer">
        <div className="tile-name">
          {!mic && <MicOff />}
          <span>{name}
            {!local && connectionState && connectionState !== "connected" &&
              ` (${connectionState === "failed" ? "connection failed" : "connecting"})`}
          </span>
        </div>
      <div className="tile-tools" role="group" aria-label={`Video controls for ${name}`}>
        <button type="button" title="Zoom out" aria-label={`Zoom out ${name}`} disabled={!camera || zoom <= 1} onClick={() => setZoom(value => Math.max(1, value - 0.25))}><ZoomOut /></button>
        <button type="button" className="zoom-reset" title="Reset zoom" aria-label={`Reset zoom for ${name}`} disabled={!camera || zoom === 1} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
        <button type="button" title="Zoom in" aria-label={`Zoom in ${name}`} disabled={!camera || zoom >= 3} onClick={() => setZoom(value => Math.min(3, value + 0.25))}><ZoomIn /></button>
        {onFocus && <button type="button" title={focused ? "Show everyone" : "Focus on this person"} aria-label={focused ? "Show everyone" : `Focus on ${name}`} aria-pressed={focused} onClick={onFocus}>{focused ? <Grid2X2 /> : <Focus />}</button>}
      </div>
      </div>
      {!local && <audio ref={audioRef} autoPlay playsInline />}
      {!local && audioBlocked && (
        <button className="audio-unlock" onClick={() => {
          audioRef.current?.play().then(() => setAudioBlocked(false)).catch(() => setAudioBlocked(true));
        }}>Enable speaker audio</button>
      )}
    </div>
  );
}
function Timer() {
  const [t, set] = useState(0);
  useEffect(() => {
    const start = Date.now(),
      id = setInterval(
        () => set(Math.floor((Date.now() - start) / 1000)),
        1000,
      );
    return () => clearInterval(id);
  }, []);
  return (
    <span>
      {Math.floor(t / 60)}:{String(t % 60).padStart(2, "0")}
    </span>
  );
}
export default function Meeting() {
  const code = useParams().code.toUpperCase(),
    go = useNavigate();
  const [draft, type] = useState(""),
    [name, join] = useState(""),
    [notice, notify] = useState(""),
    [ready, allow] = useState(false);
  const [panel, show] = useState(""),
    [messages, update] = useState([]),
    [unread, count] = useState(0);
  const [devices, list] = useState([]),
    [ids, select] = useState({}),
    [media, set] = useState({}),
    [low, quality] = useState(false);
  const [focusedId, focus] = useState(null);
  const [autoGain, setAutoGain] = useState(false);
  const [audioUpdating, setAudioUpdating] = useState(false);
  const active = useRef({}),
    generation = useRef({}),
    bottom = useRef();
  const tracks = { audio: media.audio, video: media.video, screen: media.screen };
  const { peers, status, isHost, locked, removed } =
    useWebRTC(code, name, tracks, notify);
  useEffect(() => {
    if (focusedId && focusedId !== "local" && !peers.some(peer => peer.id === focusedId)) focus(null);
  }, [peers, focusedId]);
  const localStream = useMemo(() => {
    const track = media.screen || media.video;
    return track ? new MediaStream([track]) : null;
  }, [media.screen, media.video]);
  useEffect(() => {
    let live = true;
    async function check() {
      const result = await request("check-room", { code });
      if (live) {
        allow(!result.error);
        notify(result.error || "");
      }
    }
    check();
    socket.on("connect", check);
    navigator.mediaDevices
      ?.enumerateDevices()
      .then(list)
      .catch(() => {});
    return () => {
      live = false;
      socket.off("connect", check);
      for (const k of ["audio", "video", "screen"]) stop(k);
    };
  }, [code]);
  useEffect(() => {
    function message(m) {
      update((old) => [...old.slice(-199), m]);
      if (panel !== "Chat" && m.id !== socket.id) count((n) => n + 1);
    }
    socket.on("receive-message", message);
    if (panel === "Chat") count(0);
    return () => socket.off("receive-message", message);
  }, [panel]);
  useEffect(() => {
    bottom.current?.scrollIntoView();
  }, [messages, panel]);
  useEffect(() => {
    if (removed) go("/");
  }, [removed, go]);
  function stop(k) {
    generation.current[k] = Symbol();
    active.current[k]?.stop();
    delete active.current[k];
    set({ ...active.current });
  }
  async function enable(k, id = ids[k], small = low) {
    stop(k);
    notify("");
    const token = generation.current[k],
      screen = k === "screen";
    const constraints = {
      ...(id ? { deviceId: { exact: id } } : {}),
      ...(k === "video"
        ? {
            width: { ideal: small ? 480 : 1280 },
            height: { ideal: small ? 270 : 720 },
            frameRate: { ideal: small ? 15 : 24 },
          }
        : k === "audio"
          ? {
              echoCancellation: true,
              noiseSuppression: true,
              // Avoid automatically boosting room noise and already-hot microphones.
              autoGainControl: autoGain,
              channelCount: { ideal: 1 },
              sampleRate: { ideal: 48000 },
            }
        : {}),
    };
    try {
      const api = navigator.mediaDevices;
      if (!api || (screen && !api.getDisplayMedia))
        return notify(
          "Capture unsupported. Use HTTPS and a compatible browser.",
        );
      const stream = await (screen
        ? api.getDisplayMedia({ video: true, audio: false })
        : api.getUserMedia({ [k]: constraints }));
      const track = stream.getTracks()[0];
      if (token !== generation.current[k]) return track.stop();
      active.current[k] = track;
      track.onended = () => {
        if (active.current[k] === track) stop(k);
      };
      set({ ...active.current });
      api
        .enumerateDevices()
        .then(list)
        .catch(() => {});
    } catch (e) {
      notify(
        (screen ? "Screen sharing" : k === "audio" ? "Microphone" : "Camera") +
          (e.name === "NotAllowedError"
            ? " denied or cancelled. Check browser permissions."
            : " unavailable. Check device settings."),
      );
    }
  }
  function button(title, Icon, action, on = false) {
    return (
      <button
        title={title}
        aria-label={title}
        className={on ? "on" : ""}
        onClick={action}
      >
        <Icon />
        {title === "Chat" && unread > 0 ? unread : null}
      </button>
    );
  }
  const controls = (
    <>
      {button(
        media.audio ? "Mute" : "Enable microphone",
        media.audio ? Mic : MicOff,
        () => (media.audio ? stop("audio") : enable("audio")),
        !!media.audio,
      )}
      {button(
        media.video ? "Disable camera" : "Enable camera",
        media.video ? Video : VideoOff,
        () => (media.video ? stop("video") : enable("video")),
        !!media.video,
      )}
    </>
  );
  const settings = (
    <>
      {["video", "audio"].map((k) => (
        <label key={k}>
          {k === "video" ? "Camera" : "Microphone"}
          <select
            value={ids[k] || ""}
            onChange={(e) => {
              const id = e.target.value;
              select({ ...ids, [k]: id });
              if (media[k]) enable(k, id);
            }}
          >
            <option value="">System default</option>
            {devices
              .filter((d) => d.kind === k + "input" && d.deviceId)
              .map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || "Device " + (i + 1)}
                </option>
              ))}
          </select>
        </label>
      ))}
      <label>
        <input
          type="checkbox"
          checked={autoGain}
          disabled={audioUpdating}
          onChange={async (event) => {
            const enabled = event.target.checked;
            setAudioUpdating(true);
            try {
              const track = active.current.audio;
              if (track) await track.applyConstraints({ ...track.getConstraints(), autoGainControl: enabled });
              setAutoGain(enabled);
            } catch {
              notify("Could not change microphone gain. Try another microphone.");
            } finally {
              setAudioUpdating(false);
            }
          }}
        />{" "}
        Automatic microphone gain
      </label>
      <p className="audio-help">Echo cancellation and noise suppression are requested when supported by your browser. Leave automatic gain off if your mic sounds noisy or distorted; enable it if your voice is too quiet.</p>
      <MicLevel track={media.audio} />
      <label>
        <input
          type="checkbox"
          checked={low}
          onChange={() => {
            quality(!low);
            if (media.video) enable("video", ids.video, !low);
          }}
        />{" "}
        Lower video quality
      </label>
    </>
  );
  async function copy(v) {
    try {
      await navigator.clipboard.writeText(v);
      notify("Copied to clipboard");
    } catch {
      notify("Copy manually: " + v);
    }
  }
  const info = (
    <div className="row">
      <strong>{code}</strong>
      {button("Copy code", Copy, () => copy(code))}
      <button onClick={() => copy(location.origin + "/room/" + code)}>
        <Link />
        Copy invite
      </button>
    </div>
  );
  const local = (
    <Tile
      key="local"
      local
      stream={localStream}
      camera={tracks.screen || tracks.video}
      mic={media.audio}
      name={name ? name + " (you)" : draft || "You"}
      focused={focusedId === "local"}
      hidden={!!name && !!focusedId && focusedId !== "local"}
      onFocus={name ? () => focus(focusedId === "local" ? null : "local") : undefined}
    />
  );
  const alert = notice && (
    <div role="alert" onClick={() => notify("")}>
      {notice}
    </div>
  );
  if (!name)
    return (
      <main className="lobby">
        <div>
          {local}
          <div className="row justify-center">{controls}</div>
        </div>
        <article>
          <h2>Ready to join?</h2>
          {info}
          <p>Share the invite privately. Your devices start off. Use headphones to prevent loud feedback when nearby participants join.</p>
          {alert}
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.trim()) {
                notify("");
                join(draft.trim());
              }
            }}
          >
            <input
              required
              maxLength={40}
              placeholder="Display name"
              aria-label="Display name"
              value={draft}
              onChange={(e) => type(e.target.value)}
            />
            {settings}
            <button disabled={!ready || !draft.trim()} className="primary">
              Join Meeting
            </button>
          </form>
        </article>
      </main>
    );
  return (
    <main className="call">
      <div className="row justify-between call-info">
        {info}
        <Timer />
        <span className="participant-count">Participants: {peers.length + 1}/10</span>
        {isHost && (
          <button
            aria-label={locked ? "Unlock meeting" : "Lock meeting"}
            onClick={async () => {
              const result = await request("set-room-lock", !locked);
              if (result.error) notify(result.error);
            }}
          >
            {locked ? "Unlock meeting" : "Lock meeting"}
          </button>
        )}
        <span className="call-status">{status}</span>
      </div>
      {alert}
      {focusedId && <div className="focus-bar"><span>Focused view · only changes your screen</span><button type="button" onClick={() => focus(null)}><Grid2X2 />Show everyone</button></div>}
      <div className="stage">
        <div className={`tiles${focusedId ? " focus-view" : ""}`}>
          {local}
          {peers.length ? peers.map((peer) => (
            <Tile key={peer.id} {...peer} focused={focusedId === peer.id} hidden={!!focusedId && focusedId !== peer.id} onFocus={() => focus(focusedId === peer.id ? null : peer.id)} />
          )) : (
            <article className="grid place-items-center" hidden={!!focusedId}>
              Waiting for participants…
            </article>
          )}
        </div>
        {panel && (
          <article className="drawer">
            <div className="row justify-between">
              <h3>{panel}</h3>
              {button("Close", X, () => show(""))}
            </div>
            {panel === "Settings" ? (
              settings
            ) : panel === "Participants" ? (
              <p>
                {name} (you)
                <br />
                {peers.map((p) => (
                  <span key={p.id} className="participant-row">
                    <span>{p.name}{p.id === socket.id ? " (host)" : ""}</span>
                    <button type="button" aria-label={`Focus on ${p.name}`} onClick={() => { focus(p.id); show(""); }}><Focus /></button>
                    {isHost && p.id !== socket.id && (
                      <button
                        type="button"
                        onClick={async () => {
                          const result = await request("remove-participant", p.id);
                          if (result.error) notify(result.error);
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </span>
                ))}
              </p>
            ) : (
              <>
                <div className="messages">
                  {messages.map((m, i) => (
                    <p key={i}>
                      <b>{m.name}</b> {new Date(m.time).toLocaleTimeString()}
                      <br />
                      {m.body}
                    </p>
                  ))}
                  <div ref={bottom} />
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const input = e.target.elements.body;
                    if (!input.value.trim()) return;
                    const body = input.value;
                    input.value = "";
                    const r = await request("send-message", body);
                    if (r.error) notify(r.error);
                  }}
                >
                  <input
                    name="body"
                    maxLength={1000}
                    placeholder="Message"
                    aria-label="Message"
                  />
                  <button aria-label="Send">
                    <Send />
                  </button>
                </form>
              </>
            )}
          </article>
        )}
      </div>
      <div className="row justify-center call-controls">
        {controls}
        {button(
          media.screen ? "Stop sharing" : "Share screen",
          media.screen ? MonitorOff : MonitorUp,
          () => (media.screen ? stop("screen") : enable("screen")),
          !!media.screen,
        )}
        {Object.entries({
          Chat: MessageSquare,
          Participants: Users,
          Settings,
        }).map(([k, I]) => (
          <span key={k}>
            {button(k, I, () => show(panel === k ? "" : k), panel === k)}
          </span>
        ))}
        {button("Fullscreen", Maximize, async () => {
          try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else await document.documentElement.requestFullscreen();
          } catch {
            notify("Fullscreen unavailable.");
          }
        })}
        <button
          aria-label="Leave meeting"
          className="leave"
          onClick={() => {
            if (document.fullscreenElement) document.exitFullscreen();
            go("/");
          }}
        >
          <PhoneOff />
        </button>
      </div>
    </main>
  );
}
