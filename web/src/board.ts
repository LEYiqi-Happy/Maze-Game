/**
 * 网页版棋盘绘制和鼠标坐标转换。
 * 逻辑坐标固定为 600×600，实际画布按设备像素比放大，CSS 负责等比缩放。
 */

import {
  BOARD_SIZE,
  cellKey,
  normalizedWall,
  sameCell,
  wallKey,
  type Cell,
  type Wall,
} from "./rules";

export const PANEL_COLOR = "#172f28";
export const START_COLOR = "#8ce6cd";
export const GOAL_COLOR = "#cdbdff";
export const WALL_COLOR = "#ffc47a";
export const PIECE_COLOR = "#d0f274";
export const VISITED_COLOR = "#407d91";

export type EditMode = "wall" | "start" | "goal";

const CANVAS_SIZE = 600;
const MARGIN = 40;
const EDGE = CANVAS_SIZE - MARGIN;
const STEP = (EDGE - MARGIN) / BOARD_SIZE;
const WALL_TOLERANCE = Math.min(15, STEP * 0.24);
const TOUCH_WALL_TOLERANCE = Math.min(24, STEP * 0.28);

export interface BoardDrawOptions {
  start: Cell | null;
  goal: Cell | null;
  walls: readonly Wall[];
  setup?: boolean;
  visitedCells?: ReadonlySet<string>;
  position?: Cell | null;
  active?: boolean;
}

interface BoardCallbacks {
  onCell?: (cell: Cell) => void;
  onWall?: (a: Cell, b: Cell) => void;
}

type WallPreview = { type: "wall"; wall: Wall };
type CellPreview = { type: "cell"; cell: Cell };

