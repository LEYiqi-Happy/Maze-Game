"""《迷宫棋》的窗口入口。运行 python main.py 开始游戏。"""

from __future__ import annotations

import tkinter as tk
from tkinter import messagebox

from maze_board import (
    GOAL_COLOR, PIECE_COLOR, START_COLOR, VISITED_COLOR, WALL_COLOR, BoardCanvas,
)
from maze_rules import DIRECTIONS, WALL_LIMIT, Cell, Game, Maze


BACKGROUND = "#10241f"
PANEL = "#172f28"
BORDER = "#36534a"
TEXT = "#f1f6e9"
MUTED = "#b6cbbf"
ACCENT = PIECE_COLOR
WARNING = WALL_COLOR
FONT = "Microsoft YaHei UI"

EDIT_TOOLS = (("wall", "画墙"), ("start", "起点"), ("goal", "终点"))
EDIT_HINTS = {
    "wall": "点格子之间的边线来添加墙。再点一次可拆除。",
    "start": "点一个格子，把它设为起点。",
    "goal": "点一个格子，把它设为终点。",
}
KEY_DIRECTIONS = {"w": "up", "s": "down", "a": "left", "d": "right"}


class MazeChessApp:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        width = min(1040, root.winfo_screenwidth() - 56)
        height = min(740, root.winfo_screenheight() - 80)
        self.setup_board_size = min(425, height - 195, width - 345)
        self.play_board_size = min(395, height - 263, (width - 116) // 2)
        root.title("迷宫棋")
        root.geometry(f"{width}x{height}")
        root.configure(bg=BACKGROUND)

        page = tk.Frame(root, bg=BACKGROUND)
        page.pack(fill="both", expand=True, padx=28, pady=18)
        self.page = page
        header = tk.Frame(page, bg=BACKGROUND)
        header.pack(fill="x")
        title = tk.Frame(header, bg=BACKGROUND)
        title.pack(side="left")
        self._label(title, "迷宫棋", bg=BACKGROUND, size=24, bold=True).pack(anchor="w")
        self.stage_label = self._label(title, "", bg=BACKGROUND, fg=MUTED, size=10)
        self.stage_label.pack(anchor="w", pady=(3, 0))
        self.restart_button = self._button(header, "重新开始", self._restart)
        self.restart_button.pack(side="right", anchor="n", pady=(5, 0))

        self.body = tk.Frame(page, bg=BACKGROUND)
        self.body.pack(fill="both", expand=True, pady=(15, 0))
        self.pressed_keys: set[str] = set()
        root.bind("<KeyPress>", self._on_key)
        root.bind("<KeyRelease>", self._release_key)
        root.bind("<FocusOut>", self._clear_keys)
        self._new_game()

    @staticmethod
    def _label(parent, text: str, *, bg=PANEL, fg=TEXT, size=11, bold=False, **options):
        return tk.Label(
            parent, text=text, bg=bg, fg=fg, font=(FONT, size, "bold" if bold else "normal"),
            anchor="w", justify="left", **options,
        )

    @staticmethod
    def _button(parent, text: str, command, *, primary=False):
        return tk.Button(
            parent, text=text, command=command, font=(FONT, 10, "bold"), cursor="hand2",
            bg=ACCENT if primary else BORDER, fg=BACKGROUND if primary else TEXT,
            activebackground="#b8dc65" if primary else "#47675b",
            activeforeground=BACKGROUND if primary else TEXT, relief="flat", bd=0,
            highlightthickness=1, highlightcolor=ACCENT, highlightbackground=PANEL,
            padx=13, pady=7,
        )

    @staticmethod
    def _card(parent):
        return tk.Frame(parent, bg=PANEL, highlightbackground=BORDER, highlightthickness=1)

    def _set_stage(self, subtitle: str) -> None:
        for child in self.body.winfo_children():
            child.destroy()
        self.stage_label.configure(text=subtitle)

    def _fit_stage(self) -> None:
        # 窗口缩小时，仍要留出当前阶段的棋盘和操作按钮所需的空间。
        self.root.update_idletasks()
        self.root.minsize(self.page.winfo_reqwidth() + 56, self.page.winfo_reqheight() + 36)

    def _new_game(self) -> None:
        self.mazes = [Maze(), Maze()]
        self.game: Game | None = None
        self.pressed_keys.clear()
        self.restart_button.configure(text="重新开始")
        self._show_setup(0)

    def _restart(self) -> None:
        if self.game is not None and self.game.winner is not None:
            self._new_game()
        elif messagebox.askyesno("重新开始", "确定要清空两张迷宫，重新布置吗？", parent=self.root):
            self._new_game()

    def _show_setup(self, player: int) -> None:
        self._set_stage("阶段一 · 布置迷宫")
        self.setup_player = player
        self.edit_mode = "wall"
        layout = tk.Frame(self.body, bg=BACKGROUND)
        layout.pack(expand=True)

        board_card = self._card(layout)
        board_card.pack(side="left", anchor="n")
        self._label(board_card, f"玩家 {player + 1} 的迷宫", size=14, bold=True).pack(
            anchor="w", padx=17, pady=(12, 0)
        )
        self.editor_board = BoardCanvas(
            board_card, size=self.setup_board_size,
            on_cell=self._edit_cell, on_wall=self._edit_wall,
        )
        self.editor_board.pack(padx=10, pady=(2, 8))

        controls = self._card(layout)
        controls.pack(side="left", anchor="n", padx=(16, 0), ipadx=14, ipady=12)
        self._label(controls, "布置工具", size=14, bold=True).pack(anchor="w", padx=6, pady=(9, 4))
        self._label(controls, "布置期间请让另一位玩家回避。", fg=MUTED, size=10).pack(
            anchor="w", padx=6, pady=(0, 10)
        )
        toolbar = tk.Frame(controls, bg=PANEL)
        toolbar.pack(fill="x", padx=6)
        self.edit_buttons = {}
        for mode, caption in EDIT_TOOLS:
            button = self._button(toolbar, caption, lambda value=mode: self._set_edit_mode(value))
            button.pack(side="left", padx=(0, 4))
            self.edit_buttons[mode] = button

        self.edit_hint = self._label(controls, "", fg=MUTED, size=10, wraplength=230)
        self.edit_hint.pack(fill="x", padx=6, pady=(8, 10))
        tk.Frame(controls, bg=BORDER, height=1).pack(fill="x", padx=6, pady=(1, 8))
        self.wall_count = self._label(controls, "", size=13, bold=True)
        self.wall_count.pack(fill="x", padx=6, pady=(0, 4))
        self.endpoint_status = self._label(controls, "", fg=MUTED, size=10)
        self.endpoint_status.pack(fill="x", padx=6)
        self._label(
            controls, "放满墙后，起点和终点之间要留有通路。",
            fg=MUTED, size=10, wraplength=230,
        ).pack(fill="x", padx=6, pady=(6, 0))
        self.edit_error = self._label(controls, "", fg=WARNING, size=10, wraplength=230)
        self.edit_error.pack(fill="x", padx=6, pady=(4, 3))
        self._button(controls, "完成布置", self._finish_setup, primary=True).pack(
            fill="x", padx=6, pady=(0, 3)
        )

        self._set_edit_mode("wall")
        self._refresh_editor()
        self._fit_stage()

    def _set_edit_mode(self, mode: str) -> None:
        self.edit_mode = mode
        self.editor_board.set_edit_mode(mode)
        self.edit_hint.configure(text=EDIT_HINTS[mode])
        self.edit_error.configure(text="")
        for name, button in self.edit_buttons.items():
            selected = name == mode
            button.configure(
                bg=ACCENT if selected else BORDER, fg=BACKGROUND if selected else TEXT,
                activebackground="#b8dc65" if selected else "#47675b",
                activeforeground=BACKGROUND if selected else TEXT,
            )

    def _refresh_editor(self) -> None:
        maze = self.mazes[self.setup_player]
        self.editor_board.draw(maze, setup=True)
        self.wall_count.configure(text=f"墙数  {len(maze.walls)} / {WALL_LIMIT}")
        start_status = "已设" if maze.start is not None else "待设"
        goal_status = "已设" if maze.goal is not None else "待设"
        self.endpoint_status.configure(text=f"起点 {start_status}   ·   终点 {goal_status}")

    def _edit_cell(self, cell: Cell) -> None:
        if self.edit_mode == "wall":
            return
        maze = self.mazes[self.setup_player]
        setter = maze.set_start if self.edit_mode == "start" else maze.set_goal
        self._apply_edit(setter, cell)

    def _edit_wall(self, a: Cell, b: Cell) -> None:
        if self.edit_mode == "wall":
            self._apply_edit(self.mazes[self.setup_player].toggle_wall, a, b)

    def _apply_edit(self, action, *args) -> None:
        try:
            action(*args)
        except ValueError as error:
            self.edit_error.configure(text=str(error))
            return
        self.edit_error.configure(text="")
        self._refresh_editor()

    def _finish_setup(self) -> None:
        try:
            self.mazes[self.setup_player].validate()
        except ValueError as error:
            self.edit_error.configure(text=str(error))
            return
        if self.setup_player == 0:
            self._show_handoff()
        else:
            self._show_match()

    def _show_handoff(self) -> None:
        # 销毁上一位的棋盘后再交接，防止下一位看到已布置的墙。
        self._set_stage("阶段一 · 交接棋盘")
        card = self._card(self.body)
        card.pack(expand=True, ipadx=24, ipady=18)
        self._label(card, "轮到玩家 2 布置", size=20, bold=True).pack(anchor="w", padx=12, pady=(8, 8))
        self._label(card, "请把电脑交给玩家 2。", fg=MUTED).pack(anchor="w", padx=12)
        self._button(card, "玩家 2 开始布置", lambda: self._show_setup(1), primary=True).pack(
            anchor="w", padx=12, pady=(17, 8)
        )
        self._fit_stage()

    def _show_match(self) -> None:
        self._set_stage("阶段二 · 闯对方的迷宫")
        self.game = Game(self.mazes)
        boards = tk.Frame(self.body, bg=BACKGROUND)
        boards.pack(expand=True)
        self.play_cards = []
        self.play_badges = []
        self.play_boards = []
        for player in range(2):
            card = self._card(boards)
            card.pack(side="left", padx=6)
            self.play_cards.append(card)
            header = tk.Frame(card, bg=PANEL)
            header.pack(fill="x", padx=13, pady=(10, 2))
            self._label(header, f"玩家 {player + 1}", size=13, bold=True).pack(side="left")
            badge = self._label(header, "", fg=MUTED, size=10)
            badge.pack(side="right")
            self.play_badges.append(badge)
            self._label(card, f"正在走玩家 {2 - player} 的迷宫", fg=MUTED, size=9).pack(
                anchor="w", padx=13
            )
            board = BoardCanvas(
                card, size=self.play_board_size,
                on_cell=lambda cell, index=player: self._click_move(index, cell),
            )
            board.pack(padx=7, pady=(0, 5))
            self.play_boards.append(board)

        footer = self._card(self.body)
        footer.pack(fill="x", pady=(9, 0))
        self.play_status = self._label(footer, "", fg=ACCENT, size=12, bold=True)
        self.play_status.pack(fill="x", padx=13, pady=(7, 1))
        details = tk.Frame(footer, bg=PANEL)
        details.pack(fill="x", padx=13, pady=(0, 7))
        self._label(details, "方向键、WASD，或点击相邻格子", fg=MUTED, size=9).pack(side="left")
        legend = tk.Frame(details, bg=PANEL)
        legend.pack(side="right")
        for color, label in (
            (START_COLOR, "起点"), (GOAL_COLOR, "终点"),
            (WALL_COLOR, "已撞到的墙"), (PIECE_COLOR, "棋子"), (VISITED_COLOR, "走过的格子"),
        ):
            item = tk.Frame(legend, bg=PANEL)
            item.pack(side="left", padx=(8, 0))
            tk.Frame(item, bg=color, width=7, height=7).pack(side="left", padx=(0, 3))
            self._label(item, label, fg=MUTED, size=9).pack(side="left")
        self._refresh_match("玩家 1 先走。撞墙会换手，走通可以继续。")
        self._fit_stage()
        self.root.focus_set()

    def _refresh_match(self, message: str) -> None:
        game = self.game
        assert game is not None
        for player, board in enumerate(self.play_boards):
            active = game.winner is None and game.active_player == player
            won = game.winner == player
            self.play_cards[player].configure(highlightbackground=ACCENT if active or won else BORDER)
            badge = "获胜" if won else "行动中" if active else "等待" if game.winner is None else "已结束"
            self.play_badges[player].configure(text=badge, fg=ACCENT if active or won else MUTED)
            # 对弈只把这个玩家已撞到的墙交给画板显示。
            board.draw(
                game.target(player), visible_walls=game.revealed_walls[player],
                visited_cells=game.visited_cells[player], position=game.positions[player], active=active,
            )
        self.play_status.configure(text=message)
        if game.winner is not None:
            self.restart_button.configure(text="再玩一局")

    def _on_key(self, event: tk.Event) -> str | None:
        if self.game is None:
            return None
        key = event.keysym.lower()
        direction = KEY_DIRECTIONS.get(key, key)
        if direction in DIRECTIONS:
            # 长按产生的重复按键不能在撞墙换手后替下一位玩家移动。
            if key not in self.pressed_keys:
                self.pressed_keys.add(key)
                self._move(direction)
            return "break"
        return None

    def _release_key(self, event: tk.Event) -> None:
        self.pressed_keys.discard(event.keysym.lower())

    def _clear_keys(self, _event: tk.Event) -> None:
        self.pressed_keys.clear()

    def _click_move(self, player: int, cell: Cell) -> None:
        game = self.game
        if game is None or game.winner is not None:
            return
        if player != game.active_player:
            self.play_status.configure(text=f"现在轮到玩家 {game.active_player + 1}，请操作对应的棋盘。")
            return
        row, col = game.positions[player]
        step = (cell[0] - row, cell[1] - col)
        for direction, offset in DIRECTIONS.items():
            if step == offset:
                self._move(direction)
                return
        if step != (0, 0):
            self.play_status.configure(text="每次只能走到棋子上下左右相邻的格子。")

    def _move(self, direction: str) -> None:
        game = self.game
        if game is None or game.winner is not None:
            return
        player = game.active_player + 1
        result = game.move(direction)
        if result == "boundary":
            self.play_status.configure(text=f"已到棋盘边界，仍由玩家 {player} 行动。")
            return
        if result == "wall":
            message = f"玩家 {player} 撞墙，轮到玩家 {game.active_player + 1}。"
        elif result == "won":
            message = f"玩家 {player} 到达终点，赢得本局！"
        else:
            message = f"玩家 {player} 可以继续走。"
        self._refresh_match(message)


def main() -> None:
    root = tk.Tk()
    MazeChessApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()
