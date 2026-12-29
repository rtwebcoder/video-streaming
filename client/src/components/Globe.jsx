import { Mic, Video, MessageCircleMore } from "lucide-react";
import { useEffect, useRef } from "react";
export default function Globe() {
  const ref = useRef();
  useEffect(() => {
    const ctx = ref.current.getContext("2d");
    for (let i = 0; i < 11000; i++) {
      const y = 1 - (2 * i) / 11000,
        r = Math.sqrt(1 - y * y),
        a = i * 2.39996,
        x = r * Math.cos(a),
        z = r * Math.sin(a);
      if (z < 0) continue;
      const wave =
        Math.sin(8 * x + 4 * y) +
        Math.cos(10 * y - 2 * z) +
        Math.sin(14 * z + 3 * x);
      ctx.fillStyle =
        wave > 0.1
          ? "rgba(175,166,255," + (0.4 + 0.55 * z) + ")"
          : "rgba(119,106,255,.32)";
      ctx.beginPath();
      ctx.arc(
        400 + 396 * x,
        400 + 396 * y,
        wave > 0.1 ? 3.5 : 2,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }, []);
  return (
    <div className="space" aria-hidden="true">
      <canvas width="800" height="800" ref={ref} />
      <i />
      <i />
      <b>
        <Mic />
      </b>
      <b>
        <Video />
      </b>
      <b>
        <MessageCircleMore />
      </b>
    </div>
  );
}
