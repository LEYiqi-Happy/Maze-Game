import {
  BoardRenderer,
  GOAL_COLOR,
  PIECE_COLOR,
  START_COLOR,
  VISITED_COLOR,
  WALL_COLOR,
  type EditMode,
} from "../board";
import { directionFromEvent, eventKeyId } from "../input";
import {
  DIRECTIONS,
  Maze,
  WALL_LIMIT,
  type Cell,
  type Direction,
  type Wall,
} from "../rules";
import { button, copyText, element } from "../ui";
import type {
  ClientMessage,
  PlayerIndex,
  PublicRoomState,
  ServerMessage,
} from "./protocol";

type Screen =
  | "lobby"
  | "connecting"
  | "waiting"
  | "setupEditor"
  | "setupWaiting"
  | "game";

type BoardSlot = "self" | "opponent";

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

const ROOM_ID_PATTERN = /^[A-Z2-9]{5}$/;

function isCellLike(value: unknown): value is Cell {
  return (
    Array.isArray(value)
    && value.length === 2
    && Number.isInteger(value[0])
    && Number.isInteger(value[1])
  );
}

function isWallLike(value: unknown): value is Wall {
  return (
    Array.isArray(value)
    && value.length === 2
    && isCellLike(value[0])
    && isCellLike(value[1])
  );
}

export interface OnlineAppOptions {
  body: HTMLElement;
  setStage: (text: string) => void;
  initialRoomId?: string | null;
}

export class OnlineApp {
  private readonly body: HTMLElement;
  private readonly setStage: (text: string) => void;

  private socket: WebSocket | null = null;
  private joined = false;
  private inRoom = false;
  private leaving = false;
  private roomId: string | null = null;
  private player: PlayerIndex | null = null;
  private token: string | null = null;
  private state: PublicRoomState | null = null;

  private screen: Screen = "lobby";
  private connectingMessage = "正在连接房间服务器…";
  private lobbyBusy = false;
  private lobbyError: string | null = null;
  private joinPrefill = "";
  private lobbyCreateButton: HTMLButtonElement | null = null;
  private lobbyJoinButton: HTMLButtonElement | null = null;
  private lobbyJoinInput: HTMLInputElement | null = null;
  private lobbyStatusEl: HTMLElement | null = null;
  private lobbyErrorEl: HTMLElement | null = null;

  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private connectionBannerEl: HTMLElement | null = null;
  private toastEl: HTMLElement | null = null;
  private toastTimer: number | null = null;

  private editorMaze: Maze | null = null;
  private editorBoard: BoardRenderer | null = null;
  private editorMode: EditMode = "wall";
  private readonly editorToolButtons = new Map<EditMode, HTMLButtonElement>();
  private editorHintEl: HTMLElement | null = null;
  private editorErrorEl: HTMLElement | null = null;
  private wallCountEl: HTMLElement | null = null;
  private endpointStatusEl: HTMLElement | null = null;
  private opponentStatusEl: HTMLElement | null = null;
  private finishButton: HTMLButtonElement | null = null;
  private submitting = false;

  private waitingOpponentEl: HTMLElement | null = null;

  private playSlots: Array<{
    walker: PlayerIndex;
    slot: BoardSlot;
    card: HTMLElement;
    badge: HTMLElement;
    board: BoardRenderer;
  }> = [];
  private gameRootEl: HTMLElement | null = null;
  private tabs: HTMLButtonElement[] = [];
  private focus: BoardSlot = "self";
  private playStatusEl: HTMLElement | null = null;
  private rematchButton: HTMLButtonElement | null = null;
  private rematchNoteEl: HTMLElement | null = null;
  private dpadButtons: HTMLButtonElement[] = [];
  private lastActivePlayer: PlayerIndex | null = null;
  private pendingMove = false;
  private readonly pressedKeys = new Set<string>();

  constructor(options: OnlineAppOptions) {
    this.body = options.body;
    this.setStage = options.setStage;
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", this.handleWindowBlur);

    const initial = options.initialRoomId?.trim().toUpperCase() ?? "";
    if (initial !== "") {
      if (!ROOM_ID_PATTERN.test(initial)) {
        this.showLobby("房间号格式不正确。");
        return;
      }
      this.roomId = initial;
      this.joinPrefill = initial;
      this.token = this.loadToken(initial);
      this.showConnecting(`正在加入房间 ${initial}…`);
      this.startSocket(() => ({
        type: "join",
        roomId: initial,
        token: this.token ?? undefined,
      }));
    } else {
      this.showLobby();
    }
  }

  hasRoom(): boolean {
    return (
      this.roomId !== null
      && this.player !== null
      && this.token !== null
      && this.inRoom
    );
  }

  leave(): void {
    const hadRoom = this.inRoom;
    if (hadRoom) {
      this.send({ type: "leave" });
    }
    this.leaving = true;
    this.clearRoomData();
    this.closeSocket();
  }

  destroy(): void {
    this.leaving = true;
    this.clearRoomData();
    this.clearReconnectTimer();
    this.hideConnectionBanner();
    this.clearToast();
    this.closeSocket();
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("blur", this.handleWindowBlur);
    this.body.replaceChildren();
  }

  // ---------------------------------------------------------------
  // 网络连接
  // ---------------------------------------------------------------

  private socketUrl(): string {
    const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${scheme}//${window.location.host}/ws`;
  }

