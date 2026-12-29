import { io } from "socket.io-client";
export const socket = io(
  import.meta.env.VITE_SERVER_URL || "http://localhost:5000",
  { transports: ["websocket"] },
);
export async function request(event, data) {
  try {
    return await socket.timeout(8000).emitWithAck(event, data);
  } catch {
    return { error: "Server unavailable. Check your connection and retry." };
  }
}
