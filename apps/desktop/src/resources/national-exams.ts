import examIndex from "./exam-index.json";
import communityExams from "./community-exams.json";

const publishers: Record<string, { repo: string; ref: string; rights: string }> = {
  physics: {
    repo: "deekur/gaokaophysics",
    ref: "5f5a32aeac0ab3fc61fb762e8be8d2b2f8b09219",
    rights: "整理版限非商业使用（CC BY-NC 4.0），原题权利归命题方或出版方",
  },
  chinese: {
    repo: "Zaxaerith/GaokaoCHN",
    ref: "6bcdca74ef2f23d3ace9b9f0242d8ab4a1ff161a",
    rights: "试题再发布授权待核",
  },
  english: {
    repo: "Zaxaerith/GaokaoENG",
    ref: "6c87200f1ecbadc1b248ddf9347825c33ebfd888",
    rights: "试题再发布授权待核",
  },
  collection: {
    repo: "qingshuo/China-Gaokao-Papers-Collection",
    ref: "b33ea3dd5427afa963a944808d3a6c0183fc454e",
    rights: "试题再发布授权待核",
  },
};

export type IndexEntry = {
  year: number;
  paper: string;
  regions: string;
  subject: string;
  links: Record<string, string>;
  community?: {
    publisher: string;
    rights: string;
    coverage: string;
    url: string;
    format: string;
    pages?: number;
  };
};

const key = (year: number, subject: string, paper: string) =>
  [year, subject, paper].join("/");

const originalEntries: IndexEntry[] = examIndex.map((row) => ({
  ...row,
  links: Object.fromEntries(Object.entries(row.links).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  )),
}));
const remaining = new Map(originalEntries.map((row) => [key(row.year, row.subject, row.paper), row]));

const additions: IndexEntry[] = communityExams.map((file) => {
  const source = publishers[file.source];
  const path = file.path.split("/").map(encodeURIComponent).join("/");
  const links: Record<string, string> = {};
  for (const name of file.also ?? []) {
    const id = key(file.year, file.subject, name);
    const original = remaining.get(id);
    if (!original) continue;
    for (const [label, url] of Object.entries(original.links)) {
      const prefix = (file.also?.length ?? 0) > 1 ? name + " · " : "";
      links[prefix + label] = url;
    }
    remaining.delete(id);
  }
  return {
    year: file.year,
    paper: file.paper,
    subject: file.subject,
    regions: file.regions,
    links,
    community: {
      publisher: source.repo,
      rights: source.rights,
      coverage: file.coverage,
      format: file.path.split(".").at(-1)!.toUpperCase(),
      pages: file.pages,
      url: "https://github.com/" + source.repo + "/blob/" + source.ref + "/" + path,
    },
  };
});

export const nationalEntries = [...additions, ...remaining.values()];
