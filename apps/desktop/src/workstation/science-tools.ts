import type { DesktopBridge } from '@classmemo/shared';
import { openScienceEditor } from '../components/science-editor';
import type { Upstream } from './runtime';

export function installScienceTools(u: Upstream, bridge: DesktopBridge) {
  const render = u.renderQE;
  u.renderQE = () => {
    render();
    const hint = document.querySelector<HTMLElement>('#qeBody #qeStem + .hint');
    if (!hint || !u.QE?.q) return;
    const question = u.QE.q;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-light btn-xs';
    button.textContent = '数理化作图';
    button.onclick = () => openScienceEditor(bridge, (id, teacherId) => {
      if (!button.isConnected || question !== u.QE?.q) throw Error('题目已经切换，请重新选择。');
      const add = (id: string) => {
        const key = u.uid('qi');
        u.IMG.put(key, bridge.attachmentUrl(id));
        return key;
      };
      const publicKeys = [...u.cmImageKeys(question,false),add(id)];
      question.img = publicKeys.shift();
      question.extraFigureKeys = publicKeys;
      if (teacherId) question.answerFigureKeys = [...u.cmImageKeys(question,true),add(teacherId)];
      u.renderQE();
    });
    hint.append(' ', button);
  };
  return () => { u.renderQE = render; };
}
