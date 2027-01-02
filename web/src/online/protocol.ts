import type { Cell, Direction, Wall } from "../rules";

export type PlayerIndex = 0 | 1;

export type RoomPhase = "waiting" | "setup" | "playing" | "finished";

export type ActionKind =
  | "move"
  | "wall"
  | "boundary"
  | "win"
  | "ready"
  | "rematch";

export interface PlayerPublicStatus {
  connected: boolean;
  submitted: boolean;
  rematch: boolean;
}

export interface LastAction {
  kind: ActionKind;
  player: PlayerIndex;
  id: number;
}

export interface MazeMeta {
  start: Cell;
  goal: Cell;
}

export interface MazeSubmission {
  start: Cell;
  goal: Cell;
  walls: Wall[];
}

export interface PublicRoomState {
  roomId: string;
  phase: RoomPhase;
  players: [PlayerPublicStatus | null, PlayerPublicStatus | null];
  activePlayer: PlayerIndex | null;
  winner: PlayerIndex | null;
  mazes: [MazeMeta, MazeMeta] | null;
  positions: [Cell, Cell] | null;
  visitedCells: [string[], string[]] | null;
  revealedWalls: [Wall[], Wall[]] | null;
  lastAction: LastAction | null;
}

export type ClientMessage =
  | { type: "create" }
  | { type: "join"; roomId: string; token?: string }
  | { type: "submit"; maze: MazeSubmission }
  | { type: "move"; direction: Direction }
  | { type: "rematch" }
  | { type: "leave" }
  | { type: "ping" };

export type ServerMessage =
  | {
      type: "joined";
      roomId: string;
      player: PlayerIndex;
      token: string;
      state: PublicRoomState;
    }
  | { type: "state"; state: PublicRoomState }
  | { type: "error"; message: string }
  | { type: "closed"; message: string }
  | { type: "pong" };
