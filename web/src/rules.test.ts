import { describe, expect, it } from "vitest";
import {
  BOARD_SIZE,
  Game,
  Maze,
  WALL_LIMIT,
  cellKey,
  normalizedWall,
  wallKey,
  type Cell,
} from "./rules";

/** 只在第 0～3 行横向放满 20 堵墙，纵向仍全通，起终点必然连通。 */
function makeValidMaze(start: Cell = [0, 0], goal: Cell = [5, 5]): Maze {
  const maze = new Maze();
  maze.setStart(start);
  maze.setGoal(goal);
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      maze.toggleWall([row, col], [row, col + 1]);
    }
  }
  return maze;
}

describe("坐标与墙", () => {
  it("从两侧访问同一条边得到同一条墙", () => {
    const a: Cell = [1, 2];
    const b: Cell = [1, 3];
    expect(normalizedWall(b, a)).toEqual([a, b]);
    expect(wallKey(a, b)).toBe(wallKey(b, a));
    expect(wallKey(a, b)).toBe("1,2|1,3");
  });

  it("拒绝棋盘外的格子和对角线墙", () => {
    const maze = new Maze();
    expect(() => maze.setStart([BOARD_SIZE, 0])).toThrow("起点必须在棋盘内");
    expect(() => maze.toggleWall([0, 0], [1, 1])).toThrow("相邻格子");
    expect(() => maze.toggleWall([5, 5], [5, 6])).toThrow("相邻格子");
    expect(() => maze.toggleWall([0, 0], [1, 0])).not.toThrow();
  });

  it("起点和终点不能重合", () => {
    const maze = new Maze();
    maze.setStart([2, 2]);
    expect(() => maze.setGoal([2, 2])).toThrow("不同的格子");
    maze.setGoal([2, 3]);
    expect(() => maze.setStart([2, 3])).toThrow("不同的格子");
  });

  it("同一堵墙再点一次会拆除，且最多放 20 堵", () => {
    const maze = new Maze();
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 5; col += 1) {
        maze.toggleWall([row, col], [row, col + 1]);
      }
    }
    expect(maze.wallCount).toBe(WALL_LIMIT);
    expect(() => maze.toggleWall([4, 0], [4, 1])).toThrow("已放满 20 堵墙");

    maze.toggleWall([0, 0], [0, 1]);
    expect(maze.wallCount).toBe(WALL_LIMIT - 1);
    expect(maze.hasWall([0, 1], [0, 0])).toBe(false);
    maze.toggleWall([4, 0], [4, 1]);
    expect(maze.wallCount).toBe(WALL_LIMIT);
  });
});

describe("迷宫提交校验", () => {
  it("缺少起点或终点时不能提交", () => {
    const maze = makeValidMaze();
    maze.goal = null;
    expect(() => maze.validate()).toThrow("请设置起点和终点");
  });

  it("墙数不是 20 时不能提交", () => {
    const maze = new Maze();
    maze.setStart([0, 0]);
    maze.setGoal([5, 5]);
    expect(() => maze.validate()).toThrow("请放置 20 堵墙（当前 0 堵）");
  });

  it("起点被围死时不能提交", () => {
    const maze = new Maze();
    maze.setStart([0, 0]);
    maze.setGoal([5, 5]);
    const walls: [Cell, Cell][] = [
      [[0, 0], [0, 1]],
      [[0, 0], [1, 0]],
      [[0, 2], [0, 3]],
      [[0, 3], [0, 4]],
      [[0, 4], [0, 5]],
      [[1, 1], [1, 2]],
      [[1, 2], [1, 3]],
      [[1, 3], [1, 4]],
      [[1, 4], [1, 5]],
      [[2, 1], [2, 2]],
      [[2, 2], [2, 3]],
      [[2, 3], [2, 4]],
      [[2, 4], [2, 5]],
      [[3, 1], [3, 2]],
      [[3, 2], [3, 3]],
      [[3, 3], [3, 4]],
      [[3, 4], [3, 5]],
      [[4, 1], [4, 2]],
      [[4, 2], [4, 3]],
      [[4, 3], [4, 4]],
    ];
    for (const [a, b] of walls) {
      maze.toggleWall(a, b);
    }
    expect(maze.wallCount).toBe(WALL_LIMIT);
    expect(() => maze.validate()).toThrow("没有通路");
  });

  it("放满 20 堵且仍连通时可以提交", () => {
    expect(() => makeValidMaze().validate()).not.toThrow();
  });
});

describe("对弈规则", () => {
  it("初始位置在对方迷宫的起点，且从玩家 1 开始", () => {
    const mazeA = makeValidMaze([0, 0], [5, 5]);
    const mazeB = makeValidMaze([2, 3], [4, 1]);
    const game = new Game([mazeA, mazeB]);

    expect(game.activePlayer).toBe(0);
    expect(game.positions[0]).toEqual([2, 3]);
    expect(game.positions[1]).toEqual([0, 0]);
    expect(game.visitedCells[0]?.has(cellKey([2, 3]))).toBe(true);
    expect(game.visitedCells[1]?.has(cellKey([0, 0]))).toBe(true);
    expect(game.winner).toBeNull();
  });

  it("撞边界不换手，撞墙会翻墙并换手，走通可以继续", () => {
    const maze = makeValidMaze();
    const game = new Game([maze, maze]);

    expect(game.move("up")).toBe("boundary");
    expect(game.activePlayer).toBe(0);
    expect(game.positions[0]).toEqual([0, 0]);

    expect(game.move("right")).toBe("wall");
    expect(game.activePlayer).toBe(1);
    expect(game.positions[0]).toEqual([0, 0]);
    expect(game.revealedWalls[0]?.has(wallKey([0, 0], [0, 1]))).toBe(true);
    expect(game.revealedWalls[1]?.size).toBe(0);

    // 玩家 2 也向右撞墙，再换回玩家 1。
    expect(game.move("right")).toBe("wall");
    expect(game.activePlayer).toBe(0);

    // 向下没有墙，玩家 1 继续行动。
    expect(game.move("down")).toBe("moved");
    expect(game.activePlayer).toBe(0);
    expect(game.positions[0]).toEqual([1, 0]);
    expect(game.visitedCells[0]?.has(cellKey([1, 0]))).toBe(true);
  });

  it("到达对方终点即获胜，之后不能继续行动", () => {
    const maze = makeValidMaze([4, 4], [5, 5]);
    const game = new Game([maze, maze]);

    expect(game.move("right")).toBe("moved");
    expect(game.activePlayer).toBe(0);
    expect(game.move("down")).toBe("won");
    expect(game.winner).toBe(0);
    expect(game.positions[0]).toEqual([5, 5]);
    expect(game.move("left")).toBe("finished");
  });

  it("只接受两张迷宫", () => {
    const maze = makeValidMaze();
    expect(() => new Game([maze])).toThrow("两位玩家");
    expect(() => new Game([])).toThrow("两位玩家");
  });
});
