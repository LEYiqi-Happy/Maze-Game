# 迷宫棋网页版

这是 [迷宫棋](../README.md) 的电脑浏览器同屏版：保留原有 6×6 棋盘、20 堵墙、两阶段交接和闯迷宫的规则，把 Tkinter 界面替换成网页界面。两位玩家仍然共用同一台电脑，通过交接屏幕隐藏各自的迷宫。

## 当前功能

- 阶段一：两位玩家依次布置迷宫（起点、终点、20 堵墙、连通性校验）。
- 交接遮屏：玩家 1 完成布置后先隐藏棋盘，确认交接后再让玩家 2 布置。
- 阶段二：双方各自闯对方的迷宫；撞墙才显示那堵墙并换手，走通可以继续，撞边界不换手，先到终点者获胜。
- 操作：`WASD`、方向键，或点击棋子上下左右相邻的格子。
- 视觉：保留原版深绿色主题和配色。

这一版只做同屏，不含异地联机、账号、手机专门布局。

## 本地运行

需要 Node.js（本项目在 Node.js 24 下开发和验证）。

```bash
cd web
npm install
npm run dev
```

然后打开终端提示的本地地址（默认 `http://localhost:5173/`）。

其他命令：

```bash
npm test        # 规则单元测试
npm run build   # 类型检查并构建静态文件到 dist/
npm run preview # 预览构建产物
```

## 代码结构

- `src/rules.ts`：从 `maze_rules.py` 迁移的规则层（Maze、Game、墙、校验、移动结果），不依赖 DOM。
- `src/rules.test.ts`：规则层单元测试（Vitest）。
- `src/board.ts`：Canvas 绘制、棋盘坐标换算、鼠标/指针交互。
- `src/main.ts`：页面流程和界面状态（布置、交接、对弈、键盘操作）。
- `src/style.css`：界面样式。
- `public/favicon.svg`：网站图标。

## 部署

推送到 `main` 分支后，`.github/workflows/deploy-web.yml` 会自动：

1. 在 `web/` 中安装依赖、跑测试并构建；
2. 将 `web/dist` 上传并部署到 GitHub Pages。

首次部署时如果 GitHub Pages 还没开启，需要到仓库的 **Settings → Pages → Build and deployment** 把 **Source** 设为 **GitHub Actions**，然后重新运行该工作流。

默认地址：<https://leyiqi-happy.github.io/Maze-Game/>

站点使用相对资源路径，也可以部署到其他静态托管服务或任意子路径下。
