import type { ClassroomSnapshot } from '@classmemo/shared';
type Publish = (snapshot: ClassroomSnapshot, mode?: 'fullscreen' | 'windowed') => Promise<void>;
let current: Publish | undefined;
export function registerSlideProjector(publish: Publish) {
  current = publish;
  return () => {
    if (current === publish) current = undefined;
  };
}
export function projectSlide(snapshot: ClassroomSnapshot, mode?: 'fullscreen' | 'windowed') {
  return (
    current ||
    window.classmemo.presentClassroom ||
    (() => Promise.reject(Error('当前环境无法投放课件。')))
  )(snapshot, mode);
}
