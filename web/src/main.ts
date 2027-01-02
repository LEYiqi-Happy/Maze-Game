import "./style.css";
import {
  BoardRenderer,
  GOAL_COLOR,
  PIECE_COLOR,
  START_COLOR,
  VISITED_COLOR,
  WALL_COLOR,
  type EditMode,
} from "./board";
import { directionFromEvent, eventKeyId } from "./input";
import { OnlineApp } from "./online/onlineApp";
import {
  DIRECTIONS,
  Game,
  Maze,
  WALL_LIMIT,
  type Cell,
  type Direction,
  type MoveResult,
} from "./rules";

const EDIT_TOOLS: ReadonlyArray<{ mode: EditMode; label: string }> = [
  { mode: "wall", label: "画墙" },
  { mode: "start", label: "起点" },
  { mode: "goal", label: "终点" },
];

const EDIT_HINTS: Record<EditMode, string> = {
  wall: "点格子之间的边线来添加墙。再点一次可拆除。",
  start: "点一个格子，把它设为起点。",
  goal: "点一个格子，把它设为终点。",
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function button(
  className: string,
  text: string,
  onClick: () => void,
): HTMLButtonElement {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

type AppMode = "local" | "online";

class MazeChessApp {
  private readonly stageLabel: HTMLElement;
  private readonly body: HTMLElement;
  private readonly restartButton: HTMLButtonElement;
  private readonly modeButton: HTMLButtonElement;
  private readonly onlineEnabled: boolean;
  private mode: AppMode = "local";
  private online: OnlineApp | null = null;

  private mazes: [Maze, Maze] = [new Maze(), new Maze()];
  private game: Game | null = null;
  private setupPlayer = 0;
  private editMode: EditMode = "wall";
  private readonly pressedKeys = new Set<string>();

  private editorBoard: BoardRenderer | null = null;
  private editorErrorEl: HTMLElement | null = null;
  private editorHintEl: HTMLElement | null = null;
  private wallCountEl: HTMLElement | null = null;
  private endpointStatusEl: HTMLElement | null = null;
  private editButtons = new Map<EditMode, HTMLButtonElement>();

  private playBoards: BoardRenderer[] = [];
  private playCards: HTMLElement[] = [];
  private playBadges: HTMLElement[] = [];
  private playStatusEl: HTMLElement | null = null;

  constructor() {
    const stageLabel = document.getElementById("stage-label");
    const body = document.getElementById("body");
    const restartButton = document.getElementById("restart-button");
    const modeButton = document.getElementById("mode-button");
    if (
      stageLabel === null
      || body === null
      || !(restartButton instanceof HTMLButtonElement)
      || !(modeButton instanceof HTMLButtonElement)
    ) {
      throw new Error("页面缺少必要的容器。");
    }
    this.stageLabel = stageLabel;
    this.body = body;
    this.restartButton = restartButton;
    this.modeButton = modeButton;
    this.onlineEnabled = import.meta.env.VITE_ONLINE_ENABLED !== "false";
    this.modeButton.hidden = !this.onlineEnabled;

    this.restartButton.addEventListener("click", () => this.restart());
    this.modeButton.addEventListener("click", () => this.toggleMode());
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", () => this.pressedKeys.clear());

    const roomId = new URLSearchParams(window.location.search).get("room");
    if (this.onlineEnabled && roomId !== null && roomId.trim() !== "") {
      this.enterOnline(roomId.trim().toUpperCase());
    } else {
      this.enterLocal();
    }
  }

  private updateHeader(): void {
    this.modeButton.hidden = !this.onlineEnabled;
    this.modeButton.textContent =
      this.mode === "online" ? "退出联机" : "联机对战";
    this.restartButton.hidden = this.mode === "online";
  }

  private enterLocal(): void {
    this.online?.destroy();
    this.online = null;
    this.mode = "local";
    this.updateHeader();
    this.newGame();
  }

  private enterOnline(initialRoomId?: string): void {
    this.online?.destroy();
    this.clearStage();
    this.mode = "online";
    this.game = null;
    this.pressedKeys.clear();
    this.updateHeader();
    this.online = new OnlineApp({
      body: this.body,
      setStage: (text) => {
        this.stageLabel.textContent = text;
      },
      initialRoomId: initialRoomId ?? null,
    });
  }

  private toggleMode(): void {
    if (!this.onlineEnabled) {
      return;
    }
    if (this.mode === "local") {
      this.enterOnline();
      return;
    }
    if (
      this.online?.hasRoom()
      && !window.confirm("离开房间吗？离开后房间会关闭。")
    ) {
      return;
    }
    this.online?.leave();
    this.enterLocal();
  }

  private newGame(): void {
    this.mazes = [new Maze(), new Maze()];
    this.game = null;
    this.pressedKeys.clear();
    this.restartButton.textContent = "重新开始";
    this.showSetup(0);
  }

  private restart(): void {
    if (this.game !== null && this.game.winner !== null) {
      this.newGame();
      return;
    }
    if (window.confirm("确定要清空两张迷宫，重新布置吗？")) {
      this.newGame();
    }
  }

  private clearStage(): void {
    this.body.replaceChildren();
    this.editorBoard = null;
    this.editorErrorEl = null;
    this.editorHintEl = null;
    this.wallCountEl = null;
    this.endpointStatusEl = null;
    this.editButtons = new Map();
    this.playBoards = [];
    this.playCards = [];
    this.playBadges = [];
    this.playStatusEl = null;
  }

  private showSetup(player: number): void {
    this.setupPlayer = player;
    this.editMode = "wall";
    this.stageLabel.textContent = "阶段一 · 布置迷宫";
    this.clearStage();

    const layout = element("div", "setup-layout");
    const boardCard = element("section", "card board-card");
    const boardTitle = element("h2", "card-title", `玩家 ${player + 1} 的迷宫`);
    const canvas = element("canvas", "board-canvas");
    canvas.setAttribute("aria-label", `玩家 ${player + 1} 的迷宫棋盘`);
    boardCard.append(boardTitle, canvas);

    const controls = element("section", "card controls-card");
    const controlsTitle = element("h2", "card-title", "布置工具");
    const privacyHint = element(
      "p",
      "subtitle",
      "布置期间请让另一位玩家回避。",
    );
    const toolbar = element("div", "toolbar");
    this.editButtons = new Map();
    for (const tool of EDIT_TOOLS) {
      const toolButton = button(
        "btn tool-button",
        tool.label,
        () => this.setEditMode(tool.mode),
      );
      toolButton.setAttribute("aria-pressed", "false");
      this.editButtons.set(tool.mode, toolButton);
      toolbar.append(toolButton);
    }

    const hint = element("p", "hint");
    this.editorHintEl = hint;
    const divider = element("div", "divider");
    const wallCount = element("p", "wall-count");
    this.wallCountEl = wallCount;
    const endpointStatus = element("p", "endpoint-status");
    this.endpointStatusEl = endpointStatus;
    const note = element(
      "p",
      "note",
      "放满墙后，起点和终点之间要留有通路。",
    );
    const error = element("p", "error");
    error.setAttribute("role", "alert");
    this.editorErrorEl = error;
    const finishButton = button(
      "btn btn-primary finish-button",
      "完成布置",
      () => this.finishSetup(),
    );

    controls.append(
      controlsTitle,
      privacyHint,
      toolbar,
      hint,
      divider,
      wallCount,
      endpointStatus,
      note,
      error,
      finishButton,
    );
    layout.append(boardCard, controls);
    this.body.append(layout);

    this.editorBoard = new BoardRenderer(canvas, {
      onCell: (cell) => this.editCell(cell),
      onWall: (a, b) => this.editWall(a, b),
    });
    this.setEditMode("wall");
    this.refreshEditor();
  }

  private setEditMode(mode: EditMode): void {
    this.editMode = mode;
    this.editorBoard?.setEditMode(mode);
    if (this.editorHintEl !== null) {
      this.editorHintEl.textContent = EDIT_HINTS[mode];
    }
    if (this.editorErrorEl !== null) {
      this.editorErrorEl.textContent = "";
    }
    for (const [name, toolButton] of this.editButtons) {
      toolButton.setAttribute("aria-pressed", String(name === mode));
    }
  }

  private refreshEditor(): void {
    const maze = this.mazes[this.setupPlayer];
    this.editorBoard?.draw({
      start: maze.start,
      goal: maze.goal,
      walls: [...maze.walls.values()],
      setup: true,
    });
    if (this.wallCountEl !== null) {
      this.wallCountEl.textContent = `墙数  ${maze.wallCount} / ${WALL_LIMIT}`;
    }
    if (this.endpointStatusEl !== null) {
      const startStatus = maze.start === null ? "待设" : "已设";
      const goalStatus = maze.goal === null ? "待设" : "已设";
      this.endpointStatusEl.textContent =
        `起点 ${startStatus}   ·   终点 ${goalStatus}`;
    }
  }

  private editCell(cell: Cell): void {
    if (this.editMode === "wall") {
      return;
    }
    const maze = this.mazes[this.setupPlayer];
    this.applyEdit(() => {
      if (this.editMode === "start") {
        maze.setStart(cell);
      } else {
        maze.setGoal(cell);
      }
    });
  }

  private editWall(a: Cell, b: Cell): void {
    if (this.editMode !== "wall") {
      return;
    }
    const maze = this.mazes[this.setupPlayer];
    this.applyEdit(() => maze.toggleWall(a, b));
  }

  private applyEdit(action: () => void): void {
    try {
      action();
    } catch (error) {
      if (this.editorErrorEl !== null) {
        this.editorErrorEl.textContent =
          error instanceof Error ? error.message : String(error);
      }
      return;
    }
    if (this.editorErrorEl !== null) {
      this.editorErrorEl.textContent = "";
    }
    this.refreshEditor();
  }

  private finishSetup(): void {
    try {
      this.mazes[this.setupPlayer].validate();
    } catch (error) {
      if (this.editorErrorEl !== null) {
        this.editorErrorEl.textContent =
          error instanceof Error ? error.message : String(error);
      }
      return;
    }
    if (this.setupPlayer === 0) {
      this.showHandoff();
    } else {
      this.showMatch();
    }
  }

  private showHandoff(): void {
    this.stageLabel.textContent = "阶段一 · 交接棋盘";
    this.clearStage();

    const card = element("section", "card handoff-card");
    const title = element("h2", "handoff-title", "轮到玩家 2 布置");
    const subtitle = element("p", "subtitle", "请把电脑交给玩家 2。");
    const startButton = button(
      "btn btn-primary",
      "玩家 2 开始布置",
      () => this.showSetup(1),
    );
    card.append(title, subtitle, startButton);
    this.body.append(card);
  }

  private showMatch(): void {
    this.stageLabel.textContent = "阶段二 · 闯对方的迷宫";
    this.clearStage();
    this.pressedKeys.clear();
    this.game = new Game([this.mazes[0], this.mazes[1]]);

    const boards = element("div", "match-layout");
    for (let player = 0; player < 2; player += 1) {
      const card = element("section", "card play-card");
      const header = element("div", "play-header");
      const title = element("h2", "play-title", `玩家 ${player + 1}`);
      const badge = element("span", "play-badge");
      header.append(title, badge);

      const subtitle = element(
        "p",
        "play-subtitle",
        `正在走玩家 ${2 - player} 的迷宫`,
      );
      const canvas = element("canvas", "board-canvas");
      canvas.setAttribute(
        "aria-label",
        `玩家 ${player + 1} 闯关棋盘，正在走玩家 ${2 - player} 的迷宫`,
      );
      card.append(header, subtitle, canvas);
      boards.append(card);
      this.playCards.push(card);
      this.playBadges.push(badge);
      this.playBoards.push(
        new BoardRenderer(canvas, {
          onCell: (cell) => this.clickMove(player, cell),
        }),
      );
    }
    this.body.append(boards);

    const footer = element("section", "card play-footer");
    const status = element("p", "play-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    this.playStatusEl = status;

    const details = element("div", "play-details");
    const hint = element("span", "play-hint", "方向键、WASD，或点击相邻格子");
    const legend = element("div", "legend");
    const legendItems: ReadonlyArray<[string, string]> = [
      [START_COLOR, "起点"],
      [GOAL_COLOR, "终点"],
      [WALL_COLOR, "已撞到的墙"],
      [PIECE_COLOR, "棋子"],
      [VISITED_COLOR, "走过的格子"],
    ];
    for (const [color, label] of legendItems) {
      const item = element("span", "legend-item");
      const swatch = element("span", "legend-swatch");
      swatch.style.backgroundColor = color;
      swatch.setAttribute("aria-hidden", "true");
      item.append(swatch, document.createTextNode(label));
      legend.append(item);
    }
    details.append(hint, legend);
    footer.append(status, details);
    this.body.append(footer);

    this.refreshMatch("玩家 1 先走。撞墙会换手，走通可以继续。");
  }

  private refreshMatch(message?: string): void {
    const game = this.game;
    if (game === null) {
      return;
    }
    for (let player = 0; player < 2; player += 1) {
      const active = game.winner === null && game.activePlayer === player;
      const won = game.winner === player;
      this.playCards[player]?.classList.toggle("is-active", active || won);
      const badge = this.playBadges[player];
      if (badge !== undefined) {
        badge.textContent = won
          ? "获胜"
          : active
            ? "行动中"
            : game.winner === null
              ? "等待"
              : "已结束";
        badge.classList.toggle("is-accent", active || won);
      }
      const target = game.target(player);
      const revealed = game.revealedWalls[player] ?? new Set<string>();
      this.playBoards[player]?.draw({
        start: target.start,
        goal: target.goal,
        walls: [...target.walls]
          .filter(([key]) => revealed.has(key))
          .map(([, wall]) => wall),
        setup: false,
        visitedCells: game.visitedCells[player],
        position: game.positions[player],
        active,
      });
    }
    if (message !== undefined && this.playStatusEl !== null) {
      this.playStatusEl.textContent = message;
    }
    if (game.winner !== null) {
      this.restartButton.textContent = "再玩一局";
    }
  }

  private setPlayStatus(message: string): void {
    if (this.playStatusEl !== null) {
      this.playStatusEl.textContent = message;
    }
  }

  private clickMove(player: number, cell: Cell): void {
    const game = this.game;
    if (game === null || game.winner !== null) {
      return;
    }
    if (player !== game.activePlayer) {
      this.setPlayStatus(
        `现在轮到玩家 ${game.activePlayer + 1}，请操作对应的棋盘。`,
      );
      return;
    }
    const [row, col] = game.positions[player] as Cell;
    const step: [number, number] = [cell[0] - row, cell[1] - col];
    if (step[0] === 0 && step[1] === 0) {
      return;
    }
    for (const direction of Object.keys(DIRECTIONS) as Direction[]) {
      const offset = DIRECTIONS[direction];
      if (step[0] === offset[0] && step[1] === offset[1]) {
        this.move(direction);
        return;
      }
    }
    this.setPlayStatus("每次只能走到棋子上下左右相邻的格子。");
  }

  private move(direction: Direction): void {
    const game = this.game;
    if (game === null || game.winner !== null) {
      return;
    }
    const player = game.activePlayer + 1;
    const result: MoveResult = game.move(direction);
    if (result === "boundary") {
      this.setPlayStatus(`已到棋盘边界，仍由玩家 ${player} 行动。`);
      return;
    }
    let message: string;
    if (result === "wall") {
      message = `玩家 ${player} 撞墙，轮到玩家 ${game.activePlayer + 1}。`;
    } else if (result === "won") {
      message = `玩家 ${player} 到达终点，赢得本局！`;
    } else {
      message = `玩家 ${player} 可以继续走。`;
    }
    this.refreshMatch(message);
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (this.mode !== "local") {
      return;
    }
    const game = this.game;
    if (game === null || game.winner !== null) {
      return;
    }
    const direction = directionFromEvent(event);
    if (direction === null) {
      return;
    }
    event.preventDefault();
    // 长按产生的重复按键不能在撞墙换手后替下一位玩家移动。
    const keyId = eventKeyId(event);
    if (this.pressedKeys.has(keyId)) {
      return;
    }
    this.pressedKeys.add(keyId);
    this.move(direction);
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    if (this.mode !== "local") {
      return;
    }
    this.pressedKeys.delete(eventKeyId(event));
  };
}

new MazeChessApp();
