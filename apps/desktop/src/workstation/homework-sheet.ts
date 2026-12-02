import type { RosterStudent } from '@classmemo/shared';
import { escapeMarkup as esc } from './classroom-model';
import { sortedRoster } from './homework-roster';

export function homeworkSheet(className: string, assignment: { title: string; date: string }, students: RosterStudent[]) {
  const roster = sortedRoster(students, '', 'no');
  const cell = (student?: RosterStudent) => student
    ? '<td>' + esc(String(student.no ?? '')) + '</td><td>' + esc(student.name) + '</td><td></td>'
    : '<td></td><td></td><td></td>';
  const rows: string[] = [];
  for (let index = 0; index < roster.length; index += 2) {
    rows.push('<tr>' + cell(roster[index]) + '<td class="gutter"></td>' + cell(roster[index + 1]) + '</tr>');
  }
  const date = assignment.date ? esc(assignment.date) + ' 布置 · ' : '';
  const sheet = rows.length ? `<table>
    <colgroup><col class="no"><col><col class="mark"><col class="gutter"><col class="no"><col><col class="mark"></colgroup>
    <thead>
      <tr><td colspan="7" class="sheet-heading">
        <h1>作业登记表</h1>
        <p class="assignment"><b>${esc(className)} · ${esc(assignment.title)}</b></p>
        <p>${date}共 ${roster.length} 人</p>
        <p>本页选一种：□ 只勾未交，其他已交　　□ 只勾已交，其他未交</p>
        <p>未核实的写「？」。交回前核对所选方式。</p>
      </td></tr>
      <tr><th scope="col">学号</th><th scope="col">姓名</th><th scope="col">登记</th><td class="gutter"></td><th scope="col">学号</th><th scope="col">姓名</th><th scope="col">登记</th></tr>
    </thead>
    <tbody>${rows.join('')}</tbody>
  </table>` : '';
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>作业登记表</title><style>
    @page { size:A4; margin:12mm; @bottom-center { content:counter(page) " / " counter(pages); font:9pt sans-serif; } }
    *{box-sizing:border-box}body{margin:0;font:11pt/1.4 "Microsoft YaHei","Arial Unicode MS","STHeiti",sans-serif;color:#222}
    .sheet-heading{padding:0 0 2mm;border:0;text-align:left}
    h1{margin:0 0 2mm;font-size:19pt}p{margin:1mm 0;overflow-wrap:anywhere}
    table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group;break-inside:avoid}
    tr{break-inside:avoid}th,td{height:9mm;border:1px solid #999;padding:1mm;text-align:center;overflow-wrap:anywhere}
    col.no{width:14%}col.mark{width:9%}.gutter{width:3%;border:0}
  </style><body>${sheet}</body></html>`;
}
