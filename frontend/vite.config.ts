import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Discover Radix before Wails mounts React. A late Vite re-bundle can give
  // the renderer and the dialogs different React module URLs in one WebView.
  optimizeDeps: {
    include: ["@radix-ui/react-dialog", "@radix-ui/react-popover", "@radix-ui/react-context-menu"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
