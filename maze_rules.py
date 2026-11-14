"""迷宫棋的规则。棋盘坐标按（行，列）排列，从 0 开始。"""

from dataclasses import dataclass, field
from typing import Literal, Sequence


BOARD_SIZE = 6
WALL_LIMIT = 20

Cell = tuple[int, int]
Wall = tuple[Cell, Cell]
MoveResult = Literal["boundary", "wall", "moved", "won", "finished"]

DIRECTIONS = {
    "up": (-1, 0),
    "down": (1, 0),
    "left": (0, -1),
    "right": (0, 1),
}


def normalized_wall(a: Cell, b: Cell) -> Wall:
    """从任一侧访问同一条格子边时，得到相同的墙。"""
    return (a, b) if a < b else (b, a)


def _inside_board(cell: Cell) -> bool:
    row, column = cell
    return 0 <= row < BOARD_SIZE and 0 <= column < BOARD_SIZE


def _valid_wall(a: Cell, b: Cell) -> bool:
    distance = abs(a[0] - b[0]) + abs(a[1] - b[1])
    return _inside_board(a) and _inside_board(b) and distance == 1


@dataclass
class Maze:
    start: Cell | None = None
    goal: Cell | None = None
    walls: set[Wall] = field(default_factory=set)

    def set_start(self, cell: Cell) -> None:
        if not _inside_board(cell):
            raise ValueError("起点必须在棋盘内。")
        if cell == self.goal:
            raise ValueError("起点和终点必须放在不同的格子。")
        self.start = cell

    def set_goal(self, cell: Cell) -> None:
        if not _inside_board(cell):
            raise ValueError("终点必须在棋盘内。")
        if cell == self.start:
            raise ValueError("起点和终点必须放在不同的格子。")
        self.goal = cell

    def toggle_wall(self, a: Cell, b: Cell) -> None:
        if not _valid_wall(a, b):
            raise ValueError("墙必须放在棋盘内两个相邻格子之间。")
        wall = normalized_wall(a, b)
        if wall in self.walls:
            self.walls.remove(wall)
        elif len(self.walls) < WALL_LIMIT:
            self.walls.add(wall)
        else:
            raise ValueError(f"已放满 {WALL_LIMIT} 堵墙。可以点击已有的墙移除它。")

    def validate(self) -> None:
        """提交前检查端点、墙数和起终点之间的连通性。"""
        if self.start is None or self.goal is None:
            raise ValueError("请设置起点和终点。")
        if not _inside_board(self.start) or not _inside_board(self.goal):
            raise ValueError("起点和终点必须在棋盘内。")
        if self.start == self.goal:
            raise ValueError("起点和终点必须放在不同的格子。")
        if len(self.walls) != WALL_LIMIT:
            raise ValueError(f"请放置 {WALL_LIMIT} 堵墙（当前 {len(self.walls)} 堵）。")
        if any(not _valid_wall(a, b) or a >= b for a, b in self.walls):
            raise ValueError("每堵墙必须对应棋盘内一条有效的格子边。")

        # 沿开放的格子边搜索，每个格子最多访问一次。
        pending = [self.start]
        visited = {self.start}
        while pending:
            cell = pending.pop()
            if cell == self.goal:
                return
            for delta_row, delta_column in DIRECTIONS.values():
                neighbor = (cell[0] + delta_row, cell[1] + delta_column)
                if not _inside_board(neighbor) or neighbor in visited:
                    continue
                if normalized_wall(cell, neighbor) not in self.walls:
                    visited.add(neighbor)
                    pending.append(neighbor)
        raise ValueError("起点和终点之间没有通路，请调整墙的位置。")


class Game:
    def __init__(self, mazes: Sequence[Maze]) -> None:
        if len(mazes) != 2:
            raise ValueError("对弈需要两位玩家各提交一张迷宫。")
        self.mazes = (mazes[0], mazes[1])
        for maze in self.mazes:
            maze.validate()

        self.active_player = 0
        self.winner: int | None = None
        self.positions: list[Cell] = []
        self.revealed_walls: list[set[Wall]] = [set(), set()]
        self.visited_cells: list[set[Cell]] = []
        # 棋子位置、已撞到的墙和走过的格子均按走迷宫的玩家编号记录。
        for player in range(2):
            start = self.target(player).start
            assert start is not None  # 迷宫已通过提交检查。
            self.positions.append(start)
            self.visited_cells.append({start})

    def target(self, player: int) -> Maze:
        return self.mazes[1 - player]

    def move(self, direction: str) -> MoveResult:
        if self.winner is not None:
            return "finished"
        if direction not in DIRECTIONS:
            raise ValueError("请选择上、下、左或右。")

        player = self.active_player
        maze = self.target(player)
        current = self.positions[player]
        delta_row, delta_column = DIRECTIONS[direction]
        destination = (current[0] + delta_row, current[1] + delta_column)
        if not _inside_board(destination):
            return "boundary"

        wall = normalized_wall(current, destination)
        if wall in maze.walls:
            self.revealed_walls[player].add(wall)
            self.active_player = 1 - player
            return "wall"

        self.positions[player] = destination
        self.visited_cells[player].add(destination)
        if destination == maze.goal:
            self.winner = player
            return "won"
        return "moved"
