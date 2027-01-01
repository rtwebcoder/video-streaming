import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Routes,
  Route,
  Link,
  useNavigate,
} from "react-router-dom";
import {
  Video,
  Sun,
  Moon,
  Plus,
  Keyboard,
  ShieldCheck,
  Zap,
  MonitorSmartphone,
  ArrowRight,
  LockKeyhole,
} from "lucide-react";
import { request } from "./socket";
import Globe from "./components/Globe";
import Meeting from "./Meeting";
import "@fontsource-variable/manrope";
import "./index.css";
class AppErrorBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error) {
    console.error("ConnectLive could not display the page:", error);
  }
  render() {
    if (this.state.failed) return (
      <main className="startup-screen" role="alert">
        <h1>Could not open the meeting</h1>
        <p>Reload this page to try again. If you opened the invite inside a messaging app, try opening the same link in Chrome or Safari.</p>
        <a href={window.location.href}>Reload page</a>
      </main>
    );
    return this.props.children;
  }
}
function Header({ home }) {
  const [light, set] = useState(() => {
    try { return localStorage.theme === "light"; }
    catch { return false; }
  });
  useEffect(() => {
    document.documentElement.classList.toggle("light", light);
    try { localStorage.theme = light ? "light" : "dark"; }
    catch { /* The theme still works when browser storage is unavailable. */ }
  }, [light]);
  return (
    <header>
      <Link className="logo" to="/">
        <span>
          <Video fill="white" />
        </span>
        ConnectLive
      </Link>
      {home && (
        <nav>
          <a href="#features">Features</a>
          <a href="#how">How it works</a>
          <a href="#privacy">Privacy</a>
        </nav>
      )}
      <button aria-label="Toggle theme" onClick={() => set(!light)}>
        {light ? <Moon /> : <Sun />}
      </button>
    </header>
  );
}
function Home() {
  const [code, set] = useState(""),
    [error, warn] = useState(""),
    [busy, wait] = useState(false),
    go = useNavigate();
  async function open(create) {
    wait(true);
    warn("");
    const result = await request(create ? "create-room" : "check-room", {
      code,
    });
    wait(false);
    if (result.error) return warn(result.error);
    go("/room/" + (result.code || code));
  }
  return (
    <>
      <Header home />
      <main>
        <section className="hero">
          <div>
            <small>
              <em /> Free group video meetings · up to 10 people
            </small>
            <h1>
              Connect with
              <br />
              Anyone, <strong>Anywhere.</strong>
            </h1>
            <p>
              Private group video meetings right in your browser. Share a room
              code and start talking. No downloads or sign-ups.
            </p>
            <button
              className="primary"
              disabled={busy}
              onClick={() => open(true)}
            >
              <Plus />
              Create Meeting
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                open(false);
              }}
            >
              <Keyboard />
              <input
                required
                aria-label="Room code"
                placeholder="Enter room code"
                maxLength={8}
                value={code}
                onChange={(e) => set(e.target.value.trim().toUpperCase())}
              />
              <button disabled={busy}>
                Join Meeting <ArrowRight />
              </button>
            </form>
            <div role="alert">{busy ? "Connecting…" : error}</div>
          </div>
          <Globe />
        </section>
        <section id="features" className="grid md:grid-cols-3 gap-5">
          {[
            [Zap, "Instant access", "One link, up to ten people. No account needed."],
            [
              ShieldCheck,
              "Private by design",
              "WebRTC audio and video forwarded by a self-hostable SFU.",
            ],
            [
              MonitorSmartphone,
              "Across devices",
              "Meet on your phone, tablet or computer.",
            ],
          ].map(([Icon, title, desc]) => (
            <article key={title}>
              <Icon />
              <h3>{title}</h3>
              <p>{desc}</p>
            </article>
          ))}
        </section>
        <section id="how">
          <h2>How it works</h2>
          <p>
            01　Create a meeting and copy your invite.
            <br />
            02　Share it privately and check your camera and microphone.
            <br />
            03　Enter your name and join the call.
          </p>
        </section>
        <article id="privacy">
          <LockKeyhole />
          <h2>Your conversation stays yours.</h2>
          <p>
            Anyone with the code can enter one of ten available seats. Keep it private.
            Calls aren’t recorded. Chat passes through our server without being
            saved. Media uses an SFU, so participants connect to the media server
            rather than uploading a separate copy to every person.
          </p>
        </article>
        <footer>© ConnectLive　·　Private video meetings</footer>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")).render(
  <AppErrorBoundary>
  <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route
          path="/room/:code"
          element={
            <>
              <Header />
              <Meeting />
            </>
          }
        />
        <Route
          path="*"
          element={
            <main>
              Page not found. <Link to="/">Return home</Link>
            </main>
          }
        />
      </Routes>
  </BrowserRouter>
  </AppErrorBoundary>,
);
