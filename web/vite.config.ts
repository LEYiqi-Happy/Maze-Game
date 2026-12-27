import { defineConfig } from "vite";

export default defineConfig({
  // 使用相对路径，既能本地打开，也能部署在 GitHub Pages 的 /Maze-Game/ 子路径下。
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
