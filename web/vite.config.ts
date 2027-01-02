import { defineConfig } from "vite";

export default defineConfig({
  // 使用相对路径，既能本地打开，也能部署在 GitHub Pages 的 /Maze-Game/ 子路径下。
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      // 开发时由 Vite 把 WebSocket 请求转发给本地房间服务器。
      "/ws": {
        target: "ws://127.0.0.1:3000",
        ws: true,
      },
    },
  },
});
