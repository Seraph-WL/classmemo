import { expect, it } from 'vitest';
import { inkSeat } from './ink-furniture';
import { chairPose, inkLayout } from './ink-layout';

const figures = {
  studentFigure: () => '<g class="back-figure"/>',
  studentFront: () => '<g class="front-figure"/>',
  teacherFigure: () => '',
  teacherBack: () => '',
};

function svg(markup: string) {
  const parsed = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg">' + markup + '</svg>', 'image/svg+xml');
  expect(parsed.querySelector('parsererror')).toBeNull();
  return parsed;
}

it('keeps the same chair in place as pupils sit down, with the nearer furniture occluding the pupil', () => {
  for (const flip of [false, true]) {
    const layout = inkLayout(2, 1, 100, 3, { l: 1, r: 1 }, flip);
    for (const key of ['0-0', '0-1', '0-2', '1-0', 'L0', 'R0']) {
      const student = { id: 'a', name: '阿依古丽<好友>' };
      const occupied = svg(inkSeat(layout, key, { seats: { [key]: student } }, figures));
      const empty = svg(inkSeat(layout, key, { seats: {} }, figures));
      const chairs = (doc: XMLDocument) => [...doc.querySelectorAll('.ink-chair')].map(chair => chair.outerHTML);
      expect(chairs(empty).length).toBeGreaterThan(0);
      expect(chairs(occupied)).toEqual(chairs(empty));
      expect(occupied.querySelector('.stu-in ' + (flip ? '.front-figure' : '.back-figure'))).toBeTruthy();
      const origin = layout.worldSeat(key);
      const head = layout.project(origin.x + layout.DW / 2, origin.z + chairPose.hip, origin.height + chairPose.head);
      expect(occupied.querySelector('.stu')?.getAttribute('transform')).toBe(`translate(${head.x} ${head.y})`);
      expect(occupied.querySelector('.stu-in .seated-legs path')).toBeTruthy();
      expect(empty.querySelector('.seated-legs')).toBeNull();
      expect(occupied.querySelector('.seat title')?.textContent).toBe(student.name);
      const front = flip ? occupied.querySelector('.desk-g') : [...occupied.querySelectorAll('.ink-chair')].at(-1);
      expect(occupied.querySelector('.stu')!.compareDocumentPosition(front!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  }
});
