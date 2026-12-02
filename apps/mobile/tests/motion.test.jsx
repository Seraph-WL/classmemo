import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MotionSurface } from '../src/ui/Motion';

const driver = vi.hoisted(() => ({ reset: vi.fn(), timing: vi.fn(), value: vi.fn(), interpolate: vi.fn() }));
vi.mock('react-native', () => ({
  Animated: {
    View: ({children}) => <div>{children}</div>,
    Value: class {
      constructor() { driver.value(); }
      setValue(value) { driver.reset(value); }
      interpolate() { driver.interpolate(); return 1; }
    },
    timing: driver.timing,
  },
  Easing: { bezier: () => x => x },
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('continues an interrupted tab change and settles immediately when the system requests reduced motion', () => {
  const animations = [];
  driver.timing.mockImplementation((_, options) => {
    const animation = {start: vi.fn(done => { animation.done = done; }), stop: vi.fn()};
    animations.push(animation);
    expect(options.useNativeDriver).toBe(true);
    return animation;
  });
  const show = (key, enabled) => <MotionSurface enabled={enabled} transitionKey={key}>{key}</MotionSurface>;
  const view = render(show('记录', true));
  expect(driver.reset.mock.calls).toEqual([[0]]);

  view.rerender(show('题库', true));
  expect(animations[0].stop).toHaveBeenCalledTimes(1);
  expect(driver.reset).toHaveBeenCalledTimes(1);
  animations[0].done({finished: true});
  animations[1].done({finished: true});
  view.rerender(show('学生', true));
  expect(driver.reset.mock.calls).toEqual([[0], [0]]);

  view.rerender(show('学生', false));
  expect(animations[2].stop).toHaveBeenCalledTimes(1);
  expect(driver.reset).toHaveBeenLastCalledWith(1);
  view.rerender(show('学生', true));
  expect(driver.timing).toHaveBeenCalledTimes(3);
});


it('reuses the native animation graph when data arrives during a transition', () => {
  driver.timing.mockReturnValue({ start: vi.fn(), stop: vi.fn() });
  const show = count => <MotionSurface enabled transitionKey="records">{count}</MotionSurface>;
  const view = render(show(0));
  for (let count = 1; count <= 5; count++) view.rerender(show(count));
  expect(driver.value).toHaveBeenCalledTimes(1);
  expect(driver.interpolate).toHaveBeenCalledTimes(2);
  expect(driver.timing).toHaveBeenCalledTimes(1);
});
