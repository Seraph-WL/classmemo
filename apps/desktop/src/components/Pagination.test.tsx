import { useState } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Pagination } from "./Pagination";

afterEach(cleanup);

it("shows the item count once and marks the active page of a short list", async () => {
  function WrongQuestions() {
    const [page, setPage] = useState(0);
    return <Pagination page={page} total={17} pageSize={12} unit="道" onChange={setPage} />;
  }
  const user = userEvent.setup();
  const { container } = render(<WrongQuestions />);
  expect(container.querySelector(".pagination-summary")?.textContent).toBe("共 17 道");
  expect(screen.queryByRole("textbox", { name: "跳转页码" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "下一页" }));
  const last = screen.getByRole("button", { name: "第 2 页" });
  expect(last.getAttribute("aria-current")).toBe("page");
  expect(document.activeElement).toBe(last);
  expect(screen.getByRole("status").textContent).toBe("第 2 页");
});

it("uses absolute PDF page numbers for the compact editor, numbered buttons and jump input", async () => {
  function Section() {
    const [page, setPage] = useState(0);
    return <Pagination page={page} total={41} pageSize={1} firstNumber={80} unit="页" onChange={setPage} />;
  }
  const user = userEvent.setup();
  const { container } = render(<Section />);
  expect(container.querySelector(".pagination-summary")?.textContent).toBe("原件第 80–120 页");
  const current = screen.getByRole("textbox", { name: "当前页码" }) as HTMLInputElement;
  const pageButton = (n: number) => screen.getByRole("button", { name: `第 ${n} 页` });
  await user.clear(current);
  await user.type(current, "79{Enter}");
  expect(current.getAttribute("aria-invalid")).toBe("true");
  expect(pageButton(80).getAttribute("aria-current")).toBe("page");
  await user.keyboard("{Escape}");
  expect(current.value).toBe("80");
  await user.clear(current);
  await user.type(current, "102{Enter}");
  expect(pageButton(102).getAttribute("aria-current")).toBe("page");
  expect(current.value).toBe("102");
  await user.type(screen.getByRole("textbox", { name: "跳转页码" }), "120{Enter}");
  expect(pageButton(120).getAttribute("aria-current")).toBe("page");
});

it("jumps by keyboard, shows nearby numbers and both ends, and rejects invalid page numbers", async () => {
  function List() {
    const [page, setPage] = useState(0);
    return <Pagination page={page} total={1200} pageSize={10} onChange={setPage} />;
  }
  render(<List />);
  const user = userEvent.setup();
  const nav = within(screen.getByRole("navigation", { name: "列表分页" }));
  const button = (name: string) => nav.getByRole("button", { name }) as HTMLButtonElement;
  expect(button("上一页").disabled).toBe(true);
  const input = nav.getByRole("textbox", { name: "跳转页码" });
  for (const value of ["0", "121", "8.5", "1e2"]) {
    await user.clear(input);
    await user.type(input, value + "{Enter}");
    expect(button("跳转").disabled).toBe(true);
    expect(button("第 1 页").getAttribute("aria-current")).toBe("page");
  }
  await user.clear(input);
  await user.type(input, "60{Enter}");
  expect(button("第 60 页").getAttribute("aria-current")).toBe("page");
  expect(nav.getAllByRole("button")).toHaveLength(8);
  await user.click(button("第 59 页"));
  await user.click(button("下一页"));
  expect(button("第 60 页").getAttribute("aria-current")).toBe("page");
  await user.click(button("第 120 页"));
  expect(button("下一页").disabled).toBe(true);
  await user.click(button("上一页"));
  expect(button("第 119 页").getAttribute("aria-current")).toBe("page");
});

it("keeps the current page during loading and corrects the stored page when results shrink", () => {
  const changed = vi.fn();
  const list = (total: number | undefined) =>
    <Pagination page={4} total={total} pageSize={10} onChange={changed} />;
  const view = render(list(45));
  const current = screen.getByRole("button", { name: "第 5 页" });
  current.focus();
  view.rerender(list(undefined));
  expect(changed).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(current);
  view.rerender(list(40));
  expect(changed).toHaveBeenLastCalledWith(3);
  view.rerender(list(6));
  expect(changed).toHaveBeenLastCalledWith(0);
  expect(screen.getByText("共 6 项")).toBeTruthy();
  expect(screen.queryByRole("navigation")).toBeNull();
  view.rerender(list(0));
  expect(view.container.textContent).toBe("");
});
