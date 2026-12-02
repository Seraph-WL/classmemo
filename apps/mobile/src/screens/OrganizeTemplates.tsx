import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { FilePlus2, Import, Pencil } from "lucide-react-native";
import { useTheme } from "../ui/theme";
import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import {
  defaultOrganizeTemplates,
  importLegacyTemplates,
  isBuiltinTemplate,
  removeOrganizeTemplate,
  templateEntityId,
  templateWrite,
  workspaceTemplates,
  type Entity,
  type OrganizeTemplate,
  type OrganizeTemplates,
} from "@classmemo/shared";
import {
  Button,
  Card,
  ErrorNotice,
  Input,
  Loading,
  Select,
  Sheet,
} from "../components/common";
import {
  useCloseGuard,
  useMobile,
  useOperation,
  useResource,
} from "../ui/context";

type TemplateSource = { row: Entity | null; config: OrganizeTemplates };

export function OrganizeTemplatesSheet() {
  const { ui } = useTheme();
  const app = useMobile();
  const data = useResource(
    "record-organize-templates",
    async (): Promise<TemplateSource> => {
      const row = await app.request<Entity | null>("entity.get", {
        id: templateEntityId,
      });
      return { row, config: workspaceTemplates(row) };
    },
  );
  const op = useOperation();
  const working = useRef(false);
  const [draft, setDraft] = useState<{
    source: TemplateSource;
    original?: OrganizeTemplate;
    value: OrganizeTemplate;
  }>();
  const [committed, setCommitted] = useState<TemplateSource>();
  const source =
    committed &&
    (committed.row?.revision ?? 0) > (data.data?.row?.revision ?? 0)
      ? committed
      : data.data;
  const updateDraft = (next: typeof draft) => {
    if (!working.current) setDraft(next);
  };
  const config = source?.config;
  const active = config?.templates.find((t) => t.id === config.activeId);
  const edit = (original?: OrganizeTemplate) => {
    if (source && !working.current)
      setDraft({
        source,
        original,
        value: original || { id: Crypto.randomUUID(), name: "", body: "" },
      });
  };
  const save = async (
    row: Entity | null,
    prepare: () =>
      | OrganizeTemplates
      | undefined
      | Promise<OrganizeTemplates | undefined>,
  ) => {
    if (working.current) return;
    working.current = true;
    try {
      await op.run(async () => {
        const next = await prepare();
        if (!next) return false;
        const write = templateWrite(next, row);
        let saved: Entity;
        if (write.method === "entity.put")
          saved = await app.request<Entity>(write.method, write.params);
        else {
          const result = await app.request<{ results: Entity[] }>(
            write.method,
            write.params,
          );
          saved = result.results[result.results.length - 1];
        }
        setCommitted({ config: workspaceTemplates(saved), row: saved });
        setDraft(undefined);
        app.refresh();
        return true;
      }, "整理模板已保存");
      data.reload();
    } finally {
      working.current = false;
    }
  };
  const dirty = !!draft &&
    (draft.value.name !== (draft.original?.name || "") || draft.value.body !== (draft.original?.body || ""));
  const close = useCloseGuard(dirty);
  const returnToList = useCloseGuard(dirty, () => updateDraft(undefined));
  const stale =
    draft && (draft.source.row?.revision ?? 0) !== (source?.row?.revision ?? 0);
  return (
    <Sheet
      title={draft ? draft.original ? "编辑模板" : "新建模板" : "AI 整理模板"}
      subtitle={draft ? undefined : "整理课堂记录时，会使用这里选定的要求。"}
      footer={draft ? <Button
              tone="primary"
              busy={op.busy}
              onPress={() =>
                save(draft.source.row, () => ({
                  ...draft.source.config,
                  templates: draft.original
                    ? draft.source.config.templates.map((t) =>
                        t.id === draft.value.id ? draft.value : t,
                      )
                    : [...draft.source.config.templates, draft.value],
                }))
              }
            >
              保存模板
            </Button> : undefined}
      busy={op.busy}
      onClose={() => {
        if (!working.current) return close();
      }}
    >
      <ErrorNotice error={op.error || data.error} retry={data.reload} />
      {data.loading && !source && <Loading />}
      {config &&
        source &&
        (draft ? (
          <Card>
            <Input
              label="模板名称"
              editable={!op.busy}
              value={draft.value.name}
              onChangeText={(name) =>
                updateDraft({ ...draft, value: { ...draft.value, name } })
              }
            />
            <Input
              label="整理要求"
              multiline
              style={{ minHeight: 144 }}
              placeholder="例如：按学生归纳课堂表现，保留发言和日期。"
              editable={!op.busy}
              value={draft.value.body}
              onChangeText={(body) =>
                updateDraft({ ...draft, value: { ...draft.value, body } })
              }
            />
            <Button disabled={op.busy} onPress={returnToList}>
              返回模板列表
            </Button>
            {op.error && stale && (
              <Button
                disabled={op.busy}
                onPress={() =>
                  edit(config.templates.find((t) => t.id === draft.value.id))
                }
              >
                重新载入编辑
              </Button>
            )}
            {isBuiltinTemplate(draft.value.id) ? (
              <Button
                disabled={op.busy}
                onPress={() =>
                  updateDraft({
                    ...draft,
                    value: defaultOrganizeTemplates().templates.find(
                      (t) => t.id === draft.value.id,
                    )!,
                  })
                }
              >
                恢复默认内容
              </Button>
            ) : (
              draft.original && (
                <Button
                  tone="danger"
                  disabled={op.busy}
                  onPress={() =>
                    save(draft.source.row, async () => {
                      const next = removeOrganizeTemplate(
                        draft.source.config,
                        draft.value.id,
                      );
                      const nextName = next.templates.find(
                        (t) => t.id === next.activeId,
                      )!.name;
                      if (
                        await app.confirm({
                          title: "删除整理模板？",
                          message: `删除后将使用「${nextName}」。`,
                          label: "删除",
                          danger: true,
                        })
                      )
                        return next;
                    })
                  }
                >
                  删除模板
                </Button>
              )
            )}
          </Card>
        ) : (
          <View style={ui.stack}>
            <Card>
            {op.busy ? (
              <Button disabled>正在保存模板…</Button>
            ) : (
              <Select
                label="启用模板"
                value={config.activeId}
                options={config.templates.map((t) => ({
                  id: t.id,
                  label: t.name,
                }))}
                onChange={(id) => {
                  if (id !== config.activeId)
                    void save(source.row, () => ({ ...config, activeId: id }));
                }}
              />
            )}
            {active && <Text numberOfLines={4} style={ui.text}>{active.body}</Text>}
            <Button icon={Pencil} disabled={op.busy} onPress={() => edit(active)}>
              编辑启用模板
            </Button>
            </Card>
            <Button icon={FilePlus2} disabled={op.busy} onPress={() => edit()}>
              新建模板
            </Button>
            <Button
              icon={Import}
              disabled={op.busy}
              onPress={() =>
                save(source.row, async () => {
                  const picked = await DocumentPicker.getDocumentAsync({
                    type: "application/json",
                    copyToCacheDirectory: true,
                  });
                  if (picked.canceled) return;
                  const uri = picked.assets[0]?.uri;
                  if (!uri) throw Error("未读取到所选文件，请重新选择。");
                  const contents = await new File(uri).text();
                  let imported: unknown;
                  try { imported = JSON.parse(contents); }
                  catch { throw Error("文件不是有效的 JSON，请选择旧版导出的配置文件。"); }
                  return importLegacyTemplates(imported, config);
                })
              }
            >
              导入旧版整理模板
            </Button>
          </View>
        ))}
    </Sheet>
  );
}
