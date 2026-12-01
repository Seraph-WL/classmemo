import type { Reading } from './shelf';

const original = { label: 'ClassMemo 编写' };
export const englishReadings: Reading[] = [
  {
    title: 'The Red Pencil', author: 'ClassMemo', stage: '小学', lang: 'en', curriculum: '校园生活 · 共读短文', source: original,
    paragraphs: ['Ming has two pencils. One is red. One is blue. At the next desk, Lin opens her pencil box. It is empty.',
      'Ming puts the red pencil on her desk. Lin draws a little red bird on a card. At the end of class, she gives Ming the pencil and the card.'],
    question: 'Lin 收到了什么，又送回了什么？两人分角色，用一句英语把送卡片的场景演出来。',
    clue: '试着用 “Here is your pencil.” 开头，再说说卡片是给谁的。',
  },
  {
    title: 'One More Chair', author: 'ClassMemo', stage: '初中', lang: 'en', curriculum: '班级生活 · 共读短文', source: original,
    paragraphs: ['On Monday, Mei counted eight children at the reading club and put eight chairs in a circle. A new boy stopped at the door. He held a book against his chest but did not come in.',
      'Mei moved her chair a little to the left. Sam moved his to the right. Between them there was room for one more chair. “What are you reading?” asked Mei. The boy sat down and opened his book to a map.'],
    question: '先找两处动作，再用自己的话回答：How did the children invite the boy to join them?',
    clue: '试着从 moved 和 opened 开始复述。哪一个动作是新同学做的？',
  },
  {
    title: 'The Hour We Moved', author: 'ClassMemo', stage: '高中', lang: 'en', curriculum: '校园观察 · 共读短文', source: original,
    paragraphs: ['Our club had a theory about the empty library on Wednesday afternoons. Students, we decided, had stopped reading for pleasure. We drew up a colourful poster and pinned it to the door. The following Wednesday, the room was just as quiet.',
      'Then the librarian asked us to count visitors on Thursday. Sixteen students arrived before the bell had finished ringing. It turned out that choir practice and two school teams met on Wednesdays. We moved our reading hour to Thursday and left the poster where it was.',
      'At our next meeting, I crossed out the first line of our report. I could count the empty chairs. I could not, from those chairs alone, tell what anyone thought about books.'],
    question: 'Which observation made the club change its explanation? Give another possible reason for an empty room, and say how you would test it.',
  },
  {
    title: 'The Secret Garden', author: 'Frances Hodgson Burnett', stage: '初中', curriculum: '英文名著 · ClassMemo 导读',
    source: { label: 'Standard Ebooks 英文原著', url: 'https://standardebooks.org/ebooks/frances-hodgson-burnett/the-secret-garden' },
    paragraphs: ['读到玛丽在庄园里看到知更鸟时，先画出她和鸟的位置。继续读到花园钥匙出现，追一追那只鸟如何把她的目光从一个地方引向另一个地方。',
      '做一张观察卡，左边写 what Mary sees，右边写 what Mary thinks。每读一章，只添一条最能表现她变化的记录。'],
    question: '哪一次观察让玛丽自己采取了行动？用一个英文动词开始你的回答。',
  },
  {
    title: 'Making friends', author: 'ClassMemo 导读', stage: '小学', curriculum: '人教 PEP 英语三年级上册 · Unit 1',
    source: { label: '人教社单元配套听读', url: 'https://www.pep.com.cn/zslth/yyptzy/xypep/3s/' },
    paragraphs: ['在人教社配套页选 Unit 1，再打开 A Let’s talk。第一遍听问候，第二遍和同伴轮流接话，最后换上自己的名字再说一次。'],
    question: '第一次见面，除了介绍名字，你还想用哪一句英语向新朋友打招呼？',
  },
  {
    title: 'You and Me', author: 'ClassMemo 导读', stage: '初中', curriculum: '人教英语七年级上册 · Unit 1',
    source: { label: '人教社单元配套听读', url: 'https://www.pep.com.cn/zslth/yyptzy/czyy/7s/' },
    paragraphs: ['在人教社七上资源页选 Unit 1，找到 Section A 的录音。合上书先听，记下能辨认的人名；翻到课本同一段对话，再看说话人怎样介绍自己。'],
    question: '和同桌各自编一句追问，把只有自我介绍的对话多接一个来回。',
  },
];
