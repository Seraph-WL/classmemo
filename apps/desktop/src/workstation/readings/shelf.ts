import song from './song-ci.json';
import lunyu from './lunyu.json';
import { classroomProse, pepRecitation, recitationEssays, recitationPoems, seniorContents } from './classroom-selection';
export { englishReadings } from './english';

export type Reading = {
  title: string; author: string; paragraphs: string[]; question?: string; clue?: string; stage?: string;
  curriculum?: string; source?: { label: string; url?: string }; lang?: 'en';
};
export type Shelf = '古诗词' | '文言文' | '课文选读' | '名著导读' | '共读短文';

const stories = [
  { title: '雨天的粉笔字', question: '小满为什么停下了手？找出一个动作，和同伴说说你的理解。', clue: '她把粉笔递出去，请同学看石缝里的水。她开始顺着雨水的走向观察这条“小河”。', paragraphs: [
    '下课时，操场上那条粉笔画的小河只剩一半。小满蹲下来，看见雨水绕过一颗石子，把岸边的白线轻轻推开。她本来想补一笔，手却停在半空。',
    '“明天再画吗？”身后的同学问。小满把粉笔递给他，指了指水沿着石缝拐弯的地方。“等雨停。你看，它刚给我们画了一条支流。”',
  ] },
  { title: '借来的月亮', question: '故事里的“月亮”是怎样从一楼升上二楼的？用自己的话复述。', clue: '圆镜把窗外的光反射到墙上。两人转动镜子，光斑就沿着墙移动了。', paragraphs: [
    '放学后，阿禾在楼梯拐角捡到一枚圆镜。她把镜面朝向窗口，墙壁上就多出一小块亮光。经过的同学停下来说，今天的月亮来得真早。',
    '失主跑下楼，一眼看见了墙上的光斑。她们一起把镜子慢慢转了半圈，让那轮小月亮从一楼的班牌升上二楼，等它越过窗框才各自回家。',
  ] },
  { title: '迟到的豆芽', question: '如果你负责填写周五的观察表，你会写什么？', clue: '可以写“种皮有一条细裂缝，还没有看见芽”。把看见的变化写下来，就能跟周一的记录比较。', paragraphs: [
    '周五的观察表上，第三组的豆子还是没有发芽。小航想在格子里画一片叶子，好让这一排看起来整齐。旁边的阿兰却写下：“种皮裂开了一点。”',
    '周一回来，一根弯弯的白芽已经顶出了棉花。小航翻到上一页，把手指停在那个小小的“裂”字上。他第一次觉得，记录一颗豆子的安静也很有意思。',
  ] },
  { title: '树叶的脉络', question: '在一片落叶上，你能找到几种粗细不同的叶脉？', clue: '先沿着叶柄找到最粗的一条，再从它向两边追踪细脉。把两条相连的脉络画下来。', paragraphs: [
    '捡起一片落叶，把背面朝上。指尖从叶柄慢慢滑向叶尖，常常能摸到一条凸起的线。沿着它向旁边看，又会发现许多更细的线。这些线就是叶脉。',
    '在一片活着的叶子里，叶脉支撑着柔软的叶片，也运送水分和养分。不同植物的叶脉有不同的样子。你可以把两片落叶放在一起，看看哪些线像网，哪些线几乎并排向前。'
  ] },
];

