import { useState } from "react";
import { Plus, Presentation } from "lucide-react";
import type { LessonData } from "@classmemo/shared";
import { useApp } from "../app-context";
import { useDebounced, useEntities } from "../hooks";
import { Button, EmptyState, PageHeader, Pagination, Panel, ResourceBody, SearchField } from "../components/ui";

// A deck lives on its lesson. Reuse the lesson ID so reopening or exporting
// an existing deck never creates a second lesson for the same period.
export function CoursewareLibrary() {
  const app = useApp();
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const query = useDebounced(search);
  const lessons = useEntities<LessonData>("lesson", {
    query: query.trim() || undefined,
    filters: { lessonPlansOnly: true },
    limit: 20,
    offset: page * 20,
  });
  const empty = !lessons.error && lessons.data?.total === 0 && !query.trim() && !search;
  const create = <Button icon={Plus} tone="primary" onClick={() => void app.navigate({ page: "courseware" })}>新建课件</Button>;
  return (
    <>
      <PageHeader
        title="课件"
        description={empty ? undefined : "打开已有课件，或从一节备课开始制作。"}
        actions={!empty && create}
      />
      {empty ? <Panel className="courseware-empty">
        <EmptyState icon={Presentation} title="还没有课件"
          description="可以从这里新建课件，也可以在周课表中选择一节课，边备课边制作。"
          action={create} />
      </Panel> : <Panel
        title="备课与课件"
        action={
          <SearchField
            value={search}
            label="搜索备课与课件"
            placeholder="搜索课题或备课内容"
            onChange={(value) => {
              setSearch(value);
              setPage(0);
            }}
          />
        }
      >
        <div className="panel-body">
          <ResourceBody resource={lessons}>
            {({ items, total }) => (
              <>
                {items.map(({ id, data }) => {
                  const count = data.slides?.length;
                  const cls = app.classes.find((c) => c.id === data.classId)?.data.name;
                  return (
                    <div className="list-row" key={id}>
                      <div className="row-main">
                        <strong>{data.title}</strong>
                        <div className="row-subtitle">
                          {[data.date, data.startTime, cls, data.subject, count && count + " 页"]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </div>
                      <Button
                        small
                        onClick={() =>
                          void app.navigate({ page: "courseware", id, classId: data.classId })
                        }
                      >
                        {count ? "打开课件" : "制作课件"}
                      </Button>
                    </div>
                  );
                })}
                {!items.length && (
                  <EmptyState compact icon={Presentation} title="没有找到相关课程"
                    action={<Button onClick={() => { setSearch(""); setPage(0); }}>清除搜索</Button>} />
                )}
                <Pagination page={page} total={total} pageSize={20} unit="节" onChange={setPage} />
              </>
            )}
          </ResourceBody>
        </div>
      </Panel>}
    </>
  );
}
