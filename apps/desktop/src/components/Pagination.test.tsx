import { useState } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Pagination } from "./Pagination";

afterEach(cleanup);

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
