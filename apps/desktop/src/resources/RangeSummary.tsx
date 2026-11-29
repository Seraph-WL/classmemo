import { rangeLabel, type TeachingRange } from "./model";

export function RangeSummary({ ranges }: { ranges?: TeachingRange[] }) {
  if (!Array.isArray(ranges) || !ranges.length) return null;
  return (
    <div className="info-box mb">
      <div>
        <strong>教材与考试范围</strong>
        {ranges
          .filter((range) => range && typeof range.subject === "string")
          .map((range, index) => (
            <div key={index}>
              <p>{rangeLabel(range)}</p>
              {range.syllabus && <p>{range.syllabus}</p>}
              {Array.isArray(range.knowledgePoints) && (
                <p>{range.knowledgePoints.join("、")}</p>
              )}
            </div>
          ))}
      </div>
    </div>
  );
}
