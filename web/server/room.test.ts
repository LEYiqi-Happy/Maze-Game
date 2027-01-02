import { describe, expect, it } from "vitest";
import { Room, RoomError } from "./room";
import type { Cell, Wall } from "../src/rules";
import type { PlayerIndex } from "../src/online/protocol";

function validSubmission(
  start: Cell = [0, 0],
  goal: Cell = [5, 5],
): { start: Cell; goal: Cell; walls: Wall[] } {
  const walls: Wall[] = [];
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      walls.push([[row, col], [row, col + 1]]);
    }
  }
  return { start, goal, walls };
}

function startPlaying(
  start: Cell = [0, 0],
  goal: Cell = [5, 5],
): Room {
  const room = new Room("ABCDE");
  room.addPlayer("host-token");
  room.addPlayer("guest-token");
  const submission = validSubmission(start, goal);
  room.submit(0, submission);
  room.submit(1, submission);
  return room;
}

describe("联机房间状态", () => {
  it("建房后等待对手，第二位玩家加入后进入布置阶段", () => {
    const room = new Room("ABCDE");
    room.addPlayer("host-token");
    expect(room.getState().phase).toBe("waiting");
    expect(room.getState().players[1]).toBeNull();
    expect(room.findPlayerByToken("host-token")).toBe(0);

    room.addPlayer("guest-token");
    expect(room.getState().phase).toBe("setup");
    expect(room.findPlayerByToken("guest-token")).toBe(1);
    expect(room.getState().players[0]?.submitted).toBe(false);
  });

  it("提交迷宫前不会公开迷宫内容，双方都提交后开局", () => {
    const room = new Room("ABCDE");
    room.addPlayer("host-token");
    room.addPlayer("guest-token");

    room.submit(0, validSubmission());
    const halfReady = room.getState();
    expect(halfReady.phase).toBe("setup");
    expect(halfReady.players[0]?.submitted).toBe(true);
    expect(halfReady.players[1]?.submitted).toBe(false);
    expect(halfReady.mazes).toBeNull();
    expect(halfReady.positions).toBeNull();
    expect(halfReady.revealedWalls).toBeNull();
    expect(halfReady.lastAction?.kind).toBe("ready");

    room.submit(1, validSubmission());
    const playing = room.getState();
    expect(playing.phase).toBe("playing");
    expect(playing.activePlayer).toBe(0);
    expect(playing.mazes?.[0]).toEqual({ start: [0, 0], goal: [5, 5] });
    expect(playing.positions).toEqual([[0, 0], [0, 0]]);
    expect(playing.revealedWalls).toEqual([[], []]);
  });

  it("撞墙才公开那堵墙并换手，走通或撞边界不换手", () => {
    const room = startPlaying();

    room.move(0, "right");
    let state = room.getState();
    expect(state.activePlayer).toBe(1);
    expect(state.revealedWalls?.[0]?.length).toBe(1);
    expect(state.positions?.[0]).toEqual([0, 0]);
    expect(state.positions?.[1]).toEqual([0, 0]);

    room.move(1, "up");
    state = room.getState();
    expect(state.activePlayer).toBe(1);
    expect(state.lastAction?.kind).toBe("boundary");

    room.move(1, "right");
    state = room.getState();
    expect(state.activePlayer).toBe(0);
    expect(state.revealedWalls?.[1]?.length).toBe(1);

    room.move(0, "down");
    state = room.getState();
    expect(state.activePlayer).toBe(0);
    expect(state.positions?.[0]).toEqual([1, 0]);
    expect(state.lastAction?.kind).toBe("move");
  });

  it("到终点后结束，双方同意后重置到布置阶段", () => {
    const room = startPlaying([4, 4], [5, 5]);
    room.move(0, "right");
    room.move(0, "down");
    let state = room.getState();
    expect(state.phase).toBe("finished");
    expect(state.winner).toBe(0);
    expect(state.activePlayer).toBeNull();
    expect(state.lastAction?.kind).toBe("win");

    room.requestRematch(0);
    state = room.getState();
    expect(state.phase).toBe("finished");
    expect(state.players[0]?.rematch).toBe(true);

    room.requestRematch(1);
    state = room.getState();
    expect(state.phase).toBe("setup");
    expect(state.players[0]?.submitted).toBe(false);
    expect(state.players[0]?.rematch).toBe(false);
    expect(state.mazes).toBeNull();
    expect(state.winner).toBeNull();
  });

  it("拒绝非法操作和非法迷宫", () => {
    const room = new Room("ABCDE");
    expect(() => room.submit(0, validSubmission())).toThrow(RoomError);
    room.addPlayer("host-token");
    expect(() => room.move(0 as PlayerIndex, "up")).toThrow(RoomError);
    expect(() => room.submit(0, validSubmission())).toThrow("还不能布置迷宫");
    room.addPlayer("guest-token");
    expect(() =>
      room.submit(0, { ...validSubmission(), walls: [] }),
    ).toThrow("请放置 20 堵墙");
    const missingGoal = { ...validSubmission(), goal: undefined };
    expect(() => room.submit(0, missingGoal)).toThrow("迷宫数据无效");
  });
});
