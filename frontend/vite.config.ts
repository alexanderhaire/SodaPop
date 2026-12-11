import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the web app runs on its own port and forwards API calls to
// the server, so the browser only ever talks to one origin.
const apiOrigin = process.env.API_ORIGIN ?? "http://localhost:4000";

// The object form matters: Vite's string shorthand rewrites the Host header to
// the API's own, and the server would then refuse every POST as cross-site
// (it compares Origin with Host). Keeping the browser's Host makes them match.
const toApi = { target: apiOrigin, changeOrigin: false };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": toApi,
      "/uploads": toApi,
      // For programs: the market data API and the trading API. The web app's own /trade page stays with the web app.
      "/data": toApi,
      "^/trade/v1(/|$)": toApi,
      // For AI assistants: the MCP servers and OAuth. The approval page, /oauth/consent, stays with the web app.
      "/mcp": toApi,
      "/.well-known": toApi,
      "^/oauth/(authorize|token|register|revoke)": toApi,
    },
  },
  build: {
    outDir: "dist",
    target: "es2022",
    rolldownOptions: {
      output: {
        // Libraries change far less often than the app. In a file of their own
        // they stay cached in visitors' browsers from one release to the next.
        codeSplitting: { groups: [{ name: "vendor", test: /node_modules/ }] },
      },
    },
  },
});
