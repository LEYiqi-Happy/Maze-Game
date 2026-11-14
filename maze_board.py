"""Tkinter 棋盘绘制和鼠标坐标转换。"""

from __future__ import annotations

import tkinter as tk
from collections.abc import Callable

from maze_rules import BOARD_SIZE, Cell, Maze, Wall


PANEL_COLOR = "#172f28"
START_COLOR = "#8ce6cd"
GOAL_COLOR = "#cdbdff"
WALL_COLOR = "#ffc47a"
PIECE_COLOR = "#d0f274"
VISITED_COLOR = "#407d91"


class BoardCanvas(tk.Canvas):
    """绘制棋盘，把鼠标操作转交给界面控制器。"""

    def __init__(
        self,
        master: tk.Misc,
        *,
        size: int = 400,
        on_cell: Callable[[Cell], None] | None = None,
        on_wall: Callable[[Cell, Cell], None] | None = None,
    ) -> None:
        super().__init__(
            master, width=size, height=size, bg=PANEL_COLOR, highlightthickness=0
        )
        self._margin = max(19, round(size * 0.066))
        self._edge = size - self._margin
        self._step = (self._edge - self._margin) / BOARD_SIZE
        self._on_cell = on_cell
        self._on_wall = on_wall
        self._setup = False
        self._edit_mode = "wall"
        self._visible_walls: set[Wall] = set()
        self.bind("<Button-1>", self._handle_click)
        self.bind("<Motion>", self._preview)
        self.bind("<Leave>", self._clear_preview)

    def set_edit_mode(self, mode: str) -> None:
        self._edit_mode = mode
        self._clear_preview()

    def draw(
        self,
        maze: Maze,
        *,
        setup: bool = False,
        visible_walls: set[Wall] | None = None,
        visited_cells: set[Cell] | None = None,
        position: Cell | None = None,
        active: bool = False,
    ) -> None:
        self.delete("all")
        self.configure(cursor="")
        self._setup = setup
        # 对弈时只绘制传入的已发现墙，避免意外显示完整迷宫。
        self._visible_walls = maze.walls if setup else (visible_walls or set())

        for index in range(BOARD_SIZE):
            tick = self._margin + (index + 0.5) * self._step
            self.create_text(tick, self._margin * 0.52, text=chr(65 + index),
                             fill="#a6c7b7", font=("Segoe UI", 9))
            self.create_text(self._margin * 0.52, tick, text=str(index + 1),
                             fill="#a6c7b7", font=("Segoe UI", 9))
        for row in range(BOARD_SIZE):
            for col in range(BOARD_SIZE):
                cell = (row, col)
                fill = "#213e34" if (row + col) % 2 else "#27473b"
                if visited_cells is not None and cell in visited_cells:
                    fill = VISITED_COLOR
                elif cell == maze.start:
                    fill = "#2e5348"
                elif cell == maze.goal:
                    fill = "#41405b"
                self.create_rectangle(*self._cell_rect(cell), fill=fill, outline="")

        for index in range(1, BOARD_SIZE):
            line = self._margin + index * self._step
            self.create_line(line, self._margin, line, self._edge, fill="#547468")
            self.create_line(self._margin, line, self._edge, line, fill="#547468")
        self.create_rectangle(
            self._margin, self._margin, self._edge, self._edge,
            outline="#a1d9a8" if active else "#718f81", width=2,
        )

        if maze.start is not None:
            self._draw_marker(maze.start, "起", START_COLOR, maze.start == position)
        if maze.goal is not None:
            self._draw_marker(maze.goal, "终", GOAL_COLOR, maze.goal == position)
        if position is not None:
            self._draw_piece(position, active, position in (maze.start, maze.goal))
        for wall in sorted(self._visible_walls):
            coords = self._wall_line(wall)
            self.create_line(*coords, fill="#1f2118", width=9, capstyle=tk.ROUND)
            self.create_line(*coords, fill=WALL_COLOR, width=5, capstyle=tk.ROUND)

    def _cell_rect(self, cell: Cell) -> tuple[float, float, float, float]:
        row, col = cell
        x = self._margin + col * self._step
        y = self._margin + row * self._step
        return x, y, x + self._step, y + self._step

    def _wall_line(self, wall: Wall) -> tuple[float, float, float, float]:
        first, second = wall
        x1, y1, x2, y2 = self._cell_rect(first)
        if first[0] == second[0]:
            return x2, y1 + 2, x2, y2 - 2
        return x1 + 2, y2, x2 - 2, y2

    def _draw_marker(self, cell: Cell, label: str, color: str, occupied: bool) -> None:
        x1, y1, x2, y2 = self._cell_rect(cell)
        if occupied:
            # 棋子进入起点或终点时，标记移到左上角。
            x = x1 + self._step * 0.24
            y = y1 + self._step * 0.24
            radius = self._step * 0.17
            font_size = max(8, round(self._step * 0.17))
        else:
            x = (x1 + x2) / 2
            y = (y1 + y2) / 2
            radius = self._step * 0.30
            font_size = max(10, round(self._step * 0.22))
        self.create_oval(
            x - radius, y - radius, x + radius, y + radius,
            fill=color, outline="",
        )
        self.create_text(
            x, y, text=label, fill="#172f28", font=("Microsoft YaHei UI", font_size, "bold")
        )

    def _draw_piece(self, cell: Cell, active: bool, shares_cell: bool) -> None:
        x1, y1, x2, y2 = self._cell_rect(cell)
        offset = self._step * 0.10 if shares_cell else 0
        x = (x1 + x2) / 2 + offset
        y = (y1 + y2) / 2 + offset
        radius = self._step * 0.24
        if active:
            halo = radius + 3
            self.create_oval(
                x - halo, y - halo, x + halo, y + halo, outline=PIECE_COLOR, width=1
            )
        self.create_oval(
            x - radius, y - radius, x + radius, y + radius,
            fill=PIECE_COLOR, outline="#172f28", width=2,
        )
        dot = radius * 0.30
        self.create_oval(x - dot, y - dot, x + dot, y + dot, fill="#203b31", outline="")

    def _cell_at(self, x: int, y: int) -> Cell | None:
        if self._margin <= x < self._edge and self._margin <= y < self._edge:
            return int((y - self._margin) / self._step), int((x - self._margin) / self._step)
        return None

    def _wall_at(self, x: int, y: int) -> Wall | None:
        cell = self._cell_at(x, y)
        if cell is None:
            return None
        row, col = cell
        grid_x = (x - self._margin) / self._step
        grid_y = (y - self._margin) / self._step
        column_line = round(grid_x)
        row_line = round(grid_y)
        distance_x = abs(grid_x - column_line) * self._step
        distance_y = abs(grid_y - row_line) * self._step
        tolerance = min(10, self._step * 0.24)
        vertical = 0 < column_line < BOARD_SIZE and distance_x <= tolerance
        horizontal = 0 < row_line < BOARD_SIZE and distance_y <= tolerance
        # 交点附近优先选最近的一条边，距离几乎相同时等待更明确的指向。
        if vertical and horizontal and abs(distance_x - distance_y) <= 2:
            return None
        if vertical and (not horizontal or distance_x < distance_y):
            return (row, column_line - 1), (row, column_line)
        if horizontal:
            return (row_line - 1, col), (row_line, col)
        return None

    def _handle_click(self, event: tk.Event) -> None:
        if self._setup and self._edit_mode == "wall":
            wall = self._wall_at(event.x, event.y)
            if wall is not None and self._on_wall is not None:
                self._on_wall(*wall)
            return
        cell = self._cell_at(event.x, event.y)
        if cell is not None and self._on_cell is not None:
            self._on_cell(cell)

    def _clear_preview(self, _event: tk.Event | None = None) -> None:
        self.delete("preview")
        self.configure(cursor="")

    def _preview(self, event: tk.Event) -> None:
        self.delete("preview")
        cursor = ""
        if self._setup and self._edit_mode == "wall":
            wall = self._wall_at(event.x, event.y)
            if wall is not None:
                cursor = "hand2"
                color = "#fff5dd" if wall in self._visible_walls else WALL_COLOR
                self.create_line(
                    *self._wall_line(wall), fill=color, width=3, dash=(4, 3), tags="preview"
                )
        elif self._on_cell is not None:
            cell = self._cell_at(event.x, event.y)
            if cell is not None and self._setup:
                x1, y1, x2, y2 = self._cell_rect(cell)
                cursor = "hand2"
                self.create_rectangle(
                    x1 + 3, y1 + 3, x2 - 3, y2 - 3,
                    outline=START_COLOR if self._edit_mode == "start" else GOAL_COLOR,
                    width=2, tags="preview",
                )
        self.configure(cursor=cursor)