const poems: Reading[] = [
  {title:'春晓', author:'孟浩然', stage:'小学', curriculum:'语文一年级下册', source:pepRecitation('1x/201901/t20190103_1935013.shtml'), paragraphs:['春眠不觉晓，处处闻啼鸟。','夜来风雨声，花落知多少。'], question:'诗人听到了什么？哪幅画面是他想出来的？'},
  {title:'次北固山下', author:'王湾', stage:'初中', curriculum:'语文七年级上册', source:{label:'人教社七上教材目录',url:'https://www.pep.com.cn/products/jc/czjks/201802/t20180209_1922672.shtml'}, paragraphs:['客路青山外，行舟绿水前。','潮平两岸阔，风正一帆悬。','海日生残夜，江春入旧年。','乡书何处达？归雁洛阳边。'], question:'从哪一句开始，你觉得眼前的江景和家乡连了起来？'},
  {title:'登高', author:'杜甫', stage:'高中', curriculum:'统编高中语文必修上册', source:seniorContents, paragraphs:['风急天高猿啸哀，渚清沙白鸟飞回。','无边落木萧萧下，不尽长江滚滚来。','万里悲秋常作客，百年多病独登台。','艰难苦恨繁霜鬓，潦倒新停浊酒杯。'], question:'前四句中，哪些字写出了空间的开阔？再读“独登台”，感受有什么变化？'},
  {title:'江雪', author:'柳宗元', stage:'小学', curriculum:'语文二年级上册', source:pepRecitation('2s/201901/t20190103_1934793.shtml'), paragraphs:['千山鸟飞绝，万径人踪灭。','孤舟蓑笠翁，独钓寒江雪。']},
  {title:'鹿鸣（首章）', author:'《诗经·小雅》', paragraphs:['呦呦鹿鸣，食野之苹。','我有嘉宾，鼓瑟吹笙。','吹笙鼓簧，承筐是将。','人之好我，示我周行。']},
  {title:'江南', author:'汉乐府', paragraphs:['江南可采莲，莲叶何田田。鱼戏莲叶间。','鱼戏莲叶东，鱼戏莲叶西，鱼戏莲叶南，鱼戏莲叶北。'], question:'请四位同学分别接读四个方向，其他同学一起读开头。'},
  {title:'泊船瓜洲', author:'王安石', paragraphs:['京口瓜洲一水间，钟山只隔数重山。','春风又绿江南岸，明月何时照我还。']},
  {title:'山居秋暝', author:'王维', paragraphs:['空山新雨后，天气晚来秋。','明月松间照，清泉石上流。','竹喧归浣女，莲动下渔舟。','随意春芳歇，王孙自可留。']},
];
const essays: Reading[] = [
  {title:'守株待兔', author:'《韩非子·五蠹》', paragraphs:['宋人有耕者。田中有株。兔走触株，折颈而死。因释其耒而守株，冀复得兔。兔不可复得，而身为宋国笑。'], source:{label:'《韩非子·五蠹》原文节选'}},
  {title:'叶公好龙（节选）', author:'刘向《新序·杂事五》', paragraphs:['叶公子高好龙，钩以写龙，凿以写龙，屋室雕文以写龙。','于是天龙闻而下之，窥头于牖，施尾于堂。叶公见之，弃而还走，失其魂魄，五色无主。'], source:{label:'《新序·杂事五》原文节选'}},
  {title:'杨氏之子', author:'刘义庆《世说新语》', stage:'小学', curriculum:'语文五年级下册', source:{label:'人教社五下配套目录',url:'https://www.pep.com.cn/products/zhytu/gjshnj/csxp/tbzc/202306/t20230629_1984172.shtml'}, paragraphs:['梁国杨氏子九岁，甚聪惠。孔君平诣其父，父不在，乃呼儿出。为设果，果有杨梅。孔指以示儿曰：“此是君家果。”儿应声答曰：“未闻孔雀是夫子家禽。”'], question:'杨氏子抓住了对方话中的哪个字？为什么要加上“未闻”？'},
  {title:'陋室铭', author:'刘禹锡', stage:'初中', curriculum:'语文七年级下册', source:pepRecitation('7x/201901/t20190102_1934705.shtml'), paragraphs:['山不在高，有仙则名。水不在深，有龙则灵。斯是陋室，惟吾德馨。','苔痕上阶绿，草色入帘青。谈笑有鸿儒，往来无白丁。可以调素琴，阅金经。无丝竹之乱耳，无案牍之劳形。','南阳诸葛庐，西蜀子云亭。孔子云：“何陋之有？”'], question:'如果给陋室画一张速写，你会从哪两个字取颜色？'},
  {title:'劝学（节选）', author:'荀子', stage:'高中', curriculum:'统编高中语文必修上册', source:seniorContents, paragraphs:['积土成山，风雨兴焉；积水成渊，蛟龙生焉；积善成德，而神明自得，圣心备焉。','故不积跬步，无以至千里；不积小流，无以成江海。骐骥一跃，不能十步；驽马十驾，功在不舍。','锲而舍之，朽木不折；锲而不舍，金石可镂。'], question:'“积”和“不舍”各强调了学习的哪一面？找一句作依据。'},
];
const books: Reading[] = [
  {title:'稻草人',author:'叶圣陶',stage:'小学',paragraphs:['从同名童话《稻草人》读起。夜里其他人都睡了，只有田里的稻草人一直看着。留意他看见了什么，又想用扇子告诉谁。'],question:'如果故事改由农人讲述，有哪一段可能就听不到了？'},
  {title:'宝葫芦的秘密',author:'张天翼',stage:'小学',paragraphs:['从王葆讲奶奶的故事读起。记下他最初想从宝葫芦那里得到什么。等愿望真的实现，再翻回来看看他的想法变了没有。'],question:'挑一个已经实现的愿望，说说王葆随后遇到了什么麻烦。'},
  {title:'西游记',author:'吴承恩',stage:'初中',paragraphs:['从第一回石猴探水帘洞读起。留心群猴推举猴王前说过什么，再看石猴出洞后怎样提醒大家兑现承诺。'],question:'只用这一回的动作和对话，你会怎样介绍石猴？'},
  {title:'朝花夕拾',author:'鲁迅',stage:'初中',paragraphs:['可以先读《从百草园到三味书屋》。顺着声音、颜色和气味找一处最想停留的地方，再看看作者怎样写离开百草园的那一刻。'],question:'哪些话像小时候的“我”在说？哪些地方能听出长大后的回望？'},
  {title:'骆驼祥子',author:'老舍',stage:'初中',paragraphs:['读第一章时记下祥子挑车的标准。以后每当一辆车易手，就在纸上记一行：是谁作的决定？车和人的命运是从哪一行开始分开的？'],question:'祥子第一次买到车时，你会用哪个词形容他的心情？用一个细节说明。'},
  {title:'海底两万里',author:'儒勒·凡尔纳',stage:'初中',paragraphs:['跟着阿龙纳斯出海，先把他关于海上怪物的猜想写下来。读到他第一次摸到“怪物”的表面时，找出让他改变判断的证据。'],question:'如果把开头写成科学观察笔记，哪些句子属于观察，哪些属于推测？'},
  {title:'红楼梦',author:'曹雪芹 等',stage:'高中',paragraphs:['可以从第三回黛玉进贾府读起。按她走过的路线记下见到的人，找出一个先听到声音、后来才见到面的人物。'],question:'这一回，谁的话最多，谁的话最少？沉默能告诉你什么？'},
  {title:'乡土中国',author:'费孝通',stage:'高中',paragraphs:['先读《乡土本色》，再读《差序格局》。试着画出一个人和亲友、邻里的关系，把书中的比喻放进一个你熟悉的生活场景里。'],question:'同一个人在不同关系中，为什么可能有不同的责任？'},
];

const classics = { label: 'ClassMemo 选录古籍原文' };
// The bundled MIT notice records the exact source revision. The project site is easier to open in class.
const poetryArchive = 'https://poetry.palemoky.com/';

export const shelves: Record<Shelf, Reading[]> = {
  古诗词: [
    ...poems.map(entry => ({ source: classics, ...entry })), ...recitationPoems,
    ...song.map(p => ({ title: p.rhythmic, author: p.author, paragraphs: p.paragraphs,
      source: { label: 'chinese-poetry · 宋词三百首', url: poetryArchive } })),
  ],
  文言文: [
    ...essays, ...recitationEssays,
    ...lunyu.map(p => ({ title: p.chapter, author: '《论语》', paragraphs: p.paragraphs,
      source: { label: 'chinese-poetry · 论语', url: poetryArchive } })),
  ],
  课文选读: classroomProse,
  名著导读: books.map(entry => ({ ...entry, source: { label: 'ClassMemo 编写导读' } })),
  共读短文: stories.map(entry => ({ ...entry, author: 'ClassMemo 原创', source: { label: 'ClassMemo 编写' } })),
};
