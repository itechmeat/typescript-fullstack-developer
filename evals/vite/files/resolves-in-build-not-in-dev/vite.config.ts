import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig(({ command }) => ({
  plugins: [react()],
  resolve: {
    alias:
      command === "build" ? { "@": fileURLToPath(new URL("./src", import.meta.url)) } : undefined,
  },
}));
