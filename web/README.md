# 迷宫棋网页版

这是 [迷宫棋](../README.md) 的网页版：保留原有 6×6 棋盘、20 堵墙、两阶段交接和闯迷宫的规则，把 Tkinter 界面换成了浏览器界面。

## 功能

- **同屏双人**：两位玩家共用一台电脑，通过交接遮屏隐藏迷宫。
- **联机对战**：两台设备各开一个房间，输入房间号或打开邀请链接加入。
  - 房间由服务器保管，双方互相看不到对方的完整迷宫。
  - 撞墙才公开那堵墙并换手；走通可以继续；撞边界不换手；先到终点者获胜。
  - 支持断线重连、刷新后回到原座位、双方同意再来一局。
- **手机可用**：房间、布置、对弈都适配手机浏览器；手机端提供棋盘标签切换和虚拟方向键。
- 操作：`WASD`、方向键、点击相邻格子，手机上还可用方向按钮。
- 视觉：保留原版深绿色主题和配色。

## 本地运行

需要 Node.js 24 或更高版本（房间服务器直接运行 TypeScript 文件，依赖 Node 的类型擦除能力）。

同屏模式只需要前端：

```bash
cd web
npm install
npm run dev
```

联机模式还需要启动房间服务器，请开两个终端：

```bash
# 终端 1：房间服务器（默认 127.0.0.1:3000）
cd web
npm run server:dev
```

```bash
# 终端 2：前端开发服务器（默认 127.0.0.1:5173）
cd web
npm run dev
```

Vite 会把 `/ws` 代理到本地 3000 端口的房间服务器。

其他命令：

```bash
npm test        # 规则 + 房间服务器单元测试
npm run build   # 类型检查并构建前端到 dist/
npm start       # 用构建后的 dist 启动完整网站（127.0.0.1:3000）
npm run preview # 只预览前端构建产物，不含房间服务器
```

## 代码结构

- `src/rules.ts`：规则层（Maze、Game、墙、校验、移动结果），不依赖 DOM。
- `src/rules.test.ts`：规则层单元测试（Vitest）。
- `src/board.ts`：Canvas 绘制、棋盘坐标换算、鼠标/触摸交互。
- `src/main.ts`：同屏模式、页面入口和模式切换。
- `src/online/onlineApp.ts`：联机大厅、布置、对弈、手机布局、断线重连。
- `src/online/protocol.ts`：客户端和服务端共用的消息类型。
- `src/ui.ts`、`src/input.ts`：界面工具和键盘方向映射。
- `server/index.ts`：HTTP 静态文件服务 + WebSocket 入口。
- `server/room.ts`：房间状态机、服务端权威裁决、隐藏迷宫数据。
- `server/room.test.ts`：房间规则单元测试。
- `src/style.css`：界面样式。
- `public/favicon.svg`：网站图标。

## 部署

### GitHub Pages（只有同屏模式）

推送到 `main` 分支后，`.github/workflows/deploy-web.yml` 会跑测试并构建，再发布到 GitHub Pages。因为 Pages 只有静态文件，没有 WebSocket 房间服务器，工作流会以 `VITE_ONLINE_ENABLED=false` 构建，页面只保留同屏入口。

默认地址：<https://leyiqi-happy.github.io/Maze-Game/>

### 自己的服务器（同时提供网站和联机房间）

联机模式需要一台能运行 Node.js 的服务器。以 Ubuntu 24.04 为例：

1. 安装 Node.js 24。
2. 把 `web/` 中的 `dist/`、`server/`、`src/rules.ts`、`src/online/protocol.ts`、`package.json`、`package-lock.json` 放到服务器的 `/opt/maze-game/web/`。
3. 在服务器上安装运行依赖（只需要 `ws`）：

   ```bash
   cd /opt/maze-game/web
   npm ci --omit=dev --ignore-scripts
   ```

4. 启动服务：

   ```bash
   HOST=127.0.0.1 PORT=3000 STATIC_DIR=/opt/maze-game/web/dist \
     node /opt/maze-game/web/server/index.ts
   ```

   建议用 systemd 常驻。服务只需要读取文件，工作目录为 `/opt/maze-game/web`。
5. 用 Caddy 或 Nginx 把域名反向代理到 `127.0.0.1:3000`，并配置 HTTPS。例如 Caddyfile：

   ```text
   game.example.com {
     reverse_proxy 127.0.0.1:3000
   }
   ```

6. 如果用中国大陆服务器，公网域名需要先完成 ICP 备案；线上联机版需要运行房间服务器，因此不能只放在 GitHub Pages。

服务器默认只监听 `127.0.0.1`，不会把 3000 端口直接暴露到公网。根路径 `/healthz` 可用于检查服务是否正常。
