import { useLayoutEffect, useRef } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useResource } from "../hooks";
import { ResourceBody } from "./ui";

const workspace = vi.hoisted(() => ({ revision: 0 }));
vi.mock("../app-context", () => ({ useApp: () => workspace }));

afterEach(() => {
  cleanup();
  workspace.revision = 0;
});

type Observations = { items: string[] };

function pendingRead() {
  let resolve!: (value: Observations) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Observations>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function StudentObservations({ studentId, load, onCommit }: {
  studentId: string;
  load: (studentId: string) => Promise<Observations>;
  onCommit?: (display: string) => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const resource = useResource("observations:" + studentId, () => load(studentId));
  // A layout effect observes the committed student view before a passive effect can clear it.
  useLayoutEffect(() => { onCommit?.(panel.current!.textContent ?? ""); });
  return <section ref={panel}>
    <ResourceBody resource={resource} loadingLabel="正在读取课堂观察">
      {({ items }) => items.length
        ? <ul>{items.map(item => <li key={item}>{item}</li>)}</ul>
        : <p>该学生暂无课堂观察</p>}
    </ResourceBody>
  </section>;
}

it.each(["resolve", "reject"] as const)("never shows the previous student's data or late %s", async outcome => {
  const refreshA = pendingRead();
  const initialB = pendingRead();
  const load = vi.fn<(id: string) => Promise<Observations>>()
    .mockResolvedValueOnce({ items: ["甲同学的观察"] })
    .mockReturnValueOnce(refreshA.promise)
    .mockReturnValueOnce(initialB.promise);
  const committed = vi.fn<(display: string) => void>();
  const view = (studentId: string) => <StudentObservations studentId={studentId} load={load} onCommit={committed} />;

  const { rerender } = render(view("甲"));
  expect(await screen.findByText("甲同学的观察")).toBeTruthy();
  workspace.revision++;
  rerender(view("甲"));
  expect(screen.getByText("甲同学的观察")).toBeTruthy();

  committed.mockClear();
  rerender(view("乙"));
  expect(committed.mock.calls[0][0]).toBe("正在读取课堂观察");
  expect(screen.queryByText("该学生暂无课堂观察")).toBeNull();
  await act(async () => { initialB.resolve({ items: ["乙同学的观察"] }); });
  await act(async () => {
    if (outcome === "resolve") refreshA.resolve({ items: ["迟到的甲同学记录"] });
    else refreshA.reject(new Error("甲同学的读取失败"));
  });
  expect(load.mock.calls).toEqual([["甲"], ["甲"], ["乙"]]);
  expect(screen.getByRole("list").textContent).toBe("乙同学的观察");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(committed.mock.calls.every(([display]) => !display.includes("甲"))).toBe(true);
});

it("offers retry on a first-read failure without showing an empty student profile", async () => {
  const initial = pendingRead();
  const retry = pendingRead();
  const load = vi.fn<(id: string) => Promise<Observations>>()
    .mockReturnValueOnce(initial.promise)
    .mockReturnValueOnce(retry.promise);
  render(<StudentObservations studentId="甲" load={load} />);
  expect(screen.getByRole("status").textContent).toBe("正在读取课堂观察");
  await act(async () => { initial.reject(new Error("无法打开本地数据库")); });
  expect(screen.getByRole("alert").textContent).toContain("无法打开本地数据库");
  expect(screen.queryByText("该学生暂无课堂观察")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(screen.getByRole("status").textContent).toBe("正在读取课堂观察");
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => { retry.resolve({ items: ["恢复后的观察"] }); });
  expect(screen.getByText("恢复后的观察")).toBeTruthy();
  expect(load.mock.calls).toEqual([["甲"], ["甲"]]);
});

it("keeps same-query rows on refresh failure and replaces them with a verified empty result after retry", async () => {
  const refresh = pendingRead();
  const retry = pendingRead();
  const load = vi.fn<(id: string) => Promise<Observations>>()
    .mockResolvedValueOnce({ items: ["已保存的观察"] })
    .mockReturnValueOnce(refresh.promise)
    .mockReturnValueOnce(retry.promise);
  const { rerender } = render(<StudentObservations studentId="甲" load={load} />);
  expect(await screen.findByText("已保存的观察")).toBeTruthy();

  workspace.revision++;
  rerender(<StudentObservations studentId="甲" load={load} />);
  expect(screen.getByText("已保存的观察")).toBeTruthy();
  await act(async () => { refresh.reject(new Error("读取失败")); });
  expect(screen.getByRole("alert").textContent).toContain("上次读取");
  expect(screen.getByText("已保存的观察")).toBeTruthy();
  expect(screen.queryByText("该学生暂无课堂观察")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("已保存的观察")).toBeTruthy();
  await act(async () => { retry.resolve({ items: [] }); });
  expect(screen.queryByRole("list")).toBeNull();
  expect(screen.getByText("该学生暂无课堂观察")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
});

it("distinguishes a failed empty-cache refresh, a pending retry and a successful read", async () => {
  const refresh = pendingRead();
  const retry = pendingRead();
  const load = vi.fn<(id: string) => Promise<Observations>>()
    .mockResolvedValueOnce({ items: [] })
    .mockReturnValueOnce(refresh.promise)
    .mockReturnValueOnce(retry.promise);
  const { rerender } = render(<StudentObservations studentId="乙" load={load} />);
  expect(await screen.findByText("该学生暂无课堂观察")).toBeTruthy();
  workspace.revision++;
  rerender(<StudentObservations studentId="乙" load={load} />);
  await act(async () => { refresh.reject(new Error("读取失败")); });
  expect(screen.getByRole("alert").textContent).toContain("读取失败");
  expect(screen.queryByText("该学生暂无课堂观察")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(screen.getByRole("status").textContent).toBe("正在读取课堂观察");
  expect(screen.queryByText("该学生暂无课堂观察")).toBeNull();
  await act(async () => { retry.resolve({ items: ["新的课堂观察"] }); });
  expect(screen.getByText("新的课堂观察")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});
