import {
  DIRECTIONS,
  Game,
  Maze,
  WALL_LIMIT,
  type Cell,
  type Direction,
  type Wall,
} from "../src/rules.ts";
import type {
  ActionKind,
  LastAction,
  PlayerIndex,
  PlayerPublicStatus,
  PublicRoomState,
  RoomPhase,
} from "../src/online/protocol.ts";

export class RoomError extends Error {}

interface RoomPlayer {
  token: string;
  connected: boolean;
  submitted: boolean;
  rematch: boolean;
  maze: Maze | null;
}

function isCell(value: unknown): value is Cell {
  return (
    Array.isArray(value)
    && value.length === 2
    && Number.isInteger(value[0])
    && Number.isInteger(value[1])
  );
}

function isWall(value: unknown): value is Wall {
  return (
    Array.isArray(value)
    && value.length === 2
    && isCell(value[0])
    && isCell(value[1])
  );
}

export class Room {
  readonly id: string;
  phase: RoomPhase = "waiting";
  lastActivityAt = Date.now();

  private readonly players: RoomPlayer[] = [];
  private game: Game | null = null;
  private lastAction: LastAction | null = null;
  private actionCounter = 0;

  constructor(id: string) {
    this.id = id;
  }

  get connectedCount(): number {
    return this.players.filter((player) => player.connected).length;
  }

  get playerCount(): number {
    return this.players.length;
  }

  addPlayer(token: string): PlayerIndex {
    if (this.players.length >= 2) {
      throw new RoomError("房间已满。");
    }
    const player = this.players.length as PlayerIndex;
    this.players.push({
      token,
      connected: true,
      submitted: false,
      rematch: false,
      maze: null,
    });
    if (this.players.length === 2) {
      this.phase = "setup";
    }
    this.touch();
    return player;
  }

  findPlayerByToken(token: string): PlayerIndex | null {
    const index = this.players.findIndex((player) => player.token === token);
    return index === -1 ? null : (index as PlayerIndex);
  }

  setConnected(player: PlayerIndex, connected: boolean): void {
    const target = this.players[player];
    if (target === undefined) {
      return;
    }
    if (target.connected === connected) {
      return;
    }
    target.connected = connected;
    this.touch();
  }

  submit(player: PlayerIndex, submission: unknown): void {
    this.expectPhase("setup");
    const target = this.requirePlayer(player);
    if (this.players.length < 2) {
      throw new RoomError("还在等待另一位玩家加入房间。");
    }
    if (target.submitted) {
      throw new RoomError("你的迷宫已经提交了。");
    }
    target.maze = this.parseMaze(submission);
    target.submitted = true;
    this.bumpAction("ready", player);

    const first = this.players[0]?.maze;
    const second = this.players[1]?.maze;
    if (first !== null && first !== undefined && second !== null && second !== undefined) {
      this.game = new Game([first, second]);
      this.phase = "playing";
      this.lastAction = null;
    }
    this.touch();
  }

  move(player: PlayerIndex, direction: unknown): void {
    this.expectPhase("playing");
    if (
      typeof direction !== "string"
      || !(direction in DIRECTIONS)
    ) {
      throw new RoomError("请选择上、下、左或右。");
    }
    if (this.game === null) {
      throw new RoomError("对局还没有开始。");
    }
    if (this.game.activePlayer !== player) {
      throw new RoomError("现在还没有轮到你。");
    }

    const result = this.game.move(direction as Direction);
    if (result === "boundary") {
      this.bumpAction("boundary", player);
    } else if (result === "wall") {
      this.bumpAction("wall", player);
    } else if (result === "moved") {
      this.bumpAction("move", player);
    } else if (result === "won") {
      this.bumpAction("win", player);
      this.phase = "finished";
    } else {
      throw new RoomError("当前对局已经结束。");
    }
    this.touch();
  }

  requestRematch(player: PlayerIndex): void {
    this.expectPhase("finished");
    const target = this.requirePlayer(player);
    if (target.rematch) {
      return;
    }
    target.rematch = true;
    this.bumpAction("rematch", player);

    if (this.players.length === 2 && this.players.every((item) => item.rematch)) {
      this.game = null;
      this.phase = "setup";
      this.lastAction = null;
      for (const item of this.players) {
        item.maze = null;
        item.submitted = false;
        item.rematch = false;
      }
    }
    this.touch();
  }

