import { expect, it, vi } from 'vitest';
import { HeldRecording } from './fn-hold';

function fixture() {
  const actions = { context: vi.fn(async()=>({classId:'c',studentIds:['s']})), start:vi.fn(async()=>({recordId:'fn-1'})), stop:vi.fn(async()=>{}), notice:vi.fn() };
  return {actions, held:new HeldRecording(actions)};
}
it('starts recording once on down and stops the same recording on release', async()=>{
  const {actions,held}=fixture();
  await Promise.all([held.press(),held.press()]);
  expect(actions.start).toHaveBeenCalledExactlyOnceWith({classId:'c',studentIds:['s']});
  await Promise.all([held.release(),held.release()]);
  expect(actions.stop).toHaveBeenCalledExactlyOnceWith('fn-1');
});
it('a release while context is loading cancels the press; a release during start saves the resulting record',async()=>{
  const {actions,held}=fixture();
  await Promise.all([held.press(),held.release()]);
  expect(actions.start).not.toHaveBeenCalled();
  let started!: (value:{recordId:string})=>void;
  actions.start.mockImplementation(()=>new Promise(resolve=>{started=resolve;}));
  const pressed=held.press();
  await vi.waitFor(()=>expect(started).toBeTypeOf('function'));
  const released=held.release();
  started({recordId:'late-id'}); await Promise.all([pressed,released]);
  expect(actions.stop).toHaveBeenCalledExactlyOnceWith('late-id');
});
it('a pre-existing manual recording is never stopped by the Fn release',async()=>{
  const {actions,held}=fixture();actions.start.mockRejectedValueOnce(Error('已有录音正在进行'));
  await held.press();await held.release();
  expect(actions.stop).not.toHaveBeenCalled();
  expect(actions.notice).toHaveBeenCalledWith('已有录音正在进行');
});
