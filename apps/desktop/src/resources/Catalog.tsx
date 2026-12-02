import type { TaxonomyTopic } from "@classmemo/shared";
import { QuestionStudio } from "./QuestionStudio";
import { useState } from "react";
import { Download } from "lucide-react";
import { bridge } from "../api";
import { useOperation } from "../hooks";
import {
  Button,
  InlineError,
  Pagination,
  Panel,
} from "../components/ui";
import { clampPage } from "../components/Pagination";
import { downloadPaper } from "./official-download";
import {
  type Extension,
  type LibraryResource,
  type ResourceSelection,
} from "./model";
import { practicePacks, practiceSheet } from "./practice";
import { installPractice, installedPracticeVersion } from "./practice-install";

export function ResourceCatalog({
  selection,
  library,
  onSaved,
  onBooks,
  onTopic,
}: {
  selection: ResourceSelection;
  library: Extension<LibraryResource>[];
  onSaved: () => void;
  onBooks: () => void;
  onTopic: (topic: TaxonomyTopic) => void;
}) {
  const [packPage, setPackPage] = useState(0);
  const [allPacks, setAllPacks] = useState(false);
  const op = useOperation();
  const { subject, stage } = selection;
  const packs = practicePacks.filter(
    (p) => allPacks || (p.range.stage === stage && p.range.subject === subject),
  );
  const firstPack = clampPage(packPage, packs.length, 8) * 8;
  const change = async (action: () => Promise<unknown>, message = "已加入本地资料库") => {
    if (await op.run(action, message)) onSaved();
  };
  return (
    <>
      <QuestionStudio
        selection={selection}
        library={library}
        download={paper => downloadPaper(paper, selection)}
        onSaved={onSaved}
        onTopic={onTopic}
      />
      <div className="book-entry">
        <span>教材与课程标准</span>
        <Button small onClick={onBooks}>打开教材书架</Button>
      </div>
      <Panel
        padded
        title="原创练习包"
        className="mt"
        action={
          <Button small onClick={() => { setAllPacks(!allPacks); setPackPage(0); }}>
            {allPacks ? "仅看本学科" : "全部练习包"}
          </Button>
        }
      >
        {!packs.length && (
          <p>本学科尚无内置原创包。可选择其他学科，或导入自有练习。</p>
        )}
        {packs.slice(firstPack, firstPack + 8).map((pack) => {
          const installed = installedPracticeVersion(library.find(row => row.data.key === pack.id));
          const current = installed >= pack.version;
          return (
            <div className="resource-row" key={pack.id}>
              <div>
                <strong>{pack.title}</strong>
                <p>
                  {pack.range.grade} · {pack.range.subject} ·{" "}
                  {pack.questions.length} 道原创题及解析
                </p>
              </div>
              <div className="button-group">
                <Button
                  small
                  onClick={() =>
                    void op.run(() =>
                      bridge().printDocument({
                        html: practiceSheet(pack),
                        format: "pdf",
                        title: pack.title + " · 练习与答案",
                      }),
                    )
                  }
                >
                  导出练习 PDF
                </Button>
                <Button
                  small
                  icon={Download}
                  disabled={current || op.busy}
                  onClick={() => void change(() => installPractice(pack), installed ? "已补充本地练习包" : "已加入本地资料库")}
                >
                  {current ? "已入库" : installed ? "更新本地练习包" : "安装到本机"}
                </Button>
              </div>
            </div>
          );
        })}
        {packs.length > 8 && <Pagination label="原创练习包分页" page={packPage} unit="套" pageSize={8} total={packs.length} onChange={setPackPage} />}
      </Panel>
      <InlineError error={op.error} />
      {op.busy && (
        <div aria-live="polite" className="info-box mt-sm">
          正在准备本地资料，请稍候…
        </div>
      )}
    </>
  );
}
