import type { Reading } from './shelf';

const recitations = 'https://www.pep.com.cn/xw/zt/hd/ywsd/sfsd/';
const highSchoolContents = 'https://www.pep.com.cn/xw/zt/hd/zjywjytbskjc/201909/t20190906_1945033.html';

export const pepRecitation = (path: string) => ({ label: '人教社示范诵读', url: recitations + path });
export const seniorContents = { label: '人教社教材目录', url: highSchoolContents };

export const recitationPoems: Reading[] = [
  {
    title: '静夜思', author: '李白', stage: '小学', curriculum: '语文一年级下册',
    source: pepRecitation('1x/201901/t20190103_1934932.shtml'),
    paragraphs: ['床前明月光，疑是地上霜。', '举头望明月，低头思故乡。'],
    question: '读到哪个字时你会抬头？哪个字又让你低下头？试着配上动作背给同桌听。',
  },
  {
    title: '池上', author: '白居易', stage: '小学', curriculum: '语文一年级下册',
    source: pepRecitation('1x/201807/t20180702_1926077.shtml'),
    paragraphs: ['小娃撑小艇，偷采白莲回。', '不解藏踪迹，浮萍一道开。'],
    question: '如果只让你画最后一句，你能画出小艇走过的路线吗？',
  },
  {
    title: '观沧海', author: '曹操', stage: '初中', curriculum: '语文七年级上册',
    source: pepRecitation('7s/201901/t20190102_1934775.shtml'),
    paragraphs: ['东临碣石，以观沧海。', '水何澹澹，山岛竦峙。', '树木丛生，百草丰茂。', '秋风萧瑟，洪波涌起。', '日月之行，若出其中；星汉灿烂，若出其里。', '幸甚至哉，歌以咏志。'],
    question: '哪些景象是眼前所见？从哪个字能听出诗人的想象？',
  },
  {
    title: '天净沙·秋思', author: '马致远', stage: '初中', curriculum: '语文七年级上册',
    source: pepRecitation('7s/201806/t20180629_1926017.shtml'),
    paragraphs: ['枯藤老树昏鸦，小桥流水人家，古道西风瘦马。', '夕阳西下，断肠人在天涯。'],
    question: '闭上眼按顺序想出前三句的画面，再试着背诵。',
  },
  {
    title: '短歌行', author: '曹操', stage: '高中', curriculum: '统编高中语文必修上册', source: seniorContents,
    paragraphs: ['对酒当歌，人生几何！譬如朝露，去日苦多。', '慨当以慷，忧思难忘。何以解忧？唯有杜康。',
      '青青子衿，悠悠我心。但为君故，沉吟至今。', '呦呦鹿鸣，食野之苹。我有嘉宾，鼓瑟吹笙。',
      '明明如月，何时可掇？忧从中来，不可断绝。', '越陌度阡，枉用相存。契阔谈讌，心念旧恩。',
      '月明星稀，乌鹊南飞。绕树三匝，何枝可依？', '山不厌高，海不厌深。周公吐哺，天下归心。'],
    question: '把“忧”“嘉宾”和“归心”放在一起，诗人最盼望的是什么？',
  },
];

export const recitationEssays: Reading[] = [
  {
    title: '自相矛盾', author: '《韩非子·难一》', stage: '小学', curriculum: '语文五年级下册',
    source: { label: '人教社五下配套目录', url: 'https://www.pep.com.cn/products/zhytu/gjshnj/csxp/tbzc/202306/t20230629_1984172.shtml' },
    paragraphs: ['楚人有鬻盾与矛者，誉之曰：“吾盾之坚，物莫能陷也。”又誉其矛曰：“吾矛之利，于物无不陷也。”或曰：“以子之矛陷子之盾，何如？”其人弗能应也。', '夫不可陷之盾与无不陷之矛，不可同世而立。'],
    question: '找两位同学分别说出卖盾者的两句夸口，再请第三位只用一个问题回应。',
  },
  {
    title: '诫子书', author: '诸葛亮', stage: '初中', curriculum: '语文七年级上册',
    source: pepRecitation('7s/201806/t20180629_1926003.shtml'),
    paragraphs: ['夫君子之行，静以修身，俭以养德。非淡泊无以明志，非宁静无以致远。',
      '夫学须静也，才须学也，非学无以广才，非志无以成学。淫慢则不能励精，险躁则不能治性。',
      '年与时驰，意与日去，遂成枯落，多不接世，悲守穷庐，将复何及！'],
    question: '圈出反复出现的“静”“学”“志”。任选两个，说说作者把它们怎样联系起来。',
  },
  {
    title: '师说（首段）', author: '韩愈', stage: '高中', curriculum: '统编高中语文必修上册', source: seniorContents,
    paragraphs: ['古之学者必有师。师者，所以传道受业解惑也。人非生而知之者，孰能无惑？惑而不从师，其为惑也，终不解矣。',
      '生乎吾前，其闻道也固先乎吾，吾从而师之；生乎吾后，其闻道也亦先乎吾，吾从而师之。吾师道也，夫庸知其年之先后生于吾乎？',
      '是故无贵无贱，无长无少，道之所存，师之所存也。'],
    question: '如果有人说“比我年纪小的人不能当我的老师”，你会借用本段哪句话回答？',
  },
];

export const classroomProse: Reading[] = [
  {
    title: '匆匆（开篇选句）', author: '朱自清', stage: '小学', curriculum: '语文六年级下册 · 原作选读',
    source: { label: '《踪迹》原作 · 对照高校朗读材料', url: 'https://www.cjpt.edu.cn/attachment/sites/item/2025_04/09_22/48e4fec74783118a.pdf#page=100' },
    paragraphs: ['燕子去了，有再来的时候；杨柳枯了，有再青的时候；桃花谢了，有再开的时候。'],
    question: '三个分句都能读出怎样的节奏？试着沿用这个节奏，添一个你观察到的季节变化。',
  },
  {
    title: '背影（回家奔丧一段）', author: '朱自清', stage: '初中', curriculum: '统编语文八年级上册 · 原作选读',
    source: { label: '央广课文示范诵读', url: 'https://edu.cnr.cn/eduzt/ywkwsfsd/jdld/20180514/t20180514_524232937.html' },
    paragraphs: ['回家变卖典质，父亲还了亏空；又借钱办了丧事。这些日子，家中光景很是惨淡，一半为了丧事，一半为了父亲赋闲。丧事完毕，父亲要到南京谋事，我也要回北京念书，我们便同行。'],
    question: '在这一段里，父亲有哪些事要自己承担？圈出两处动作，再读后文送站一幕，看看这些家事怎样改变了你对父亲的理解。',
  },
  {
    title: '秋天的怀念', author: '史铁生（原作） · ClassMemo 导读', stage: '初中', curriculum: '语文七年级上册 · 课文伴读',
    source: pepRecitation('7s/201806/t20180629_1926016.shtml'),
    paragraphs: ['把课本打开到这篇课文，跟随人教社的示范诵读，留心母亲几次提起看花。给每一次邀请标上文中的动作，看看前后有什么变化。'],
    question: '结尾再次写到花时，读者已经知道了哪些主人公当初还不知道的事？',
  },
];
