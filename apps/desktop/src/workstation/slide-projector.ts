import { sanitizeClassroomSnapshot, type ClassroomSnapshot, type CoursewareSlide } from '@classmemo/shared';

/** Construct a new, public-only payload before crossing even the first IPC boundary. */
export function studentSlide(page: CoursewareSlide, className: string, figures: string[], reveal = false) {
  return sanitizeClassroomSnapshot({
    kind: 'slide', view: 'student', className, title: page.title, message: page.body, figures,
    ...(page.interactiveHtml ? { interactiveHtml: page.interactiveHtml } : {}),
    ...(reveal && page.revealText?.trim() ? { revealedAnswer: page.revealText.trim() } : {}),
  });
}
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
  )(sanitizeClassroomSnapshot(snapshot), mode);
}
