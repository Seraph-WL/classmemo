import { useMemo, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { homeworkOverview, homeworkLabels, markCounts, syncStatusLabel, type Entity } from '@classmemo/shared';
import { Badge, Button, Empty, ErrorNotice, Loading, SearchInput, Select, Sheet } from '../components/common';
import { useMobile, useResource, useOperation } from '../ui/context';
import { useTheme } from '../ui/theme';

const filters = { all: '全部', miss: '未交', none: '未登记', redo: '需订正', ok: '已交', good: '优秀' } as const;
type Filter = keyof typeof filters;
const tones = { ok: 'green', good: 'green', redo: 'orange', miss: 'red', none: 'muted' } as const;

export function HomeworkSheet() {
  const { ui, colors } = useTheme();
  const app = useMobile();
  const op = useOperation();
  const [choice, setChoice] = useState(app.classId || app.classes[0]?.id || '');
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const cls = app.classes.find(c => c.id === choice);
  const data = useResource('homework:' + choice, async () => {
    if (!cls) return [];
    const get = <T,>(method: 'entity.list', params: Record<string, unknown>) => app.request<T>(method, params);
    return homeworkOverview(get, cls as unknown as Entity);
  });
  const current = data.data?.find(item => item.id === selected) || data.data?.[0];
  const counts = current && markCounts(current.students);
  const members = useMemo(() => {
    if (!current) return [];
    const term = query.trim().normalize('NFKC').toLowerCase();
    return current.students.filter(student => (filter === 'all' || (student.mark || 'none') === filter) &&
      (!term || [student.name, student.no].some(value => value.normalize('NFKC').toLowerCase().includes(term))))
      .sort((a, b) => Number(!a.no) - Number(!b.no) || a.no.localeCompare(b.no, 'zh-CN', { numeric: true }) || a.name.localeCompare(b.name, 'zh-CN'));
  }, [current, filter, query]);
  const changeAssignment = (id: string) => { setSelected(id); setFilter('all'); setQuery(''); };
  const sync = app.sync;
  return (
    <Sheet title="作业登记" subtitle="查看本机收到的登记结果" onClose={app.close} scroll={false}>
      <FlatList
        keyboardShouldPersistTaps="handled"
        data={members}
        contentContainerStyle={[ui.content, { gap: 0 }]}
        keyExtractor={student => student.id}
        ListHeaderComponent={
          <View style={[ui.stack, { marginBottom: 8 }]}>
            <Select label="班级" value={choice} options={app.classes.map(c => ({ id: c.id, label: c.data.name }))}
              onChange={id => { setChoice(id); changeAssignment(''); }} />
            {current && counts && (
              <>
                <Select label="作业" value={current.id} options={(data.data || []).map(item => ({
                  id: item.id, label: [item.date, item.title].filter(Boolean).join(' · '),
                }))} onChange={changeAssignment} />
                <SearchInput value={query} onChange={setQuery} placeholder="搜索姓名或学号" />
                <View style={[ui.row, ui.wrap, { gap: 6 }]}>
                  {(Object.keys(filters) as Filter[]).map(key => {
                    const count = key === 'all' ? current.students.length : counts[key];
                    const active = filter === key;
                    if (!count && !active && key !== 'all') return null;
                    return <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }}
                      accessibilityLabel={filters[key] + ' ' + count + ' 人'}
                      onPress={() => setFilter(key)} style={({ pressed }) => ({
                        minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 9,
                        backgroundColor: active ? colors.blueSoft : colors.card, borderWidth: 1,
                        borderColor: active ? colors.blue : colors.line, opacity: pressed ? 0.72 : 1,
                      })}>
                      <Text style={[ui.small, { color: active ? colors.blue : colors.text }]}>{filters[key]} {count}</Text>
                    </Pressable>;
                  })}
                </View>
              </>
            )}
            <View style={[ui.row, ui.between, { flexWrap: 'wrap' }]}>
              <View style={ui.grow}>
                <Text style={ui.small}>{syncStatusLabel(sync)}</Text>
                {!!sync?.lastSyncedAt && <Text style={ui.small}>上次同步 {new Date(sync.lastSyncedAt).toLocaleString()}</Text>}
                {!!sync?.enabled && (sync.pending > 0 || sync.conflicts > 0) && <Text style={ui.small}>{sync.pending} 项待同步 · {sync.conflicts} 项冲突</Text>}
              </View>
              {sync?.enabled && <Button small busy={op.busy} disabled={sync.status === 'syncing'}
                onPress={async () => { await op.run(() => app.request('sync.run')); app.refresh(); }}>立即同步</Button>}
            </View>
            <ErrorNotice error={data.error} retry={data.reload} />
            <ErrorNotice error={op.error} />
          </View>
        }
        renderItem={({ item }) => <View style={[ui.item, { minHeight: 50, paddingVertical: 8 }]}>
          <Text style={[ui.text, ui.grow]}>{[item.no, item.name].filter(Boolean).join(' ')}</Text>
          <Badge tone={tones[item.mark || 'none']}>{item.mark ? homeworkLabels[item.mark] : '未登记'}</Badge>
        </View>}
        ListEmptyComponent={data.error ? undefined : data.loading ? <Loading /> : current ? (
          <Empty title={current.students.length ? '没有符合条件的学生' : '班级名单为空'}
            description={current.students.length ? '可以换个姓名、学号或登记状态。' : '添加或同步学生后即可查看。'}
            action={query || filter !== 'all' ? <Button onPress={() => { setFilter('all'); setQuery(''); }}>查看全部学生</Button> : undefined} />
        ) : <Text style={ui.small}>{cls ? '该班暂无已同步的作业。' : '尚无可查看的班级。'}</Text>}
      />
    </Sheet>
  );
}