  private startSocket(action: () => ClientMessage): void {
    this.closeSocket();
    this.leaving = false;
    const ws = new WebSocket(this.socketUrl());
    this.socket = ws;
    ws.addEventListener("open", () => {
      if (this.socket !== ws) {
        return;
      }
      ws.send(JSON.stringify(action()));
    });
    ws.addEventListener("message", (event) => {
      if (this.socket !== ws || typeof event.data !== "string") {
        return;
      }
      this.handleServerMessage(event.data);
    });
    ws.addEventListener("close", (event) => {
      if (this.socket === ws) {
        this.handleSocketClose(ws, event.code);
      }
    });
    ws.addEventListener("error", () => {
      // close 事件会负责处理连接失败。
    });
  }

  private closeSocket(): void {
    const ws = this.socket;
    this.socket = null;
    this.joined = false;
    if (ws !== null) {
      try {
        ws.close();
      } catch {
        // 已经关闭。
      }
    }
  }

  private send(message: ClientMessage): boolean {
    const ws = this.socket;
    if (ws === null || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    ws.send(JSON.stringify(message));
    return true;
  }

  private scheduleReconnect(): void {
    if (
      this.reconnectTimer !== null
      || this.leaving
      || !this.inRoom
      || this.roomId === null
      || this.token === null
    ) {
      return;
    }
    this.reconnectAttempts += 1;
    const delay = Math.min(5000, 800 * 2 ** (this.reconnectAttempts - 1));
    this.showConnectionBanner();
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (
        this.leaving
        || !this.inRoom
        || this.roomId === null
        || this.token === null
      ) {
        return;
      }
      const roomId = this.roomId;
      const token = this.token;
      this.startSocket(() => ({ type: "join", roomId, token }));
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private showConnectionBanner(): void {
    if (this.connectionBannerEl !== null) {
      return;
    }
    const banner = element("div", "connection-banner", "连接断开，正在重连…");
    banner.setAttribute("role", "status");
    document.body.append(banner);
    this.connectionBannerEl = banner;
  }

  private hideConnectionBanner(): void {
    if (this.connectionBannerEl !== null) {
      this.connectionBannerEl.remove();
      this.connectionBannerEl = null;
    }
  }

  private showToast(message: string): void {
    if (this.toastEl === null) {
      this.toastEl = element("div", "toast");
      this.toastEl.setAttribute("role", "status");
      document.body.append(this.toastEl);
    }
    this.toastEl.textContent = message;
    this.toastEl.classList.add("is-visible");
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl?.classList.remove("is-visible");
      this.toastTimer = null;
    }, 3000);
  }

