import { characterFigure, desksInRow, seatingMetrics, seatOffset, seatColumns, type CharacterLook, type ClassroomSnapshot } from '@classmemo/shared';
import { compactRoomCorners, dutyCard } from './room-corners';

type Student = NonNullable<ClassroomSnapshot['students']>[number];
type Seat = { row: number; column: number; side?: 'L' | 'R' };

function seatPositions(students: Student[], layout?: ClassroomSnapshot['seating']) {
  const occupied = new Set<string>();
  let columns = 0;
  const columnsIn = (row: number) => layout ? seatColumns(desksInRow(layout.desks, layout.deskRows, row)) : columns;
  const positions = students.map(({ seat }): Seat | undefined => {
    if (occupied.has(seat)) return;
    const grid = /^(0|[1-9]\d{0,2})-(0|[1-9]\d?)$/.exec(seat);
    if (grid && +grid[1] < (layout?.rows ?? 200) && +grid[2] < (layout ? columnsIn(+grid[1]) : 12)) {
      occupied.add(seat);
      columns = Math.max(columns, +grid[2] + 1);
      return { row: +grid[1], column: +grid[2] };
    }
    const side = /^([LR])([01])$/.exec(seat);
    if (side && (!layout || +side[2] < layout.side[side[1] === 'L' ? 'l' : 'r'])) {
      occupied.add(seat);
      return { side: side[1] as 'L' | 'R', row: 0, column: +side[2] };
    }
  });
  if (layout) columns = seatingMetrics(layout.desks, layout.deskRows, layout.rows).columns;
  else if (!columns) columns = Math.min(8, Math.max(2, Math.ceil(Math.sqrt(students.length))));
  let cursor = 0;
  const seats = positions.map(position => {
    if (position) return position;
    while (cursor % columns >= columnsIn(Math.floor(cursor / columns)) ||
      occupied.has(Math.floor(cursor / columns) + '-' + cursor % columns)) cursor++;
    const row = Math.floor(cursor / columns), column = cursor++ % columns;
    return { row, column } as Seat;
  });
  return { columns, seats };
}


type Room = NonNullable<ClassroomSnapshot['seating']>;
type Person = { id: string; seed: string; name: string; look?: CharacterLook };
interface Geometry {
  W: number; H: number; DW: number; AISLE: number; gx0: number;
  seatX: (column: number, row?: number) => number;
}
interface RoomDrawing {
  layout(rows: number, groups: number, extra: number, per: number, side: Room['side'], flip: boolean): Geometry;
  scene(data: Record<string, unknown>): { svg: string; L: Geometry };
  compactCorners: typeof compactRoomCorners;
  dutyCard: typeof dutyCard;
  studentFigure(person: Person): string;
  studentFront(person: Person): string;
  teacherFigure(): string;
  teacherBack(): string;
}
declare global { var ClassMemoRoomDrawing: RoomDrawing; }

export function updateRoomClock(root: ParentNode, now = new Date()) {
  const clock = root.querySelector<SVGGElement>('g.clock[data-cx]');
  if (!clock) return;
  const pivot = ' ' + clock.dataset.cx + ' ' + clock.dataset.cy + ')';
  const minutes = now.getMinutes();
  clock.querySelector('.clock-h')?.setAttribute('transform', 'rotate(' + ((now.getHours() % 12) * 30 + minutes / 2) + pivot);
  clock.querySelector('.clock-m')?.setAttribute('transform', 'rotate(' + (minutes * 6) + pivot);
}

export function publicDutyNames(snapshot: ClassroomSnapshot) {
  const names = new Map(snapshot.students?.map(student => [student.id, student.name]));
  return (snapshot.duty?.ids ?? []).flatMap(id => names.has(id) ? [names.get(id)!] : []);
}

