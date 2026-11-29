import { useState } from 'react';
import { Text, View } from 'react-native';
import { homeworkOverview, homeworkLabels, markCounts, type Entity } from '@classmemo/shared';
import { Sheet, Select, Button, Card, ErrorNotice, Loading } from '../components/common';
import { useMobile, useResource, useOperation } from '../ui/context';
import { useTheme } from '../ui/theme';

export function HomeworkSheet() {
  const { ui } = useTheme();
  const app = useMobile(),
    op = useOperation();
  const [choice, setChoice] = useState(app.classId || app.classes[0]?.id || '');
  const [selected, setSelected] = useState('');
  const cls = app.classes.find((c) => c.id === choice);
  const data = useResource('homework:' + choice, async () => {
    if (!cls) return [];
    const get = <T,>(method: 'entity.list', params: Record<string, unknown>) => app.request<T>(method, params);
    return homeworkOverview(get, cls as unknown as Entity);
  });
  const current = data.data?.find((item) => item.id === selected) || data.data?.[0];
  const counts = current && markCounts(current.students);
  const sync = app.sync;
  return (
    <Sheet title="作业登记" subtitle="查看此手机已保存的班级名单和登记结果" onClose={app.close}>
      <Select
        label="班级"
        value={choice}
        options={app.classes.map((c) => ({ id: c.id, label: c.data.name }))}
        onChange={(id) => {
          setChoice(id);
          setSelected('');
        }}
      />
      <Card>
        <Text style={ui.heading}>同步状态</Text>
        <Text style={ui.small}>
          {!sync
            ? '正在读取同步状态'
            : !sync.enabled
              ? '本机离线查看 · 尚未配置设备同步'
              : sync.status === 'error'
                ? '同步失败 · 当前显示本机记录'
                : sync.status === 'syncing'
                  ? '正在同步'
                  : '已启用设备同步'}
          {sync?.lastSyncedAt ? ' · 上次同步 ' + new Date(sync.lastSyncedAt).toLocaleString() : ''}
        </Text>
        {sync?.enabled && (
          <>
            <Text style={ui.small}>
              {sync.pending} 项待同步 · {sync.conflicts} 项冲突
            </Text>
            <Button
              small
              disabled={op.busy}
              onPress={() => {
                void op.run(() => app.request('sync.run')).then(app.refresh);
              }}
            >
              立即同步
            </Button>
          </>
        )}
      </Card>
      <ErrorNotice error={data.error || op.error} />
      {data.loading ? (
        <Loading />
      ) : current && counts ? (
        <>
          <Select
            label="作业"
            value={current.id}
            options={(data.data || []).map((item) => ({ id: item.id, label: item.date + ' · ' + item.title }))}
            onChange={setSelected}
          />
          <Card>
            <Text style={ui.heading}>{current.title}</Text>
            <Text style={ui.small}>
              {current.className} · {current.students.length} 人
            </Text>
            <Text style={ui.text}>
              {Object.entries(homeworkLabels)
                .map(([k, v]) => v + ' ' + counts[k as keyof typeof homeworkLabels])
                .concat('未登记 ' + counts.none)
                .join(' · ')}
            </Text>
            {current.students
              .slice()
              .sort((a, b) => a.no.localeCompare(b.no, 'zh-CN', { numeric: true }))
              .map((s) => (
                <View style={[ui.item, ui.between]} key={s.id}>
                  <Text style={ui.text}>
                    {s.no} {s.name}
                  </Text>
                  <Text style={ui.small}>{s.mark ? homeworkLabels[s.mark] : '未登记'}</Text>
                </View>
              ))}
          </Card>
        </>
      ) : (
        !data.error && <Text style={ui.small}>{cls ? '该班暂无已同步的作业。' : '尚无可查看的班级。'}</Text>
      )}
    </Sheet>
  );
}
