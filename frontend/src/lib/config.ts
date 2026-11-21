// Falls back to the local backend default so `npm run dev` works out of the
// box without a .env file; override via VITE_API_URL for any other target
// (e.g. the droplet) — see .env.example.
export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4000";
