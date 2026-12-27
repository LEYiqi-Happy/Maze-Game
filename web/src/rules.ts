/**
 * 迷宫棋的规则。棋盘坐标按（行，列）排列，从 0 开始。
 * 这份规则从 Python 版 maze_rules.py 迁移而来，界面和联机层都只依赖这里。
 */

export const BOARD_SIZE = 6;
export const WALL_LIMIT = 20;

export type Cell = [row: number, col: number];
export type Wall = [Cell, Cell];
export type Direction = "up" | "down" | "left" | "right";
export type MoveResult = "boundary" | "wall" | "moved" | "won" | "finished";

export const DIRECTIONS: Record<Direction, Cell> = {
  up: [-1, 0],
  down: [1, 0],
  left: [0, -1],
  right: [0, 1],
};

export function cellKey(cell: Cell): string {
  return `${cell[0]},${cell[1]}`;
}

export function sameCell(a: Cell, b: Cell): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

export function insideBoard(cell: Cell): boolean {
  const [row, column] = cell;
  return row >= 0 && row < BOARD_SIZE && column >= 0 && column < BOARD_SIZE;
}

export function normalizedWall(a: Cell, b: Cell): Wall {
  const firstComesFirst =
    a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  return firstComesFirst ? [a, b] : [b, a];
}

/** 无论从哪一侧访问同一条格子边，都得到同一个墙 key。 */
export function wallKey(a: Cell, b: Cell): string {
  const [first, second] = normalizedWall(a, b);
  return `${cellKey(first)}|${cellKey(second)}`;
}

function isValidWall(a: Cell, b: Cell): boolean {
  const distance = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
  return insideBoard(a) && insideBoard(b) && distance === 1;
}

export class Maze {
  start: Cell | null = null;
  goal: Cell | null = null;
  private readonly _walls = new Map<string, Wall>();

  get walls(): ReadonlyMap<string, Wall> {
    return this._walls;
  }

  get wallCount(): number {
    return this._walls.size;
  }

  setStart(cell: Cell): void {
    if (!insideBoard(cell)) {
      throw new Error("起点必须在棋盘内。");
    }
    if (this.goal !== null && sameCell(cell, this.goal)) {
      throw new Error("起点和终点必须放在不同的格子。");
    }
    this.start = cell;
  }

  setGoal(cell: Cell): void {
    if (!insideBoard(cell)) {
      throw new Error("终点必须在棋盘内。");
    }
    if (this.start !== null && sameCell(cell, this.start)) {
      throw new Error("起点和终点必须放在不同的格子。");
    }
    this.goal = cell;
  }

  toggleWall(a: Cell, b: Cell): void {
    if (!isValidWall(a, b)) {
      throw new Error("墙必须放在棋盘内两个相邻格子之间。");
    }
    const key = wallKey(a, b);
    if (this._walls.has(key)) {
      this._walls.delete(key);
    } else if (this._walls.size < WALL_LIMIT) {
      this._walls.set(key, normalizedWall(a, b));
    } else {
      throw new Error(`已放满 ${WALL_LIMIT} 堵墙。可以点击已有的墙移除它。`);
    }
  }

  hasWall(a: Cell, b: Cell): boolean {
    return this._walls.has(wallKey(a, b));
  }

  /** 提交前检查端点、墙数和起终点之间的连通性。 */
  validate(): void {
    const { start, goal } = this;
    if (start === null || goal === null) {
      throw new Error("请设置起点和终点。");
    }
    if (!insideBoard(start) || !insideBoard(goal)) {
      throw new Error("起点和终点必须在棋盘内。");
    }
    if (sameCell(start, goal)) {
      throw new Error("起点和终点必须放在不同的格子。");
    }
    if (this._walls.size !== WALL_LIMIT) {
      throw new Error(`请放置 ${WALL_LIMIT} 堵墙（当前 ${this._walls.size} 堵）。`);
    }
    for (const [first, second] of this._walls.values()) {
      if (!isValidWall(first, second)) {
        throw new Error("每堵墙必须对应棋盘内一条有效的格子边。");
      }
    }

    // 沿开放的格子边搜索，每个格子最多访问一次。
    const pending: Cell[] = [start];
    const visited = new Set<string>([cellKey(start)]);
    while (pending.length > 0) {
      const cell = pending.pop() as Cell;
      if (sameCell(cell, goal)) {
        return;
      }
      for (const [deltaRow, deltaColumn] of Object.values(DIRECTIONS)) {
        const neighbor: Cell = [cell[0] + deltaRow, cell[1] + deltaColumn];
        if (!insideBoard(neighbor) || visited.has(cellKey(neighbor))) {
          continue;
        }
        if (!this.hasWall(cell, neighbor)) {
          visited.add(cellKey(neighbor));
          pending.push(neighbor);
        }
      }
    }
    throw new Error("起点和终点之间没有通路，请调整墙的位置。");
  }
}

export class Game {
  readonly mazes: readonly [Maze, Maze];
  activePlayer = 0;
  winner: number | null = null;
  readonly positions: Cell[] = [];
  readonly revealedWalls: Set<string>[] = [new Set<string>(), new Set<string>()];
  readonly visitedCells: Set<string>[] = [];

  constructor(mazes: readonly Maze[]) {
    if (mazes.length !== 2) {
      throw new Error("对弈需要两位玩家各提交一张迷宫。");
    }
    this.mazes = [mazes[0] as Maze, mazes[1] as Maze];
    for (const maze of this.mazes) {
      maze.validate();
    }

    // 棋子位置、已撞到的墙和走过的格子均按走迷宫的玩家编号记录。
    for (let player = 0; player < 2; player += 1) {
      const start = this.target(player).start as Cell;
      this.positions.push(start);
      this.visitedCells.push(new Set([cellKey(start)]));
    }
  }

  target(player: number): Maze {
    return this.mazes[1 - player] as Maze;
  }

  move(direction: Direction): MoveResult {
    if (this.winner !== null) {
      return "finished";
    }
    if (!(direction in DIRECTIONS)) {
      throw new Error("请选择上、下、左或右。");
    }

    const player = this.activePlayer;
    const maze = this.target(player);
    const current = this.positions[player] as Cell;
    const [deltaRow, deltaColumn] = DIRECTIONS[direction];
    const destination: Cell = [current[0] + deltaRow, current[1] + deltaColumn];
    if (!insideBoard(destination)) {
      return "boundary";
    }

    if (maze.hasWall(current, destination)) {
      this.revealedWalls[player]?.add(wallKey(current, destination));
      this.activePlayer = 1 - player;
      return "wall";
    }

    this.positions[player] = destination;
    this.visitedCells[player]?.add(cellKey(destination));
    if (this.goalReached(maze, destination)) {
      this.winner = player;
      return "won";
    }
    return "moved";
  }

  private goalReached(maze: Maze, cell: Cell): boolean {
    return maze.goal !== null && sameCell(cell, maze.goal);
  }
}