  private clearToast(): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toastEl?.remove();
    this.toastEl = null;
  }

  private handleServerMessage(raw: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null) {
      return;
    }
    switch (message.type) {
      case "joined":
        this.handleJoined(message);
        return;
      case "state":
        this.handleState(message.state);
        return;
      case "error":
        this.handleServerError(message.message);
        return;
      case "closed":
        this.abandonToLobby(message.message);
        return;
      case "pong":
        return;
      default:
        return;
    }
  }

  private handleJoined(message: Extract<ServerMessage, { type: "joined" }>): void {
    this.roomId = message.roomId;
    this.player = message.player;
    this.token = message.token;
    this.inRoom = true;
    this.joined = true;
    this.leaving = false;
    this.reconnectAttempts = 0;
    this.lobbyBusy = false;
    this.lobbyError = null;
    this.joinPrefill = "";
    this.submitting = false;
    this.pendingMove = false;
    this.hideConnectionBanner();
    this.saveToken();
    this.setRoomParam();
    this.handleState(message.state);
  }

  private handleState(state: PublicRoomState): void {
    if (this.player === null) {
      return;
    }
    this.state = state;
    this.pendingMove = false;
    this.submitting = false;

    const mine = state.players[this.player];
    if (mine === null) {
      this.abandonToLobby("你的座位已失效，请重新加入房间。");
      return;
    }

    let nextScreen: Screen;
    if (state.phase === "waiting") {
      nextScreen = "waiting";
    } else if (state.phase === "setup") {
      nextScreen = mine.submitted ? "setupWaiting" : "setupEditor";
    } else {
      nextScreen = "game";
    }

    if (state.phase === "waiting") {
      this.setStage("联机对战 · 等待玩家加入");
    } else if (state.phase === "setup") {
      this.setStage("阶段一 · 布置迷宫（联机）");
    } else if (state.phase === "playing") {
      this.setStage("阶段二 · 闯对方的迷宫（联机）");
    } else {
      this.setStage("联机对战 · 本局结束");
    }

    if (nextScreen !== this.screen) {
      if (this.screen === "setupEditor") {
        this.clearDraft();
      }
      this.renderScreen(nextScreen);
      if (nextScreen === "setupWaiting") {
        this.clearDraft();
      }
      return;
    }

    switch (nextScreen) {
      case "waiting":
        this.updateWaiting();
        break;
      case "setupEditor":
        this.updateSetupEditor();
        break;
      case "setupWaiting":
        this.updateSetupWaiting();
        break;
      case "game":
        this.updateGameView();
        break;
      default:
        break;
    }
  }

  private handleServerError(message: string): void {
    if (this.inRoom && !this.joined) {
      this.abandonToLobby(message);
      return;
    }
    if (!this.inRoom && this.screen === "connecting") {
      this.abandonToLobby(message);
      return;
    }
    if (this.screen === "setupEditor") {
      this.submitting = false;
      if (this.editorErrorEl !== null) {
        this.editorErrorEl.textContent = message;
      }
      this.updateSetupEditor();
      return;
    }
    if (this.screen === "lobby") {
      this.lobbyBusy = false;
      this.lobbyError = message;
      this.updateLobbyUi();
      return;
    }
    if (this.pendingMove) {
      this.pendingMove = false;
      this.updateGameInputState();
    }
    this.showToast(message);
  }

  private handleSocketClose(ws: WebSocket, code: number): void {
    if (this.socket !== ws) {
      return;
    }
    this.socket = null;
    this.joined = false;
    this.submitting = false;
    this.pendingMove = false;

    if (this.leaving) {
      return;
    }
    if (code === 4000) {
      this.abandonToLobby("房间已关闭。");
      return;
    }
    if (code === 4001) {
      this.abandonToLobby("你已在另一个页面重新加入了这个房间。");
      return;
    }
    if (this.inRoom && this.roomId !== null && this.token !== null) {
      if (this.screen === "setupEditor") {
        this.updateSetupEditor();
      } else if (this.screen === "game") {
        this.updateGameView();
      }
      this.scheduleReconnect();
      return;
    }

    if (this.screen === "connecting") {
      this.abandonToLobby("无法连接房间服务器，请检查网络后重试。");
      return;
    }
    if (this.screen === "lobby") {
      this.lobbyBusy = false;
      this.lobbyError = "无法连接房间服务器，请检查网络后重试。";
      this.updateLobbyUi();
      return;
    }
    this.showToast("连接已断开。");
  }

  private abandonToLobby(message: string): void {
    const previousRoom = this.roomId;
    if (previousRoom !== null) {
      this.joinPrefill = previousRoom;
    }
    this.leaving = true;
    this.clearRoomData();
    this.closeSocket();
    this.showLobby(message);
  }

  private clearRoomData(): void {
    const roomId = this.roomId;
    this.clearDraft();
    if (roomId !== null) {
      this.clearToken(roomId);
    }
    this.clearReconnectTimer();
    this.hideConnectionBanner();
    this.roomId = null;
    this.player = null;
    this.token = null;
    this.state = null;
    this.inRoom = false;
    this.joined = false;
    this.pendingMove = false;
    this.submitting = false;
    this.lastActivePlayer = null;
    this.removeRoomParam();
  }

  // ---------------------------------------------------------------
  // 页面结构
  // ---------------------------------------------------------------

  private showLobby(message: string | null = null): void {
    this.lobbyBusy = false;
    this.lobbyError = message;
    this.renderScreen("lobby");
    this.setStage("联机对战");
  }

  private showConnecting(message: string): void {
    this.connectingMessage = message;
    this.renderScreen("connecting");
    this.setStage("联机对战 · 连接中");
  }

  private renderScreen(screen: Screen): void {
    this.clearScreenRefs();
    this.screen = screen;
    this.body.replaceChildren();
    switch (screen) {
      case "lobby":
        this.renderLobby();
        break;
      case "connecting":
        this.renderConnecting();
        break;
      case "waiting":
        this.renderWaiting();
        break;
      case "setupEditor":
        this.renderSetupEditor();
        break;
      case "setupWaiting":
        this.renderSetupWaiting();
        break;
      case "game":
        this.renderGame();
        break;
    }
  }

  private clearScreenRefs(): void {
    this.lobbyCreateButton = null;
    this.lobbyJoinButton = null;
    this.lobbyJoinInput = null;
    this.lobbyStatusEl = null;
    this.lobbyErrorEl = null;

    this.editorBoard = null;
    this.editorMaze = null;
    this.editorMode = "wall";
    this.editorToolButtons.clear();
    this.editorHintEl = null;
    this.editorErrorEl = null;
    this.wallCountEl = null;
    this.endpointStatusEl = null;
    this.opponentStatusEl = null;
    this.finishButton = null;
    this.submitting = false;

    this.waitingOpponentEl = null;

    this.playSlots = [];
    this.gameRootEl = null;
    this.tabs = [];
    this.playStatusEl = null;
    this.rematchButton = null;
    this.rematchNoteEl = null;
    this.dpadButtons = [];
    this.lastActivePlayer = null;
    this.focus = "self";
    this.pendingMove = false;
    this.pressedKeys.clear();
  }

  private otherPlayer(): PlayerIndex | null {
    return this.player === null ? null : ((1 - this.player) as PlayerIndex);
  }

  // ---------------------------------------------------------------
  // Lobby
  // ---------------------------------------------------------------

  private renderLobby(): void {
    const layout = element("div", "online-lobby");
    const card = element("section", "card online-card");
    const title = element("h2", "card-title", "联机对战");
    const description = element(
      "p",
      "subtitle",
      "两位玩家各用自己的设备，通过同一个房间一起闯对方的迷宫。",
    );

    const createButton = button(
      "btn btn-primary online-main-button",
      "创建房间",
      () => this.beginCreate(),
    );
    this.lobbyCreateButton = createButton;

    const joinBox = element("div", "join-box");
    const label = element("label", "form-label", "或者输入房间号");
    label.htmlFor = "room-code-input";
    const input = element("input", "code-input");
    input.id = "room-code-input";
    input.maxLength = 5;
    input.placeholder = "5 位房间号";
    input.autocomplete = "off";
    input.autocapitalize = "characters";
    input.spellcheck = false;
    input.value = this.joinPrefill;
    input.setAttribute("aria-label", "房间号");
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        this.beginJoin();
      }
    });
    this.lobbyJoinInput = input;
    const joinButton = button("btn", "加入房间", () => this.beginJoin());
    this.lobbyJoinButton = joinButton;
    joinBox.append(label, input, joinButton);

    const status = element("p", "online-status");
    this.lobbyStatusEl = status;
    const error = element("p", "error");
    error.setAttribute("role", "alert");
    this.lobbyErrorEl = error;

    card.append(title, description, createButton, joinBox, status, error);
    layout.append(card);
    this.body.append(layout);
    this.updateLobbyUi();
  }

  private updateLobbyUi(): void {
    if (this.lobbyErrorEl !== null) {
      this.lobbyErrorEl.textContent = this.lobbyError ?? "";
    }
    if (this.lobbyStatusEl !== null) {
      this.lobbyStatusEl.textContent = this.lobbyBusy
        ? "正在连接房间服务器…"
        : "创建后把邀请链接发给朋友，朋友打开链接就会进入同一个房间。";
    }
    if (this.lobbyCreateButton !== null) {
      this.lobbyCreateButton.disabled = this.lobbyBusy;
    }
    if (this.lobbyJoinButton !== null) {
      this.lobbyJoinButton.disabled = this.lobbyBusy;
    }
    if (this.lobbyJoinInput !== null) {
      this.lobbyJoinInput.disabled = this.lobbyBusy;
    }
  }

  private beginCreate(): void {
    if (this.lobbyBusy) {
      return;
    }
    this.lobbyBusy = true;
    this.lobbyError = null;
    this.joinPrefill = "";
    this.updateLobbyUi();
    this.inRoom = false;
    this.joined = false;
    this.roomId = null;
    this.player = null;
    this.token = null;
    this.state = null;
    this.startSocket(() => ({ type: "create" }));
  }

  private beginJoin(): void {
    if (this.lobbyBusy) {
      return;
    }
    const raw = this.lobbyJoinInput?.value ?? this.joinPrefill;
    const roomId = raw.replace(/\s+/g, "").toUpperCase();
    if (!ROOM_ID_PATTERN.test(roomId)) {
      this.lobbyError = "请输入 5 位房间号。";
      this.updateLobbyUi();
      return;
    }
    this.lobbyBusy = true;
    this.lobbyError = null;
    if (this.lobbyJoinInput !== null) {
      this.lobbyJoinInput.value = roomId;
    }
    this.updateLobbyUi();
    const token = this.loadToken(roomId);
    this.startSocket(() => ({
      type: "join",
      roomId,
      token: token ?? undefined,
    }));
  }

  private renderConnecting(): void {
    const layout = element("div", "online-lobby");
    const card = element("section", "card online-card");
    card.append(
      element("h2", "card-title", "正在连接"),
      element("p", "subtitle", this.connectingMessage),
      element(
        "p",
        "online-status",
        "请稍候。如果长时间没有反应，可以点右上角“退出联机”后重试。",
      ),
    );
    layout.append(card);
    this.body.append(layout);
  }

  // ---------------------------------------------------------------
  // 等待另一位玩家
  // ---------------------------------------------------------------

  private inviteUrl(): string | null {
    if (this.roomId === null) {
      return null;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("room", this.roomId);
    return url.toString();
  }

  private renderWaiting(): void {
    const layout = element("div", "online-lobby");
    const card = element("section", "card online-card");
    const title = element("h2", "card-title", "房间已创建");
    const description = element(
      "p",
      "subtitle",
      "把房间号或邀请链接发给朋友，对方打开链接就会进入这个房间。",
    );
    const codeDisplay = element("div", "room-code-display", this.roomId ?? "-----");
    codeDisplay.setAttribute("aria-label", `房间号 ${this.roomId ?? ""}`);

    const actions = element("div", "online-actions");
    actions.append(
      button("btn btn-primary", "复制邀请链接", () => {
        void this.copyInviteLink();
      }),
      button("btn", "复制房间号", () => {
        void this.copyRoomCode();
      }),
    );

    const you = element(
      "p",
      "online-status",
      this.player === null ? "" : `你是玩家 ${this.player + 1}。`,
    );
    const waiting = element(
      "p",
      "online-opponent",
      "等待另一位玩家加入房间…",
    );

    card.append(title, description, codeDisplay, actions, you, waiting);
    layout.append(card);
    this.body.append(layout);
  }

  private updateWaiting(): void {
    // 等待页没有需要动态更新的内容；对手加入后会进入布置阶段。
  }

  private async copyInviteLink(): Promise<void> {
    const url = this.inviteUrl();
    if (url === null) {
      return;
    }
    const ok = await copyText(url);
    this.showToast(ok ? "邀请链接已复制。" : "复制失败，请手动复制地址栏链接。");
  }

  private async copyRoomCode(): Promise<void> {
    if (this.roomId === null) {
      return;
    }
    const ok = await copyText(this.roomId);
    this.showToast(ok ? "房间号已复制。" : "复制失败，请手动输入房间号。");
  }

  // ---------------------------------------------------------------
  // 布置迷宫
  // ---------------------------------------------------------------

  private renderSetupEditor(): void {
    this.editorMaze = this.loadDraft() ?? new Maze();
    this.editorMode = "wall";

    const layout = element("div", "setup-layout");
    const boardCard = element("section", "card board-card");
    const boardTitle = element("h2", "card-title", "你的迷宫");
    const canvas = element("canvas", "board-canvas");
    canvas.setAttribute("aria-label", "你的迷宫棋盘");
    boardCard.append(boardTitle, canvas);

    const controls = element("section", "card controls-card");
    const controlsTitle = element("h2", "card-title", "布置工具");
    const privacyHint = element(
      "p",
      "subtitle",
      `房间 ${this.roomId ?? "-----"} · 对手看不到你的迷宫。`,
    );
    const toolbar = element("div", "toolbar");
    this.editorToolButtons.clear();
    for (const tool of EDIT_TOOLS) {
      const toolButton = button(
        "btn tool-button",
        tool.label,
        () => this.setEditorMode(tool.mode),
      );
      toolButton.setAttribute("aria-pressed", "false");
      this.editorToolButtons.set(tool.mode, toolButton);
      toolbar.append(toolButton);
    }
    const hint = element("p", "hint");
    this.editorHintEl = hint;
    const opponent = element("p", "online-opponent");
    this.opponentStatusEl = opponent;
    const divider = element("div", "divider");
    const wallCount = element("p", "wall-count");
    this.wallCountEl = wallCount;
    const endpoint = element("p", "endpoint-status");
    this.endpointStatusEl = endpoint;
    const note = element(
      "p",
      "note",
      "放满墙后，起点和终点之间要留有通路。",
    );
    const error = element("p", "error");
    error.setAttribute("role", "alert");
    this.editorErrorEl = error;
    const finish = button(
      "btn btn-primary finish-button",
      "完成布置",
      () => this.submitMaze(),
    );
    this.finishButton = finish;

    controls.append(
      controlsTitle,
      privacyHint,
      toolbar,
      hint,
      opponent,
      divider,
      wallCount,
      endpoint,
      note,
      error,
      finish,
    );
    layout.append(boardCard, controls);
    this.body.append(layout);

    this.editorBoard = new BoardRenderer(canvas, {
      onCell: (cell) => this.editEditorCell(cell),
      onWall: (a, b) => this.editEditorWall(a, b),
    });
    this.setEditorMode("wall");
    this.refreshEditor();
    this.updateSetupEditor();
  }

  private setEditorMode(mode: EditMode): void {
    this.editorMode = mode;
    this.editorBoard?.setEditMode(mode);
    if (this.editorHintEl !== null) {
      this.editorHintEl.textContent = EDIT_HINTS[mode];
    }
    if (this.editorErrorEl !== null) {
      this.editorErrorEl.textContent = "";
    }
    for (const [name, toolButton] of this.editorToolButtons) {
      toolButton.setAttribute("aria-pressed", String(name === mode));
    }
  }

  private refreshEditor(): void {
    const maze = this.editorMaze;
    if (maze === null) {
      return;
    }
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

  private showEditorError(message: string): void {
    if (this.editorErrorEl !== null) {
      this.editorErrorEl.textContent = message;
    }
  }

  private editEditorCell(cell: Cell): void {
    if (this.submitting || this.editorMode === "wall") {
      return;
    }
    const maze = this.editorMaze;
    if (maze === null) {
      return;
    }
    try {
      if (this.editorMode === "start") {
        maze.setStart(cell);
      } else {
        maze.setGoal(cell);
      }
    } catch (error) {
      this.showEditorError(error instanceof Error ? error.message : String(error));
      return;
    }
    if (this.editorErrorEl !== null) {
      this.editorErrorEl.textContent = "";
    }
    this.saveDraft();
    this.refreshEditor();
  }

  private editEditorWall(a: Cell, b: Cell): void {
    if (this.submitting || this.editorMode !== "wall") {
      return;
    }
    const maze = this.editorMaze;
    if (maze === null) {
      return;
    }
    try {
      maze.toggleWall(a, b);
    } catch (error) {
      this.showEditorError(error instanceof Error ? error.message : String(error));
      return;
    }
    if (this.editorErrorEl !== null) {
      this.editorErrorEl.textContent = "";
    }
    this.saveDraft();
    this.refreshEditor();
  }

  private updateSetupEditor(): void {
    if (this.opponentStatusEl !== null) {
      this.opponentStatusEl.textContent = this.opponentStatusText();
    }
    if (this.finishButton !== null) {
      this.finishButton.disabled = this.submitting;
      this.finishButton.textContent = this.submitting ? "提交中…" : "完成布置";
    }
  }

  private opponentStatusText(): string {
    const other = this.otherPlayer();
    if (other === null || this.state === null) {
      return "";
    }
    const player = this.state.players[other];
    if (player === null) {
      return "对手：等待加入…";
    }
    if (!player.connected) {
      return "对手：已断开，等待重新连接…";
    }
    if (player.submitted) {
      return "对手：已准备好";
    }
    return "对手：正在布置…";
  }

  private submitMaze(): void {
    if (this.submitting) {
      return;
    }
    const maze = this.editorMaze;
    if (maze === null) {
      return;
    }
    try {
      maze.validate();
    } catch (error) {
      this.showEditorError(error instanceof Error ? error.message : String(error));
      return;
    }
    const walls = [...maze.walls.values()];
    const hadSocket = this.send({
      type: "submit",
      maze: {
        start: [...(maze.start as Cell)] as Cell,
        goal: [...(maze.goal as Cell)] as Cell,
        walls: walls.map((wall) => [
          [...wall[0]] as Cell,
          [...wall[1]] as Cell,
        ] as Wall),
      },
    });
    if (!hadSocket) {
      this.showToast("连接断开，正在重连，请稍候再试。");
      return;
    }
    this.submitting = true;
    this.updateSetupEditor();
  }

  private renderSetupWaiting(): void {
    const layout = element("div", "online-lobby");
    const card = element("section", "card online-card");
    const title = element("h2", "card-title", "你的迷宫已提交");
    const status = element(
      "p",
      "online-status",
      "等待对手完成布置，双方都完成后会自动开局。",
    );
    const opponent = element("p", "online-opponent");
    this.waitingOpponentEl = opponent;
    const room = element(
      "p",
      "subtitle",
      `房间 ${this.roomId ?? "-----"}`,
    );
    card.append(title, room, status, opponent);
    layout.append(card);
    this.body.append(layout);
    this.updateSetupWaiting();
  }

  private updateSetupWaiting(): void {
    const other = this.otherPlayer();
    if (this.state === null || other === null) {
      return;
    }
    const player = this.state.players[other];
    if (this.waitingOpponentEl !== null) {
      if (player === null) {
        this.waitingOpponentEl.textContent = "对手：等待加入…";
      } else if (!player.connected) {
        this.waitingOpponentEl.textContent = "对手：已断开，等待重新连接…";
      } else if (player.submitted) {
        this.waitingOpponentEl.textContent = "对手：已准备好";
      } else {
        this.waitingOpponentEl.textContent = "对手：正在布置…";
      }
    }
  }

  // ---------------------------------------------------------------
  // 对弈
  // ---------------------------------------------------------------

  private renderGame(): void {
    const state = this.state;
    const me = this.player;
    if (state === null || me === null) {
      return;
    }
    const other = (1 - me) as PlayerIndex;

    this.focus = this.resolveFocus(state);
    this.lastActivePlayer = state.activePlayer;

    const root = element("div", "online-game");
    root.dataset.focus = this.focus;
    const tabs = element("div", "online-tabs");
    tabs.setAttribute("role", "tablist");
    this.tabs = [];
    const tabDefinitions: ReadonlyArray<[BoardSlot, string]> = [
      ["self", "你的棋盘"],
      ["opponent", "对手棋盘"],
    ];
    for (const [slot, label] of tabDefinitions) {
      const tab = button("online-tab", label, () => {
        this.focus = slot;
        this.applyFocus();
      });
      tab.dataset.focus = slot;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(slot === this.focus));
      this.tabs.push(tab);
      tabs.append(tab);
    }
    root.append(tabs);

    const match = element("div", "match-layout");
    this.playSlots = [];
    for (const [slot, walker] of [
      ["self", me],
      ["opponent", other],
    ] as ReadonlyArray<[BoardSlot, PlayerIndex]>) {
      const card = element("section", "card play-card");
      card.dataset.board = slot;
      const header = element("div", "play-header");
      const title = element("h2", "play-title", slot === "self" ? "你" : "对手");
      const badge = element("span", "play-badge");
      header.append(title, badge);
      const subtitle = element(
        "p",
        "play-subtitle",
        slot === "self"
          ? "你正在走对手的迷宫"
          : "对手正在走你的迷宫",
      );
      const canvas = element("canvas", "board-canvas");
      canvas.setAttribute(
        "aria-label",
        slot === "self" ? "你的棋盘，正在走对手的迷宫" : "对手的棋盘",
      );
      card.append(header, subtitle, canvas);
      match.append(card);
      const board = new BoardRenderer(
        canvas,
        slot === "self"
          ? {
              onCell: (cell) => this.handleBoardClick(cell),
            }
          : {},
      );
      this.playSlots.push({ walker, slot, card, badge, board });
    }
    root.append(match);

    const footer = element("section", "card play-footer online-footer");
    const status = element("p", "play-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    this.playStatusEl = status;

    const controlsWrap = element("div", "online-controls");
    const dpad = element("div", "dpad");
    dpad.setAttribute("aria-label", "移动方向");
    const dpadDefs: ReadonlyArray<[Direction, string, string]> = [
      ["up", "dpad-up", "上"],
      ["left", "dpad-left", "左"],
      ["right", "dpad-right", "右"],
      ["down", "dpad-down", "下"],
    ];
    const arrows: Record<Direction, string> = {
      up: "▲",
      down: "▼",
      left: "◀",
      right: "▶",
    };
    this.dpadButtons = [];
    for (const [direction, className, label] of dpadDefs) {
      const dButton = button(
        `btn dpad-button ${className}`,
        arrows[direction],
        () => this.sendMove(direction),
      );
      dButton.setAttribute("aria-label", label);
      this.dpadButtons.push(dButton);
      dpad.append(dButton);
    }

    const controlsInfo = element("div", "online-controls-info");
    const hint = element(
      "p",
      "play-hint",
      "方向键、WASD、点击相邻格子，或使用方向按钮。",
    );
    const legend = element("div", "legend");
    for (const [color, label] of [
      [START_COLOR, "起点"],
      [GOAL_COLOR, "终点"],
      [WALL_COLOR, "已撞到的墙"],
      [PIECE_COLOR, "棋子"],
      [VISITED_COLOR, "走过的格子"],
    ] as ReadonlyArray<[string, string]>) {
      const item = element("span", "legend-item");
      const swatch = element("span", "legend-swatch");
      swatch.style.backgroundColor = color;
      swatch.setAttribute("aria-hidden", "true");
      item.append(swatch, document.createTextNode(label));
      legend.append(item);
    }
    const rematchRow = element("div", "rematch-row");
    const rematchButton = button(
      "btn btn-primary rematch-button",
      "再来一局",
      () => this.requestRematch(),
    );
    rematchButton.hidden = true;
    this.rematchButton = rematchButton;
    const rematchNote = element("span", "rematch-note");
    this.rematchNoteEl = rematchNote;
    rematchRow.append(rematchButton, rematchNote);

    controlsInfo.append(hint, legend, rematchRow);
    controlsWrap.append(dpad, controlsInfo);
    footer.append(status, controlsWrap);
    root.append(footer);
    this.body.append(root);
    this.gameRootEl = root;

    this.updateGameView();
    this.applyFocus();
  }

  private resolveFocus(state: PublicRoomState): BoardSlot {
    const me = this.player;
    if (me === null) {
      return "self";
    }
    if (state.phase === "finished" && state.winner !== null) {
      return state.winner === me ? "self" : "opponent";
    }
    return state.activePlayer === me ? "self" : "opponent";
  }

  private applyFocus(): void {
    if (this.gameRootEl !== null) {
      this.gameRootEl.dataset.focus = this.focus;
    }
    for (const tab of this.tabs) {
      tab.setAttribute("aria-selected", String(tab.dataset.focus === this.focus));
    }
  }

  private updateGameView(): void {
    const state = this.state;
    const me = this.player;
    if (state === null || me === null) {
      return;
    }

    if (state.activePlayer !== this.lastActivePlayer) {
      this.focus = this.resolveFocus(state);
      this.lastActivePlayer = state.activePlayer;
      this.applyFocus();
    }

    for (const slot of this.playSlots) {
      const walker = slot.walker;
      const active = state.phase === "playing" && state.activePlayer === walker;
      const won = state.phase === "finished" && state.winner === walker;
      slot.card.classList.toggle("is-active", active || won);
      slot.badge.textContent = won
        ? "获胜"
        : active
          ? "行动中"
          : state.phase === "playing"
            ? "等待"
            : "已结束";
      slot.badge.classList.toggle("is-accent", active || won);

      const targetIndex = (1 - walker) as PlayerIndex;
      const target = state.mazes?.[targetIndex];
      const walls = state.revealedWalls?.[walker] ?? [];
      const visited = state.visitedCells?.[walker] ?? [];
      const position = state.positions?.[walker];
      if (target !== undefined) {
        slot.board.draw({
          start: target.start,
          goal: target.goal,
          walls,
          setup: false,
          visitedCells: new Set(visited),
          position,
          active,
        });
      }
    }

    if (this.playStatusEl !== null) {
      this.playStatusEl.textContent = this.gameStatusText();
    }
    this.updateGameInputState();

    const finished = state.phase === "finished";
    if (this.rematchButton !== null) {
      this.rematchButton.hidden = !finished;
      if (finished) {
        const mine = state.players[me];
        const other = state.players[this.otherPlayer() as PlayerIndex];
        const ownRequest = mine?.rematch === true;
        const otherRequest = other?.rematch === true;
        this.rematchButton.disabled = ownRequest;
        this.rematchButton.textContent = ownRequest ? "等待对手同意…" : "再来一局";
        if (this.rematchNoteEl !== null) {
          this.rematchNoteEl.textContent = ownRequest
            ? "等待对手同意…"
            : otherRequest
              ? "对手想再来一局。"
              : "";
        }
      } else if (this.rematchNoteEl !== null) {
        this.rematchNoteEl.textContent = "";
      }
    }
  }

  private gameStatusText(): string {
    const state = this.state;
    const me = this.player;
    if (state === null || me === null) {
      return "";
    }
    if (state.phase === "finished") {
      if (state.winner === me) {
        return "你到达终点，赢得本局！";
      }
      if (state.winner !== null) {
        return "对手到达终点，赢得本局。";
      }
      return "本局结束。";
    }
    if (state.phase !== "playing") {
      return "";
    }
    const action = state.lastAction;
    if (action?.kind === "boundary") {
      return action.player === me
        ? "已到棋盘边界，仍由你行动。"
        : "对手撞到棋盘边界，仍在行动。";
    }
    if (action?.kind === "wall") {
      return action.player === me
        ? "你撞墙了，轮到对手。"
        : "对手撞墙了，轮到你。";
    }
    if (action?.kind === "move") {
      return action.player === me
        ? "你走通了，可以继续走。"
        : "对手正在行动。";
    }
    return state.activePlayer === me ? "轮到你了。" : "等待对手行动。";
  }

  private updateGameInputState(): void {
    const state = this.state;
    const me = this.player;
    const canMove =
      state !== null
      && me !== null
      && state.phase === "playing"
      && state.activePlayer === me
      && !this.pendingMove;
    for (const dpadButton of this.dpadButtons) {
      dpadButton.disabled = !canMove;
    }
  }

  private handleBoardClick(cell: Cell): void {
    const state = this.state;
    const me = this.player;
    if (state === null || me === null) {
      return;
    }
    if (state.phase !== "playing") {
      return;
    }
    if (this.pendingMove) {
      return;
    }
    if (state.activePlayer !== me) {
      this.showToast("还没轮到你。");
      return;
    }
    const current = state.positions?.[me];
    if (current === undefined) {
      return;
    }
    const step: [number, number] = [
      cell[0] - current[0],
      cell[1] - current[1],
    ];
    if (step[0] === 0 && step[1] === 0) {
      return;
    }
    for (const direction of Object.keys(DIRECTIONS) as Direction[]) {
      const offset = DIRECTIONS[direction];
      if (step[0] === offset[0] && step[1] === offset[1]) {
        this.sendMove(direction);
        return;
      }
    }
    this.showToast("每次只能走到棋子上下左右相邻的格子。");
  }

  private sendMove(direction: Direction): void {
    const state = this.state;
    const me = this.player;
    if (
      state === null
      || me === null
      || state.phase !== "playing"
      || state.activePlayer !== me
      || this.pendingMove
    ) {
      return;
    }
    if (!this.send({ type: "move", direction })) {
      return;
    }
    this.pendingMove = true;
    this.updateGameInputState();
  }

  private requestRematch(): void {
    const state = this.state;
    const me = this.player;
    if (state === null || me === null || state.phase !== "finished") {
      return;
    }
    if (state.players[me]?.rematch === true) {
      return;
    }
    if (!this.send({ type: "rematch" })) {
      this.showToast("连接断开，正在重连，请稍候再试。");
      return;
    }
    if (this.rematchButton !== null) {
      this.rematchButton.disabled = true;
      this.rematchButton.textContent = "等待对手同意…";
    }
    if (this.rematchNoteEl !== null) {
      this.rematchNoteEl.textContent = "等待对手同意…";
    }
  }

  // ---------------------------------------------------------------
  // 键盘
  // ---------------------------------------------------------------

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (this.screen !== "game") {
      return;
    }
    const state = this.state;
    if (state === null || state.phase !== "playing") {
      return;
    }
    const direction = directionFromEvent(event);
    if (direction === null) {
      return;
    }
    event.preventDefault();
    const keyId = eventKeyId(event);
    if (this.pressedKeys.has(keyId)) {
      return;
    }
    this.pressedKeys.add(keyId);
    if (this.player !== null && state.activePlayer === this.player) {
      this.sendMove(direction);
    }
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    this.pressedKeys.delete(eventKeyId(event));
  };

  private handleWindowBlur = (): void => {
    this.pressedKeys.clear();
  };

  // ---------------------------------------------------------------
  // 存储与 URL
  // ---------------------------------------------------------------

  private sessionKey(roomId: string): string {
    return `maze-online-session:${roomId}`;
  }

  private draftKey(roomId: string, player: PlayerIndex): string {
    return `maze-online-draft:${roomId}:${player}`;
  }

  private loadToken(roomId: string): string | null {
    try {
      return window.sessionStorage.getItem(this.sessionKey(roomId));
    } catch {
      return null;
    }
  }

  private saveToken(): void {
    if (this.roomId === null || this.token === null) {
      return;
    }
    try {
      window.sessionStorage.setItem(this.sessionKey(this.roomId), this.token);
    } catch {
      // 浏览器禁用 sessionStorage 时，刷新会丢失房间会话。
    }
  }

  private clearToken(roomId: string): void {
    try {
      window.sessionStorage.removeItem(this.sessionKey(roomId));
    } catch {
      // 忽略。
    }
  }

  private saveDraft(): void {
    if (
      this.roomId === null
      || this.player === null
      || this.editorMaze === null
    ) {
      return;
    }
    try {
      window.sessionStorage.setItem(
        this.draftKey(this.roomId, this.player),
        JSON.stringify({
          start: this.editorMaze.start,
          goal: this.editorMaze.goal,
          walls: [...this.editorMaze.walls.values()],
        }),
      );
    } catch {
      // 忽略存储失败。
    }
  }

  private loadDraft(): Maze | null {
    if (this.roomId === null || this.player === null) {
      return null;
    }
    let raw: string | null;
    try {
      raw = window.sessionStorage.getItem(this.draftKey(this.roomId, this.player));
    } catch {
      return null;
    }
    if (raw === null) {
      return null;
    }
    try {
      const data: unknown = JSON.parse(raw);
      if (typeof data !== "object" || data === null) {
        return null;
      }
      const source = data as {
        start?: unknown;
        goal?: unknown;
        walls?: unknown;
      };
      if (!Array.isArray(source.walls)) {
        return null;
      }
      const maze = new Maze();
      if (isCellLike(source.start)) {
        maze.setStart([...source.start] as Cell);
      }
      if (isCellLike(source.goal)) {
        maze.setGoal([...source.goal] as Cell);
      }
      for (const wall of source.walls) {
        if (!isWallLike(wall)) {
          return null;
        }
        maze.toggleWall([...wall[0]] as Cell, [...wall[1]] as Cell);
      }
      return maze;
    } catch {
      return null;
    }
  }

  private clearDraft(): void {
    if (this.roomId === null || this.player === null) {
      return;
    }
    try {
      window.sessionStorage.removeItem(this.draftKey(this.roomId, this.player));
    } catch {
      // 忽略。
    }
  }

  private setRoomParam(): void {
    if (this.roomId === null) {
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("room", this.roomId);
    window.history.replaceState(null, "", url.toString());
  }

  private removeRoomParam(): void {
    const url = new URL(window.location.href);
    if (url.searchParams.has("room")) {
      url.searchParams.delete("room");
      window.history.replaceState(null, "", url.toString());
    }
  }
}
