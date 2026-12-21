import { publicLabel, type GreetingPng } from '@classmemo/shared';

export const defaultGreeting = '愿你带着这次的收获，踏实走好下一步。';

// The card renderer only sees one recipient. Do not pass the analytics table, class
// averages or other students' marks to it, including in the all-class export.
export function greetingCardData(
  exam: {name:string; date:string; subject:string},
  person: {name:string; className:string},
  slip: {total:string; scores:{name:string; text:string; full:number}[]},
  message: string,
) {
  return {
    name: publicLabel(person.name, 32), scope: publicLabel(person.className) + '　·　' + publicLabel(exam.subject),
    title: publicLabel(exam.name), date: publicLabel(exam.date, 10), total: publicLabel(slip.total),
    scores: slip.scores.map(p => ({label: publicLabel(p.name), score: publicLabel(p.text) + ' / ' + Number(p.full.toFixed(2))})),
    message: publicLabel(message, 60) || defaultGreeting,
  };
}

export function drawGreeting(card: ReturnType<typeof greetingCardData>): GreetingPng {
  if (card.scores.length > 120) throw Error('本场考试的项目过多，请使用个人 PDF。');
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 862 + card.scores.length * 86;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('无法生成寄语卡，请关闭其他窗口后重试。');
  const paper = '#fcfaf4', green = '#194b40', quiet = '#516b62', gold = '#f5d394';
  const write = (s:string, x:number, y:number, size:number, color:string, width:number, bold=false, right=false) => {
    ctx.fillStyle = color;
    ctx.font = (bold ? '600 ' : '400 ') + size + 'px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = right ? 'right' : 'left';
    ctx.fillText(s, x, y, width);
  };
  const h = canvas.height;
  ctx.fillStyle = paper;
  ctx.fillRect(0,0,1200,h);
  ctx.fillStyle = green;
  ctx.fillRect(0,0,1200,294);
  write('成 长 寄 语', 84,90,32,gold,330,true);
  write(card.date,1116,90,32,paper,350,false,true);
  write(card.name + ' 同学',84,212,72,paper,660,true);
  write(card.scope,1116,212,32,paper,366,false,true);
  write(card.title,84,392,42,green,582,true);
  write(card.total,1116,392,38,green,444,true,true);
  card.scores.forEach((s,i) => {
    const y = 442 + i * 86;
    ctx.fillStyle = '#d9e1d8';
    ctx.fillRect(84,y,1032,2);
    write(s.label,84,y + 57,35,quiet,660);
    write(s.score,1116,y + 57,36,green,332,true,true);
  });
  const noteY = h - 372;
  ctx.fillStyle = '#ebf0e7';
  ctx.beginPath();
  ctx.roundRect(64,noteY,1072,260,24);
  ctx.fill();
  write('老师想对你说',102,noteY + 66,30,quiet,600,true);
  const letters = Array.from(card.message);
  for (let i = 0; i < letters.length; i += 24) write(letters.slice(i,i+24).join(''),102,noteY+124+(i/24)*49,38,green,990);
  write('仅与学生本人及家长分享',84,h-48,26,quiet,900);
  const png = canvas.toDataURL('image/png');
  canvas.width = canvas.height = 0;
  return {name:card.name, png};
}
