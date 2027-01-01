import { useEffect, useState } from "react";

export default function MicLevel({ track }) {
  const [reading, setReading] = useState({ level: 0, clipping: false, available: true });
  useEffect(() => {
    setReading({ level: 0, clipping: false, available: true });
    if (!track) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) {
      setReading({ level: 0, clipping: false, available: false });
      return;
    }
    let context, source, timer, alive = true;
    try {
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      source = context.createMediaStreamSource(new MediaStream([track]));
      // Analysis only: never connect the local mic to speakers or alter the outgoing track.
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      let loudUntil = 0;
      context.resume().catch(() => {
        if (alive) setReading({ level: 0, clipping: false, available: false });
      });
      timer = setInterval(() => {
        if (context.state !== "running") return;
        analyser.getFloatTimeDomainData(samples);
        let sum = 0, peak = 0;
        for (const sample of samples) {
          sum += sample * sample;
          peak = Math.max(peak, Math.abs(sample));
        }
        if (peak >= 0.98) loudUntil = Date.now() + 1500;
        const rms = Math.sqrt(sum / samples.length);
        const level = Math.max(0, Math.min(100, (20 * Math.log10(Math.max(rms, 0.001)) + 60) / 60 * 100));
        setReading({ level, clipping: Date.now() < loudUntil, available: true });
      }, 150);
    } catch {
      setReading({ level: 0, clipping: false, available: false });
    }
    return () => {
      alive = false;
      clearInterval(timer);
      source?.disconnect();
      if (context) context.close().catch(() => {});
    };
  }, [track]);
  return <div className="mic-level">
    <label>Microphone level<meter aria-label="Microphone input level" min="0" max="100" value={reading.level} /></label>
    <p role="status">{!track ? "Turn on your microphone to check its level." : !reading.available ? "Level meter unavailable in this browser." : reading.clipping ? "Input is too loud. Lower your device’s microphone input level or move farther away." : "Speak to check your level. Use headphones to prevent speaker feedback."}</p>
  </div>;
}
