export interface LegacyImportResult {
  imported: number;
  skipped: number;
  preservedCandidates: number;
  backupPath: string;
  warnings: string[];
}

export function parseLegacyImportResult(value: unknown): LegacyImportResult | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.imported !== "number" || typeof item.skipped !== "number" || typeof item.backupPath !== "string" || !Array.isArray(item.warnings)) return undefined;
  return { imported: item.imported, skipped: item.skipped, preservedCandidates: typeof item.preservedCandidates === "number" ? item.preservedCandidates : 0, backupPath: item.backupPath, warnings: item.warnings.filter((warning): warning is string => typeof warning === "string") };
}

export function LegacyImportReport({ result }: { result: LegacyImportResult }) {
  return <div className="stack">
    <p>新增 {result.imported} 项，跳过 {result.skipped} 项已导入内容，保留 {result.preservedCandidates} 项待确认候选。</p>
    <div><h3>旧数据库备份</h3><p className="subtle mt-sm" style={{ overflowWrap: "anywhere" }}>{result.backupPath}</p></div>
    {result.warnings.length ? <div role="alert"><h3>需要检查的原始材料</h3><ul className="mt-sm">{result.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul><p className="field-hint mt-sm">未复制的音频需要从原设备找回。已经导入的文字可以继续使用。</p></div> : <p className="subtle">本次导入没有报告遗漏的原始材料。</p>}
  </div>;
}
