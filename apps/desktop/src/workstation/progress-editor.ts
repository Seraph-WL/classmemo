import type { Upstream } from './runtime';

interface Topic { id: string; name: string; hours: number }

export function reconcileTopics(previous: Topic[], entries: Omit<Topic,'id'>[], newId: () => string) {
  // An unchanged duplicate in place is a stronger match than a same-named row elsewhere.
  const result = entries.map((topic,index) => ({
    ...topic, id:previous[index]?.name === topic.name ? previous[index].id : '',
  }));
  const kept = new Set(result.flatMap(item => item.id ? [item.id] : []));
  const byName = new Map<string, string[]>();
  for (const topic of previous) {
    if (kept.has(topic.id)) continue;
    const ids = byName.get(topic.name) || [];
    ids.push(topic.id); byName.set(topic.name, ids);
  }
  for (const topic of result) {
    if (topic.id) continue;
    const match = byName.get(topic.name)?.shift();
    if (match) { topic.id = match; kept.add(match); }
  }
  // Preserve an in-place rename when the same neighbours (or list boundaries) identify the row.
  for (let i=0; i<result.length; i++) {
    if (result[i].id || !previous[i] || kept.has(previous[i].id)) continue;
    const left = i === 0 || result[i-1].id === previous[i-1]?.id;
    const right = i === previous.length-1 && i === result.length-1 || !!result[i+1]?.id && result[i+1].id === previous[i+1]?.id;
    if (left && right) { result[i].id = previous[i].id; kept.add(previous[i].id); }
  }
  for (const topic of result) if (!topic.id) topic.id = newId();
  return {topics: result, removed: previous.filter(topic => !kept.has(topic.id))};
}

export function installProgressEditor(u: Upstream) {
  const actions = u.UI.act, edit = actions['pg-edit'], save = actions['pg-save'];
  if (!edit || !save) return () => {};
  actions['pg-edit'] = () => {
    edit();
    const field = document.querySelector<HTMLTextAreaElement>('#pgText');
    if (!field) return;
    field.setAttribute('aria-label','课题与计划课时');
    const instructions = field.previousElementSibling;
    if (instructions) instructions.textContent = '每行一个课题，课题名和计划课时用空格或 Tab 隔开。在原位置改名会沿用完成记录，可直接粘贴教学计划中的两列。';
    const status = document.querySelector<HTMLElement>('#pgInfo')!;
    status.setAttribute('role','status');
    const preview = document.createElement('div');
    preview.className = 'muted';
    preview.style.cssText = 'font-size:12px;margin-top:6px';
    field.after(preview);
    const updatePreview = () => {
      const parsed = u.parseUnits(field.value) as Omit<Topic, 'id'>[];
      const totalHours = parsed.reduce((sum, t) => sum + (Number.isFinite(t.hours) ? t.hours : 0), 0);
      preview.textContent = parsed.length ? `已识别 ${parsed.length} 个课题 · 共 ${totalHours} 课时` : '尚未识别到课题，请每行填写一个课题名';
    };
    updatePreview();
    field.addEventListener('input', () => { status.replaceChildren(); updatePreview(); });
  };
  actions['pg-save'] = () => {
    const field = document.querySelector<HTMLTextAreaElement>('#pgText');
    const status = document.querySelector<HTMLElement>('#pgInfo');
    if (!field || !status) return;
    const entries = u.parseUnits(field.value) as Omit<Topic,'id'>[];
    const invalid = entries.findIndex(topic => Array.from(topic.name).length > 40 || !Number.isFinite(topic.hours) || topic.hours < 0 || topic.hours > 60);
    if (invalid !== -1) {
      status.textContent = '第 ' + (invalid+1) + ' 个课题需要调整：名称最多 40 字，计划课时为 0 至 60。';
      field.focus(); return;
    }
    const {topics,removed} = reconcileTopics(u.S.units,entries,() => u.uid('u'));
    const removedIds = new Set(removed.map(topic=>topic.id));
    const progress = Object.values(u.S.prog) as Record<string,string>[];
    const affected = progress.reduce((total,group) => total + Object.keys(group).filter(id=>removedIds.has(id)).length,0);
    const apply = () => {
      u.S.units = topics;
      for (const group of progress) for (const id of removedIds) delete group[id];
      u.save(); u.UI.closeModal(); u.UI.rerender(); u.UI.toast('已保存 ' + topics.length + ' 个课题');
    };
    if (!removed.length) { apply(); return; }
    const description = document.createElement('p');
    description.textContent = '将移除 ' + removed.length + ' 个原课题（' + removed.slice(0,3).map(topic=>topic.name).join('、') +
      (removed.length>3 ? '等' : '') + '）' + (affected ? '，同时删除 ' + affected + ' 条班级完成记录。' : '。');
    const confirm = document.createElement('button');
    confirm.type = 'button'; confirm.className = 'btn btn-light'; confirm.textContent = '确认移除并保存'; confirm.onclick = apply;
    status.replaceChildren(description,confirm); confirm.focus();
  };
  return () => { actions['pg-edit'] = edit; actions['pg-save'] = save; };
}