export class BoardRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: BoardCallbacks;
  private state: BoardDrawOptions | null = null;
  private editMode: EditMode = "wall";
  private hover: WallPreview | CellPreview | null = null;
  private hoverKey = "";

  constructor(canvas: HTMLCanvasElement, callbacks: BoardCallbacks = {}) {
    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      throw new Error("当前浏览器不支持 Canvas 2D。");
    }
    this.canvas = canvas;
    this.ctx = ctx;
    this.callbacks = callbacks;

    canvas.addEventListener("pointerdown", this.handlePointerDown);
    canvas.addEventListener("pointermove", this.handlePointerMove);
    canvas.addEventListener("pointerleave", this.handlePointerLeave);
  }

  setEditMode(mode: EditMode): void {
    this.editMode = mode;
    this.setHover(null);
  }

  draw(state: BoardDrawOptions): void {
    this.state = state;
    this.render();
  }

  private render(): void {
    const state = this.state;
    if (state === null) {
      return;
    }
    const { setup = false, start, goal } = state;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const pixelSize = Math.round(CANVAS_SIZE * dpr);
    if (this.canvas.width !== pixelSize || this.canvas.height !== pixelSize) {
      this.canvas.width = pixelSize;
      this.canvas.height = pixelSize;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    this.ctx.fillStyle = PANEL_COLOR;
    this.ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    this.drawCoordinates();

    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const cell: Cell = [row, col];
        let fill = (row + col) % 2 === 0 ? "#213e34" : "#27473b";
        if (state.visitedCells?.has(cellKey(cell))) {
          fill = VISITED_COLOR;
        } else if (start !== null && sameCell(cell, start)) {
          fill = "#2e5348";
        } else if (goal !== null && sameCell(cell, goal)) {
          fill = "#41405b";
        }
        this.ctx.fillStyle = fill;
        this.ctx.fillRect(...this.cellRect(cell));
      }
    }

    this.ctx.lineWidth = 1.2;
    this.ctx.strokeStyle = "#547468";
    for (let index = 1; index < BOARD_SIZE; index += 1) {
      const line = MARGIN + index * STEP;
      this.ctx.beginPath();
      this.ctx.moveTo(line, MARGIN);
      this.ctx.lineTo(line, EDGE);
      this.ctx.stroke();
      this.ctx.beginPath();
      this.ctx.moveTo(MARGIN, line);
      this.ctx.lineTo(EDGE, line);
      this.ctx.stroke();
    }

    this.ctx.lineWidth = state.active ? 3 : 2;
    this.ctx.strokeStyle = state.active ? "#a1d9a8" : "#718f81";
    this.ctx.strokeRect(
      MARGIN,
      MARGIN,
      EDGE - MARGIN,
      EDGE - MARGIN,
    );

    if (start !== null) {
      this.drawMarker(
        start,
        "起",
        START_COLOR,
        state.position !== null && state.position !== undefined
          && sameCell(start, state.position),
      );
    }
    if (goal !== null) {
      this.drawMarker(
        goal,
        "终",
        GOAL_COLOR,
        state.position !== null && state.position !== undefined
          && sameCell(goal, state.position),
      );
    }
    if (state.position !== null && state.position !== undefined) {
      const sharesCell =
        (start !== null && sameCell(state.position, start))
        || (goal !== null && sameCell(state.position, goal));
      this.drawPiece(state.position, state.active === true, sharesCell);
    }

    for (const wall of state.walls) {
      this.drawWall(wall);
    }

    this.drawPreview(state, setup);
  }

  private drawCoordinates(): void {
    this.ctx.fillStyle = "#a6c7b7";
    this.ctx.font = '12px "Segoe UI", sans-serif';
    this.ctx.textAlign = "center";
    this.ctx.textBaseline = "middle";
    for (let index = 0; index < BOARD_SIZE; index += 1) {
      const tick = MARGIN + (index + 0.5) * STEP;
      this.ctx.fillText(String.fromCharCode(65 + index), tick, MARGIN * 0.52);
      this.ctx.fillText(String(index + 1), MARGIN * 0.52, tick);
    }
  }

  private drawMarker(
    cell: Cell,
    label: string,
    color: string,
    occupied: boolean,
  ): void {
    const [x1, y1, x2, y2] = this.cellRect(cell);
    let x: number;
    let y: number;
    let radius: number;
    let fontSize: number;
    if (occupied) {
      // 棋子进入起点或终点时，标记移到左上角。
      x = x1 + STEP * 0.24;
      y = y1 + STEP * 0.24;
      radius = STEP * 0.17;
      fontSize = Math.max(11, Math.round(STEP * 0.17));
    } else {
      x = (x1 + x2) / 2;
      y = (y1 + y2) / 2;
      radius = STEP * 0.30;
      fontSize = Math.max(12, Math.round(STEP * 0.22));
    }
    this.ctx.beginPath();
    this.ctx.arc(x, y, radius, 0, Math.PI * 2);
    this.ctx.fillStyle = color;
    this.ctx.fill();

    this.ctx.fillStyle = PANEL_COLOR;
    this.ctx.font = `700 ${fontSize}px "Microsoft YaHei UI", "Microsoft YaHei", sans-serif`;
    this.ctx.textAlign = "center";
    this.ctx.textBaseline = "middle";
    this.ctx.fillText(label, x, y + 0.5);
  }

  private drawPiece(cell: Cell, active: boolean, sharesCell: boolean): void {
    const [x1, y1, x2, y2] = this.cellRect(cell);
    const offset = sharesCell ? STEP * 0.10 : 0;
    const x = (x1 + x2) / 2 + offset;
    const y = (y1 + y2) / 2 + offset;
    const radius = STEP * 0.24;
    if (active) {
      this.ctx.beginPath();
      this.ctx.arc(x, y, radius + 4, 0, Math.PI * 2);
      this.ctx.strokeStyle = PIECE_COLOR;
      this.ctx.lineWidth = 1.5;
      this.ctx.stroke();
    }
    this.ctx.beginPath();
    this.ctx.arc(x, y, radius, 0, Math.PI * 2);
    this.ctx.fillStyle = PIECE_COLOR;
    this.ctx.fill();
    this.ctx.strokeStyle = PANEL_COLOR;
    this.ctx.lineWidth = 3;
    this.ctx.stroke();

    const dotRadius = radius * 0.30;
    this.ctx.beginPath();
    this.ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
    this.ctx.fillStyle = "#203b31";
    this.ctx.fill();
  }

  private drawWall(wall: Wall): void {
    const [x1, y1, x2, y2] = this.wallLine(wall);
    this.ctx.lineCap = "round";
    this.ctx.beginPath();
    this.ctx.moveTo(x1, y1);
    this.ctx.lineTo(x2, y2);
    this.ctx.strokeStyle = "#1f2118";
    this.ctx.lineWidth = 13;
    this.ctx.stroke();

    this.ctx.beginPath();
    this.ctx.moveTo(x1, y1);
    this.ctx.lineTo(x2, y2);
    this.ctx.strokeStyle = WALL_COLOR;
    this.ctx.lineWidth = 7.5;
    this.ctx.stroke();
    this.ctx.lineCap = "butt";
  }

  private drawPreview(state: BoardDrawOptions, setup: boolean): void {
    if (!setup || this.hover === null) {
      return;
    }
    if (this.hover.type === "wall" && this.editMode === "wall") {
      const wall = this.hover.wall;
      const targetKey = wallKey(wall[0], wall[1]);
      const exists = state.walls.some(
        (item) => wallKey(item[0], item[1]) === targetKey,
      );
      const [x1, y1, x2, y2] = this.wallLine(wall);
      this.ctx.setLineDash([7, 5]);
      this.ctx.lineCap = "round";
      this.ctx.lineWidth = 4.5;
      this.ctx.strokeStyle = exists ? "#fff5dd" : WALL_COLOR;
      this.ctx.beginPath();
      this.ctx.moveTo(x1, y1);
      this.ctx.lineTo(x2, y2);
      this.ctx.stroke();
      this.ctx.setLineDash([]);
      this.ctx.lineCap = "butt";
      return;
    }
    if (this.hover.type === "cell" && this.editMode !== "wall") {
      const [x1, y1, x2, y2] = this.cellRect(this.hover.cell);
      this.ctx.strokeStyle =
        this.editMode === "start" ? START_COLOR : GOAL_COLOR;
      this.ctx.lineWidth = 3;
      this.ctx.strokeRect(x1 + 4, y1 + 4, x2 - x1 - 8, y2 - y1 - 8);
    }
  }

  private cellRect(cell: Cell): [number, number, number, number] {
    const [row, col] = cell;
    const x = MARGIN + col * STEP;
    const y = MARGIN + row * STEP;
    return [x, y, x + STEP, y + STEP];
  }

  private wallLine(wall: Wall): [number, number, number, number] {
    const [first, second] = wall;
    const [x1, y1, x2, y2] = this.cellRect(first);
    if (first[0] === second[0]) {
      return [x2, y1 + 3, x2, y2 - 3];
    }
    return [x1 + 3, y2, x2 - 3, y2];
  }

  private point(event: PointerEvent): { x: number; y: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    return {
      x: ((event.clientX - rect.left) / rect.width) * CANVAS_SIZE,
      y: ((event.clientY - rect.top) / rect.height) * CANVAS_SIZE,
    };
  }

  private cellAt(x: number, y: number): Cell | null {
    if (x >= MARGIN && x < EDGE && y >= MARGIN && y < EDGE) {
      const col = Math.floor((x - MARGIN) / STEP);
      const row = Math.floor((y - MARGIN) / STEP);
      if (row >= 0 && row < BOARD_SIZE && col >= 0 && col < BOARD_SIZE) {
        return [row, col];
      }
    }
    return null;
  }

  private wallAt(
    x: number,
    y: number,
    tolerance: number = WALL_TOLERANCE,
  ): Wall | null {
    const cell = this.cellAt(x, y);
    if (cell === null) {
      return null;
    }
    const [row, col] = cell;
    const gridX = (x - MARGIN) / STEP;
    const gridY = (y - MARGIN) / STEP;
    const columnLine = Math.round(gridX);
    const rowLine = Math.round(gridY);
    const distanceX = Math.abs(gridX - columnLine) * STEP;
    const distanceY = Math.abs(gridY - rowLine) * STEP;
    const vertical =
      columnLine > 0 && columnLine < BOARD_SIZE && distanceX <= tolerance;
    const horizontal =
      rowLine > 0 && rowLine < BOARD_SIZE && distanceY <= tolerance;
    // 交点附近优先选最近的一条边，距离几乎相同时等待更明确的指向。
    if (vertical && horizontal && Math.abs(distanceX - distanceY) <= 3) {
      return null;
    }
    if (vertical && (!horizontal || distanceX < distanceY)) {
      return normalizedWall([row, columnLine - 1], [row, columnLine]);
    }
    if (horizontal) {
      return normalizedWall([rowLine - 1, col], [rowLine, col]);
    }
    return null;
  }

  private setHover(hover: WallPreview | CellPreview | null): void {
    const key =
      hover === null
        ? ""
        : hover.type === "wall"
          ? `w:${wallKey(hover.wall[0], hover.wall[1])}`
          : `c:${cellKey(hover.cell)}`;
    if (key === this.hoverKey) {
      return;
    }
    this.hoverKey = key;
    this.hover = hover;
    this.canvas.style.cursor = hover === null ? "" : "pointer";
    if (this.state !== null) {
      this.render();
    }
  }

  private handlePointerDown = (event: PointerEvent): void => {
    const state = this.state;
    if (state === null) {
      return;
    }
    const point = this.point(event);
    if (point === null) {
      return;
    }
    if (state.setup === true && this.editMode === "wall") {
      const tolerance =
        event.pointerType === "touch"
          ? TOUCH_WALL_TOLERANCE
          : WALL_TOLERANCE;
      const wall = this.wallAt(point.x, point.y, tolerance);
      if (wall !== null) {
        this.callbacks.onWall?.(wall[0], wall[1]);
      }
      return;
    }
    const cell = this.cellAt(point.x, point.y);
    if (cell !== null) {
      this.callbacks.onCell?.(cell);
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    const state = this.state;
    if (state === null || state.setup !== true) {
      return;
    }
    // 触屏没有真正的悬停，拖动时不要留下预览线。
    if (event.pointerType === "touch") {
      this.setHover(null);
      return;
    }
    const point = this.point(event);
    if (point === null) {
      this.setHover(null);
      return;
    }
    if (this.editMode === "wall") {
      const wall = this.wallAt(point.x, point.y);
      this.setHover(wall === null ? null : { type: "wall", wall });
      return;
    }
    const cell = this.cellAt(point.x, point.y);
    this.setHover(cell === null ? null : { type: "cell", cell });
  };

  private handlePointerLeave = (): void => {
    this.setHover(null);
  };
}