  getState(): PublicRoomState {
    const statuses: [PlayerPublicStatus | null, PlayerPublicStatus | null] = [
      this.publicStatus(0),
      this.publicStatus(1),
    ];
    const game = this.game;
    let mazes: PublicRoomState["mazes"] = null;
    let positions: PublicRoomState["positions"] = null;
    let visitedCells: PublicRoomState["visitedCells"] = null;
    let revealedWalls: PublicRoomState["revealedWalls"] = null;

    if (game !== null) {
      mazes = [
        this.mazeMeta(game.mazes[0]),
        this.mazeMeta(game.mazes[1]),
      ];
      positions = [
        [...game.positions[0]!] as Cell,
        [...game.positions[1]!] as Cell,
      ];
      visitedCells = [
        [...game.visitedCells[0]!],
        [...game.visitedCells[1]!],
      ];
      revealedWalls = [
        this.revealedWallsFor(game, 0),
        this.revealedWallsFor(game, 1),
      ];
    }

    return {
      roomId: this.id,
      phase: this.phase,
      players: statuses,
      activePlayer:
        this.phase === "playing" && game !== null
          ? (game.activePlayer as PlayerIndex)
          : null,
      winner:
        this.phase === "finished" && game !== null
          ? (game.winner as PlayerIndex | null)
          : null,
      mazes,
      positions,
      visitedCells,
      revealedWalls,
      lastAction: this.lastAction === null ? null : { ...this.lastAction },
    };
  }

  private publicStatus(index: PlayerIndex): PlayerPublicStatus | null {
    const player = this.players[index];
    if (player === undefined) {
      return null;
    }
    return {
      connected: player.connected,
      submitted: player.submitted,
      rematch: player.rematch,
    };
  }

  private mazeMeta(maze: Maze): { start: Cell; goal: Cell } {
    return {
      start: [...(maze.start as Cell)] as Cell,
      goal: [...(maze.goal as Cell)] as Cell,
    };
  }

  private revealedWallsFor(game: Game, player: PlayerIndex): Wall[] {
    const target = game.target(player);
    const revealed = game.revealedWalls[player];
    if (revealed === undefined) {
      return [];
    }
    const walls: Wall[] = [];
    for (const key of revealed) {
      const wall = target.walls.get(key);
      if (wall !== undefined) {
        walls.push(wall);
      }
    }
    return walls;
  }

  private requirePlayer(player: PlayerIndex): RoomPlayer {
    const target = this.players[player];
    if (target === undefined) {
      throw new RoomError("房间中没有这位玩家。");
    }
    return target;
  }

  private expectPhase(expected: RoomPhase): void {
    if (this.phase !== expected) {
      throw new RoomError(
        expected === "setup"
          ? "现在还不能布置迷宫。"
          : expected === "playing"
            ? "对局还没有开始，或已经结束。"
            : "当前阶段不能执行这个操作。",
      );
    }
  }

  private parseMaze(submission: unknown): Maze {
    if (typeof submission !== "object" || submission === null) {
      throw new RoomError("迷宫数据无效。");
    }
    const data = submission as {
      start?: unknown;
      goal?: unknown;
      walls?: unknown;
    };
    if (!isCell(data.start) || !isCell(data.goal) || !Array.isArray(data.walls)) {
      throw new RoomError("迷宫数据无效。");
    }
    if (data.walls.length > WALL_LIMIT) {
      throw new RoomError(`最多只能放置 ${WALL_LIMIT} 堵墙。`);
    }
    const maze = new Maze();
    maze.setStart([...data.start] as Cell);
    maze.setGoal([...data.goal] as Cell);
    for (const item of data.walls) {
      if (!isWall(item)) {
        throw new RoomError("迷宫数据无效。");
      }
      maze.toggleWall([...item[0]] as Cell, [...item[1]] as Cell);
    }
    maze.validate();
    return maze;
  }

  private bumpAction(kind: ActionKind, player: PlayerIndex): void {
    this.actionCounter += 1;
    this.lastAction = { kind, player, id: this.actionCounter };
    this.touch();
  }

  private touch(): void {
    this.lastActivityAt = Date.now();
  }
}
