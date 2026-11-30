import originalLessons from "./original-lessons.json";
import { supplementalUnits, rainfallAdditions, type OriginalExercise } from "./supplemental-practice";
import type { QuestionData } from "@classmemo/shared";
import { difficultyLabels } from "../api";
import type { Stage, TeachingRange } from "./model";

export interface PracticePack {
  id: string;
  title: string;
  range: TeachingRange;
  version: number;
  questions: (QuestionData & { practiceKey?: string })[];
}
type Exercise = [stem: string, answer: string, explanation: string];

function pack(
  id: string,
  stage: Stage,
  grade: string,
  subject: string,
  title: string,
  points: string[],
  exercises: Exercise[],
  additions: OriginalExercise[] = [],
  version = 1,
): PracticePack {
  return {
    id,
    title,
    version,
    range: {
      stage,
      grade,
      subject,
      chapter: title,
      edition: "校本专题",
      volume: "专题",
      syllabus: points.join("、"),
      knowledgePoints: points,
    },
    questions: [...exercises.map(([stem, answer, explanation]) => ({
      type: "short" as const,
      stem,
      answer,
      explanation,
      knowledgePoints: points,
    })), ...keyedExercises(title, additions)],
  };
}

function keyedExercises(title: string, exercises: OriginalExercise[]) {
  return exercises.map(({ key, ...question }) => ({
    ...question, practiceKey: key, source: "ClassMemo 原创练习 · " + title + " · AI 辅助审校",
  }));
}