export function publicRoomScene(snapshot: ClassroomSnapshot): SVGSVGElement {
  const art = globalThis.ClassMemoRoomDrawing;
  const students = snapshot.students ?? [];
  const { columns, seats } = seatPositions(students, snapshot.seating);
  const rows = Math.max(snapshot.seating?.rows ?? 1, ...seats.filter(s => !s.side).map(s => s.row + 1));
  const desks = snapshot.seating?.desks ?? Array.from({ length: Math.ceil(columns / 2) }, (_, i) => Math.min(2, columns - i * 2));
  const overrides = snapshot.seating?.deskRows;
  const { tracks } = seatingMetrics(desks, overrides, rows);
  const side = snapshot.seating?.side ?? {
    l: Math.max(0, ...seats.filter(s => s.side === 'L').map(s => s.column + 1)),
    r: Math.max(0, ...seats.filter(s => s.side === 'R').map(s => s.column + 1)),
  };
  const roster = new Map<string, Student>();
  const occupants: Record<string, Person> = Object.create(null);
  seats.forEach((seat, index) => {
    const key = seat.side ? seat.side + seat.column : seat.row + '-' + seat.column;
    const student = students[index];
    // IDs enter a quoted SVG attribute in the original artist's renderer.
    // Keep the character seed separate. Names are filled as text nodes below.
    const id = /^[a-zA-Z0-9_-]+$/.test(student.id) ? student.id : 'public.' + index;
    occupants[key] = { id, name: '', seed: student.id, look: student.lookIndex === undefined ? undefined : snapshot.looks?.[student.lookIndex] };
    roster.set(key, student);
  });
  const teacherSeed = snapshot.scenery?.teacherIcon === 'swoop' ? 'teacher-M' : 'teacher-F';
  const teacherLook = snapshot.teacherLookIndex === undefined ? undefined : snapshot.looks?.[snapshot.teacherLookIndex];
  art.studentFigure = person => characterFigure({ seed: person.seed, look: person.look, view: 'back' });
  art.studentFront = person => characterFigure({ seed: person.seed, look: person.look, view: 'front' });
  art.teacherFigure = () => characterFigure({ seed: teacherSeed, look: teacherLook, role: 'teacher' });
  art.teacherBack = () => characterFigure({ seed: teacherSeed, look: teacherLook, role: 'teacher', view: 'back' });
  art.compactCorners = compactRoomCorners;
  art.dutyCard = dutyCard;
  const baseLayout = art.layout;
  let rendered;
  try {
    art.layout = (count, _groups, extra, _per, wings, flip) => {
      const layout = baseLayout(count, tracks.length, extra, seatColumns(tracks) / tracks.length, wings, flip);
      layout.seatX = (column, row = 0) => layout.gx0 + seatOffset(desksInRow(desks, overrides, row), tracks, column, layout.DW, layout.AISLE);
      return layout;
    };
    rendered = art.scene({
      rows, pairs: columns, per: 1, side, flip: snapshot.view === 'teacher', extra: snapshot.scenery?.sideSpace ?? 160,
      rowColumns: Array.from({ length: rows }, (_, row) => seatColumns(desksInRow(desks, overrides, row))),
      duty: snapshot.duty ? { names: publicDutyNames(snapshot), set: true, readOnly: true,
        day: '周' + '日一二三四五六'[new Date(snapshot.duty.date).getUTCDay()] } : undefined,
      seats: occupants, teacher: { label: '讲台' },
      board: { leftTitle: ' ', rightTitle: ' ', lTitle: ' ', rTitle: ' ', hideRightBoard: true },
    });
  } finally {
    art.layout = baseLayout;
  }
  const holder = document.createElement('template');
  holder.innerHTML = rendered.svg;
  const scene = holder.content.firstElementChild as SVGSVGElement;
  scene.classList.add('room-plan');
  scene.setAttribute('role', 'img'); scene.setAttribute('aria-label', '班级座位图');
  scene.style.setProperty('--plan-width', rendered.L.W + 'px');
  scene.style.setProperty('--plan-height', rendered.L.H + 'px');
  // The teacher's ranking and birthday panels have no public contents.
  for (const board of scene.querySelectorAll('.wall-board:not(.duty-board)')) board.remove();
  updateRoomClock(scene);
  const boardTitle = scene.querySelector('.scr-top');
  if (boardTitle) {
    // The public board displays only what the teacher chose to present.
    const topic = Array.from(snapshot.title || '我们的教室');
    boardTitle.textContent = topic.length > 10 ? topic.slice(0, 9).join('') + '…' : topic.join('');
    boardTitle.setAttribute('y', '88');
    boardTitle.setAttribute('font-size', String(Math.min(23, Math.max(9, rendered.L.W / 52))));
    boardTitle.setAttribute('font-weight', '650');
  }
  for (const control of scene.querySelectorAll('[data-sact]')) control.removeAttribute('data-sact');
  for (const group of scene.querySelectorAll<SVGGElement>('[data-seat]')) {
    const student = roster.get(group.dataset.seat!);
    group.classList.add(student ? 'occupied-seat' : 'vacant-seat');
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = student?.name ?? '空座位';
    group.append(title);
    const label = group.querySelector('.lbl');
    if (student && label) {
      const letters = Array.from(student.name);
      label.textContent = letters.length > 4 ? letters.slice(0, 3).join('') + '…' : student.name;
    }
  }
  return scene;
}
