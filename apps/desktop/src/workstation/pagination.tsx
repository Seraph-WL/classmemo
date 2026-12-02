import { createRoot, type Root } from "react-dom/client";
import { Pagination, clampPage } from "../components/Pagination";
import "../components/pagination.css";
import type { Upstream } from "./runtime";

const lists = {
  qbank: { label: "题库分页", first: ".q-list .q-card", unit: "道" },
  qpaper: { label: "选题区分页", first: "#qpBank .qp-bq", unit: "道" },
  qwrong: { label: "错题分页", first: ".qw-items .qw-it", unit: "道" },
  timetable: { label: "调课记录分页", first: ".chg-list .chg", unit: "条" },
  students: { label: "学生名单分页", first: "#stuTbl tbody tr[data-sid]", unit: "人" },
};
type List = keyof typeof lists;
type Selection = { filter: string; page: number };

class WorkstationPager extends HTMLElement {
  private root?: Root;
  connectedCallback() {
    const list = this.dataset.list as List;
    this.root = createRoot(this);
    this.root.render(<Pagination label={lists[list].label}
      page={Number(this.dataset.page)} pageSize={Number(this.dataset.size)} total={Number(this.dataset.total)}
      unit={lists[list].unit}
      onChange={page => this.dispatchEvent(new CustomEvent("cm-change-page", { bubbles: true, detail: page }))} />);
  }
  disconnectedCallback() {
    this.root?.unmount();
    this.root = undefined;
  }
}

export function installWorkstationPagination(u: Upstream) {
  if (!customElements.get("cm-workstation-pager")) customElements.define("cm-workstation-pager", WorkstationPager);
  const selections = new Map<List, Selection>();
  u.UI.cmPaginate = (list: List, rows: unknown[], size: number, filters: unknown) => {
    const filter = JSON.stringify(filters);
    const selected = selections.get(list);
    const page = clampPage(selected?.filter === filter ? selected.page : 0, rows.length, size);
    selections.set(list, { filter, page });
    const offset = page * size;
    return {
      offset,
      rows: rows.slice(offset, offset + size),
      footer: rows.length ? `<cm-workstation-pager data-list="${list}" data-page="${page}" data-size="${size}" data-total="${rows.length}"></cm-workstation-pager>` : "",
    };
  };
  const navigate = (event: Event) => {
    if (!(event.target instanceof WorkstationPager)) return;
    const list = event.target.dataset.list as List;
    const selection = selections.get(list);
    if (!selection) return;
    selection.page = (event as CustomEvent<number>).detail;
    if (list === "qpaper") u.renderQpBank();
    else if (list === "students") u.Stu.renderTable();
    else u.UI.go(list);
    const first = document.querySelector<HTMLElement>(lists[list].first);
    if (first) {
      if (!first.hasAttribute("tabindex")) first.tabIndex = list === "students" ? 0 : -1;
      first.focus({ preventScroll: true });
      first.scrollIntoView({ block: "start" });
    }
  };
  document.addEventListener("cm-change-page", navigate);
  return () => {
    document.removeEventListener("cm-change-page", navigate);
    delete u.UI.cmPaginate;
  };
}