// Original classroom activities. The electronic textbooks and exam catalogues carry their own source labels.
export const practicePacks: PracticePack[] = [
  pack(
    "primary-length",
    "小学",
    "三年级",
    "数学",
    "教室里的周长",
    ["长度单位", "长方形的周长"],
    [
      [
        "长方形展示板长 80 厘米，宽 45 厘米。沿四边各贴一次纸条，需要多少厘米？",
        "250 厘米。",
        "两条长边共 160 厘米，两条短边共 90 厘米。",
      ],
      [
        "用 24 根同样长的小棒围一个长方形，每边至少 1 根。长边用 8 根，短边用几根？",
        "4 根。",
        "一条长边与一条短边共用 24 ÷ 2 = 12 根。",
      ],
      [
        "两块边长 3 分米的正方形垫子沿一条边拼在一起，拼成图形的周长是多少？",
        "18 分米。",
        "外轮廓长 6 分米、宽 3 分米。拼接处的边在里面。",
      ],
    ],
  ),
  pack(
    "primary-verbs",
    "小学",
    "四年级",
    "语文",
    "用动作写一个场景",
    ["动词", "动作描写"],
    [
      [
        "“小舟走过水面，留下两道波纹。”把“走过”换成更贴切的动词，并说明理由。",
        "示例：小舟划过水面。“划过”让人想到船沿水面前行。",
        "联系“小舟”和“波纹”判断动词是否贴合。",
      ],
      [
        "用“探、缩、跳”写一只青蛙在岸边的动作。",
        "示例：青蛙探出头，缩了缩后腿，一下跳进池里。",
        "三个动作要由同一对象依次完成。",
      ],
      [
        "“风很大。”不直接使用“大”，借两种物体的动作来写风。",
        "示例：旗子绷得笔直，树梢压低又弹起。",
        "动作要能成为读者判断风力的依据。",
      ],
    ],
  ),
  pack(
    "primary-english",
    "小学",
    "五年级",
    "英语",
    "描述每日安排",
    ["一般现在时", "时间表达"],
    [
      [
        "Complete the sentence: Mia ___ (walk) to school at seven.",
        "walks",
        "一般现在时的主语 Mia 是第三人称单数。",
      ],
      [
        "A club begins at 4:15 p.m. Write a question asking for its start time.",
        "What time does the club begin?",
        "用 does 构成疑问句，begin 用原形。",
      ],
      [
        "Read: “Leo reads before dinner. He rides his bike after dinner.” What does Leo do first?",
        "He reads first.",
        "Before dinner 表示在晚饭前，早于 after dinner。",
      ],
    ],
  ),
  pack(
    "primary-water",
    "小学",
    "四年级",
    "科学",
    "记录雨量",
    ["观测", "比较数据"],
    [
      [
        "两个同样的直筒量杯，一个放在空地，一个放在屋檐下接滴水。哪个更适合测降雨量？",
        "空地上的量杯。",
        "屋檐汇集了更大面积上的雨水，会影响测量。",
      ],
      [
        "某天雨量 12 毫米，次日 7 毫米，两天合计多少？",
        "19 毫米。",
        "逐日记录相同地点的降水深度后相加。",
      ],
      [
        "为连续五天的雨量设计表头。",
        "示例：日期、地点、测量时段、雨量（毫米）、备注。",
        "写出单位并保持观测时间和地点一致，便于比较。",
      ],
    ],
    rainfallAdditions,
    2,
  ),
  pack(
    "middle-algebra",
    "初中",
    "七年级",
    "数学",
    "用方程解释数量关系",
    ["一元一次方程", "等量关系"],
    [
      [
        "美术组用去 12 张卡纸，剩下的平均分给 5 人，每人 8 张。原有多少张？",
        "52 张。",
        "设原有 x 张，(x−12)/5=8，求得 x=52。",
      ],
      [
        "两份复印报价分别为固定费 6 元加每页 0.2 元，以及无固定费每页 0.5 元。印多少页费用相同？",
        "20 页。",
        "建立 6+0.2x=0.5x。解得 x=20，代回均为 10 元。",
      ],
      [
        "某同学把 3(x−2)=12 化成 3x−2=12。找出错误并给出正确答案。",
        "括号内两项都要乘 3。x=6。",
        "先除以 3 得 x−2=4，也可展开为 3x−6=12。",
      ],
      [
        "设计一个实际问题，能用 2x+5=19 表示，并解释 x。",
        "示例：买两本同价笔记本与一支 5 元笔，共 19 元。x 是单本价格，等于 7 元。",
        "变量和常数要有对应含义，两边的计量单位相同。",
      ],
    ],
  ),
  pack(
    "middle-graph",
    "初中",
    "八年级",
    "物理",
    "从路程表读运动",
    ["平均速度", "数据解释"],
    [
      [
        "小车在 0、2、4 秒时分别距起点 0、3、8 米，全程平均速度是多少？",
        "2 米/秒。",
        "平均速度为总路程除以总时间，8÷4=2。题中默认沿直线向前运动。",
      ],
      [
        "小车沿直线向前，前 2 秒走 3 米，后 2 秒走 5 米。哪一段平均速度大？",
        "后 2 秒。",
        "两段时间相同，后一段的路程更长。",
      ],
      [
        "一辆车行驶 100 米后等灯 10 秒，又向前开 100 米。计算全程平均速度时，等灯的 10 秒应如何处理？",
        "计入总时间。",
        "研究全过程时，停车也是从出发到到达的一部分。",
      ],
    ],
  ),
  pack(
    "middle-history",
    "初中",
    "八年级",
    "历史",
    "辨读地方史料",
    ["史料类型", "史料互证"],
    [
      [
        "研究百年前一条街的商业活动，有当时的店铺收据和当代小说两份材料。哪份更能证明一次交易？说明理由。",
        "原始收据。若来源可靠，可证明特定时间、买卖双方或货物的交易信息。",
        "证据与问题需要对应，小说包含创作成分。",
      ],
      [
        "旧照片上有火车站招牌，但没有日期。要确定拍摄年代，还要查哪些材料？",
        "示例：车站建造和改名记录、原始相册题注、同地点有日期的照片。",
        "用独立材料比对细节，缩小可能年代。",
      ],
      [
        "两位亲历者对同一场集会的人数估计不同，能否只选较大的数字？",
        "不能。应比较观察位置、记录时间与目的，并查验同时期的其他材料。",
        "回忆会受视角和时间影响。结论可以保留合理区间。",
      ],
    ],
  ),
  pack(
    "high-function",
    "高中",
    "高一",
    "数学",
    "用函数比较方案",
    ["分段函数", "模型适用范围"],
    [
      [
        "设备租费每天 18 元，租满 5 天时全部天数改按每天 15 元。设天数 n 为正整数，写费用函数并求租 6 天的费用。",
        "1≤n<5 时为 18n，n≥5 时为 15n。租 6 天为 90 元。",
        "注意优惠适用于全部天数，切换条件包含第 5 天。",
      ],
      [
        "某容器中水量 V(t)=36−3t（升），t 从开始放水时起按分钟计。模型最多适用到哪一分钟？",
        "第 12 分钟。",
        "水量不能为负，要求 36−3t≥0 且 t≥0。",
      ],
      [
        "在 [0,4] 上，f(x)=x(4−x)。不使用导数求最大值及其对应的 x。",
        "x=2 时，最大值为 4。",
        "配方 f(x)=4−(x−2)²，等号在区间内可以取得。",
      ],
    ],
  ),
  pack(
    "high-english",
    "高中",
    "高一",
    "英语",
    "从限定词判断论点",
    ["证据范围", "段落主旨"],
    [
      [
        "Read: “Of the 24 volunteers, 18 finished the course.” Does this show that most teenagers finish the course? Explain.",
        "No. The data describe 24 volunteers, not a representative sample of teenagers.",
        "区分样本和想要讨论的人群。",
      ],
      [
        "Rewrite “All students prefer recordings” to reflect a survey in which 30 of 40 respondents chose recordings.",
        "In this survey, 30 of the 40 respondents preferred recordings.",
        "限定范围并保留数量，避免把观察推广到所有学生。",
      ],
      [
        "Choose the stronger evidence for a claim about library use: opening hours or weekly visitor counts? Why?",
        "Weekly visitor counts directly measure visits. Opening hours indicate availability.",
        "证据应直接测量论点涉及的现象。",
      ],
    ],
  ),
  pack(
    "high-geography",
    "高中",
    "高一",
    "地理",
    "比较地表温度",
    ["地表特征", "控制变量"],
    [
      [
        "同一晴天正午测得校园草地 28℃、水泥地 40℃。能否用此证明附近所有城市都更热？",
        "不能。一次局地测量只能描述当时的地点，且地表温度不同于气温。",
        "明确观测对象、空间尺度和时间尺度。",
      ],
      [
        "比较遮阴对地表温度的影响时，除了遮阴还应尽量控制哪两项条件？",
        "示例：地表材料、测量时刻。",
        "控制水分、仪器高度和方法也有助于减小干扰。",
      ],
      [
        "两点地表温度从早晨 21℃、22℃变为午间 28℃、39℃。分别计算升温幅度。",
        "分别升高 7℃、17℃。",
        "用午间值减去各自早晨值，避免用绝对温度替代变化幅度。",
      ],
    ],
  ),
  ...originalLessons.map((row) =>
    pack(
      row.id,
      row.stage as Stage,
      row.grade,
      row.subject,
      row.title,
      row.points,
      row.exercises as Exercise[],
    ),
  ),
  ...supplementalUnits.map((item) => {
    const points = [...new Set(item.exercises.flatMap(exercise => exercise.knowledgePoints))];
    return pack(item.id, item.stage, item.grade, item.subject, item.title, points, [], item.exercises);
  }),
];

