export interface ZhitiPaper {
  key: string;
  title: string;
  subject: string;
  grade: string;
  year?: number;
  questions: { key: string; number: number }[];
}

export interface ZhitiCatalog {
  token: string;
  papers: ZhitiPaper[];
  issues: string[];
}