export function practiceSheet(pack: PracticePack): string {
  const safe = (text: string) =>
    text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const exercise = pack.questions
    .map(
      (question, index) =>
        "<section><h3>" +
        (index + 1) +
        ". " +
        safe(question.stem) +
        "</h3>" +
        (question.options || []).map((option, i) => "<p>" + String.fromCharCode(65 + i) + ". " + safe(option) + "</p>").join("") +
        '<div class="lines"></div></section>',
    )
    .join("");
  const solutions = pack.questions
    .map(
      (q, i) =>
        "<section><h3>" +
        (i + 1) +
        ". " +
        safe(q.answer) +
        "</h3><p>" +
        safe(q.explanation || "") + "</p>" +
        (q.difficulty ? "<small>" + difficultyLabels[q.difficulty] + " · " + safe((q.knowledgePoints || []).join("、")) + "</small>" : "") +
        "</section>",
    )
    .join("");
  return (
    "<style>@page{size:A4;margin:18mm}body{font:12pt/1.65 system-ui;color:#222}header{border-bottom:2px solid #333}h1{font-size:24pt}h3{font-size:12pt}section{break-inside:avoid}.lines{height:16mm;border-bottom:1px solid #aaa}.answers{break-before:page}</style><header><p>ClassMemo 原创练习 · " +
    safe(pack.range.grade + " " + pack.range.subject) +
    "</p><h1>" +
    safe(pack.title) +
    "</h1><p>" +
    safe(pack.range.knowledgePoints.join(" · ")) +
    "</p></header>" +
    exercise +
    '<div class="answers"><h1>参考答案与解析</h1>' +
    solutions +
    "</div>"
  );
}
