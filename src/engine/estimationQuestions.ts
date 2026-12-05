/**
 * 估算王 question bank. Every answer is a well-documented figure; `explain`
 * says where it comes from (and the year, for numbers that drift).
 *
 * Scoring mode:
 *  - default (ratio): judged by how many times off you are, so guessing
 *    380,000 for 384,400 km is as good as 3,800 for 3,844 — fair for any scale;
 *  - `span`: judged by plain difference (years, percentages), where the ratio
 *    makes no sense (1950 vs 1969 is "only 1% off"). `span` is the difference
 *    that scores zero on 普通 difficulty.
 */
export interface EstimateQuestion {
  id: string;
  category: "台灣" | "世界" | "宇宙" | "人體與動物" | "生活";
  question: string;
  unit: string;
  answer: number;
  explain: string;
  span?: number;
}

export const ESTIMATE_QUESTIONS: EstimateQuestion[] = [
  // 台灣
  { id: "tw-101", category: "台灣", question: "台北 101 含塔尖有多高？", unit: "公尺", answer: 508, explain: "台北 101 高 508 公尺，2004–2010 年是世界第一高樓。" },
  { id: "tw-101-lift", category: "台灣", question: "台北 101 觀景台電梯從 5 樓衝到 89 樓，要幾秒？", unit: "秒", answer: 37, explain: "只要 37 秒，每分鐘爬升 1,010 公尺，曾是全球最快的電梯。" },
  { id: "tw-yushan", category: "台灣", question: "玉山主峰海拔多高？", unit: "公尺", answer: 3952, explain: "玉山主峰 3,952 公尺，是東北亞第一高峰。" },
  { id: "tw-length", category: "台灣", question: "台灣本島從最北到最南，大約多長？", unit: "公里", answer: 394, explain: "南北長約 394 公里，東西最寬約 144 公里。" },
  { id: "tw-area", category: "台灣", question: "台灣（含澎湖、金門、馬祖等離島）總面積大約幾平方公里？", unit: "平方公里", answer: 36197, explain: "約 36,197 平方公里，跟荷蘭差不多大。" },
  { id: "tw-zhuoshui", category: "台灣", question: "台灣最長的河流濁水溪有多長？", unit: "公里", answer: 186.6, explain: "濁水溪全長約 186.6 公里，是台灣第一長河。" },
  { id: "tw-hsuehshan", category: "台灣", question: "國道 5 號的雪山隧道有多長？", unit: "公里", answer: 12.9, explain: "雪山隧道長約 12.9 公里，通車時是亞洲第二長的公路隧道。" },
  { id: "tw-hsr-speed", category: "台灣", question: "台灣高鐵的最高營運時速是多少？", unit: "公里/小時", answer: 300, explain: "最高營運時速 300 公里，台北到左營最快約 1 小時 30 多分。" },
  { id: "tw-hsr-stations", category: "台灣", question: "台灣高鐵從南港到左營，總共有幾個車站？", unit: "站", answer: 12, explain: "南港、台北、板橋、桃園、新竹、苗栗、台中、彰化、雲林、嘉義、台南、左營，共 12 站。" },
  { id: "tw-population", category: "台灣", question: "台灣大約有多少人？（2024 年）", unit: "人", answer: 23_400_000, explain: "2024 年約 2,340 萬人。" },
  { id: "tw-counties", category: "台灣", question: "台灣總共有幾個縣市（含直轄市）？", unit: "個", answer: 22, explain: "6 個直轄市＋13 個縣＋3 個市，共 22 個。" },
  { id: "tw-townships", category: "台灣", question: "台灣總共有幾個鄉、鎮、市、區？", unit: "個", answer: 368, explain: "全台共 368 個鄉鎮市區。" },

  // 世界
  { id: "w-everest", category: "世界", question: "聖母峰（珠穆朗瑪峰）有多高？", unit: "公尺", answer: 8849, explain: "2020 年中國與尼泊爾共同公布的高度是 8,848.86 公尺。" },
  { id: "w-burj", category: "世界", question: "世界最高的建築：杜拜哈里發塔有多高？", unit: "公尺", answer: 828, explain: "哈里發塔高 828 公尺，大約是 1.6 棟台北 101。" },
  { id: "w-skytree", category: "世界", question: "東京晴空塔有多高？", unit: "公尺", answer: 634, explain: "634 公尺，日文諧音「武藏」（634＝む・さ・し）。" },
  { id: "w-eiffel", category: "世界", question: "巴黎艾菲爾鐵塔（含天線）有多高？", unit: "公尺", answer: 330, explain: "2022 年加裝新天線後約 330 公尺；剛蓋好時是 312 公尺。" },
  { id: "w-liberty", category: "世界", question: "自由女神像從地面（含基座）到火炬頂端有多高？", unit: "公尺", answer: 93, explain: "含基座約 93 公尺，雕像本身約 46 公尺。" },
  { id: "w-pyramid", category: "世界", question: "埃及吉薩大金字塔剛建成時有多高？", unit: "公尺", answer: 146.6, explain: "原高約 146.6 公尺，頂端風化後現在約 138.5 公尺。" },
  { id: "w-wall", category: "世界", question: "明朝萬里長城全長大約多少公里？", unit: "公里", answer: 8852, explain: "2009 年中國測繪結果：明長城約 8,851.8 公里。" },
  { id: "w-goldengate", category: "世界", question: "舊金山金門大橋兩座主塔之間（主跨）有多長？", unit: "公尺", answer: 1280, explain: "主跨 1,280 公尺，1937 年通車時是世界最長的吊橋。" },
  { id: "w-nile", category: "世界", question: "尼羅河全長大約多少公里？", unit: "公里", answer: 6650, explain: "約 6,650 公里，一般被視為世界最長的河。" },
  { id: "w-angel", category: "世界", question: "世界最高的瀑布：委內瑞拉安赫爾瀑布有多高？", unit: "公尺", answer: 979, explain: "落差 979 公尺，將近兩棟台北 101 疊起來。" },
  { id: "w-russia", category: "世界", question: "世界面積最大的國家俄羅斯，大約有幾平方公里？", unit: "平方公里", answer: 17_100_000, explain: "約 1,710 萬平方公里，大約是台灣的 470 倍。" },
  { id: "w-un", category: "世界", question: "聯合國有幾個會員國？", unit: "國", answer: 193, explain: "目前共 193 個會員國（2011 年南蘇丹加入後至今）。" },
  { id: "w-population", category: "世界", question: "全世界大約有多少人？", unit: "人", answer: 8_000_000_000, explain: "聯合國估計，世界人口在 2022 年 11 月突破 80 億。" },
  { id: "w-sahara", category: "世界", question: "撒哈拉沙漠大約有幾平方公里？", unit: "平方公里", answer: 9_200_000, explain: "約 920 萬平方公里，跟整個美國差不多大。" },

  // 宇宙
  { id: "s-equator", category: "宇宙", question: "沿著地球赤道繞一圈有多長？", unit: "公里", answer: 40075, explain: "赤道周長約 40,075 公里。" },
  { id: "s-moon-distance", category: "宇宙", question: "地球到月球的平均距離是多少？", unit: "公里", answer: 384_400, explain: "平均約 38 萬 4,400 公里，大約可以塞進 30 個地球。" },
  { id: "s-sun-distance", category: "宇宙", question: "地球到太陽的平均距離是多少？", unit: "公里", answer: 149_600_000, explain: "約 1 億 4,960 萬公里，這就是 1 個「天文單位」。" },
  { id: "s-light", category: "宇宙", question: "光每秒可以走多遠？", unit: "公里", answer: 299_792, explain: "光速約每秒 299,792 公里，一秒繞地球 7 圈半。" },
  { id: "s-sunlight", category: "宇宙", question: "太陽光要花幾秒才能到達地球？", unit: "秒", answer: 499, explain: "約 499 秒，也就是 8 分 19 秒；你看到的太陽是 8 分鐘前的樣子。" },
  { id: "s-moon-size", category: "宇宙", question: "月球的直徑大約多少？", unit: "公里", answer: 3474, explain: "約 3,474 公里，大約是地球的四分之一。" },
  { id: "s-earth-size", category: "宇宙", question: "地球的直徑大約多少？", unit: "公里", answer: 12742, explain: "平均直徑約 12,742 公里。" },
  { id: "s-iss-height", category: "宇宙", question: "國際太空站離地面大約多高？", unit: "公里", answer: 400, explain: "約 400 公里高，大概是台北到高雄的距離，只是方向朝上。" },
  { id: "s-iss-orbit", category: "宇宙", question: "國際太空站繞地球一圈要幾分鐘？", unit: "分鐘", answer: 92, explain: "約 92 分鐘一圈，太空人一天可以看到 16 次日出。" },
  { id: "s-sun-temp", category: "宇宙", question: "太陽表面的溫度大約幾度？", unit: "°C", answer: 5500, explain: "表面約 5,500°C；核心更高達約 1,500 萬°C。" },
  { id: "s-earth-age", category: "宇宙", question: "地球大約幾歲？", unit: "年", answer: 4_540_000_000, explain: "約 45.4 億年。" },
  { id: "s-dinosaurs", category: "宇宙", question: "恐龍大約在幾年前滅絕？", unit: "年前", answer: 66_000_000, explain: "約 6,600 萬年前，一般認為是小行星撞擊造成的。" },
  { id: "s-ocean", category: "宇宙", question: "地球表面有百分之幾被海洋覆蓋？", unit: "%", answer: 71, explain: "約 71%，所以從太空看地球是藍色的。", span: 30 },

  // 人體與動物
  { id: "b-bones", category: "人體與動物", question: "成年人全身有幾塊骨頭？", unit: "塊", answer: 206, explain: "206 塊；剛出生的嬰兒約有 270 塊，長大後有些會癒合在一起。" },
  { id: "b-heartbeats", category: "人體與動物", question: "一個人的心臟一天大約跳幾下？", unit: "下", answer: 100_000, explain: "每分鐘約 70 下 × 1,440 分鐘，一天大約 10 萬下。" },
  { id: "b-hair", category: "人體與動物", question: "一般人頭上大約有幾根頭髮？", unit: "根", answer: 100_000, explain: "平均約 10 萬根，一天自然掉 50–100 根都算正常。" },
  { id: "b-blood", category: "人體與動物", question: "成年人全身大約有幾公升血液？", unit: "公升", answer: 5, explain: "約 5 公升，大約佔體重的 7–8%。" },
  { id: "b-blinks", category: "人體與動物", question: "一個人醒著的時候，一天大約眨眼幾次？", unit: "次", answer: 15_000, explain: "每分鐘約 15–20 次，醒著 16 小時算下來大約 1.5 萬次以上。" },
  { id: "a-bluewhale", category: "人體與動物", question: "地球上最大的動物：藍鯨最長可以長到幾公尺？", unit: "公尺", answer: 30, explain: "最長約 30 公尺，比一台公車的兩倍還長。" },
  { id: "a-cheetah", category: "人體與動物", question: "獵豹衝刺的最高時速大約是多少？", unit: "公里/小時", answer: 110, explain: "短距離衝刺約 100–120 公里/小時，可以追上國道上的車。" },
  { id: "a-giraffe", category: "人體與動物", question: "成年公長頸鹿最高大約幾公尺？", unit: "公尺", answer: 5.5, explain: "最高約 5.5 公尺，光脖子就有約 2 公尺。" },
  { id: "a-elephant", category: "人體與動物", question: "大象媽媽懷孕要幾個月？", unit: "個月", answer: 22, explain: "約 22 個月，是陸地哺乳動物中懷孕最久的。" },
  { id: "a-hummingbird", category: "人體與動物", question: "蜂鳥的心跳每分鐘最快大約幾下？", unit: "下", answer: 1200, explain: "最快每分鐘可超過 1,200 下，是人類的十幾倍。" },
  { id: "a-octopus", category: "人體與動物", question: "一隻章魚有幾顆心臟？", unit: "顆", answer: 3, explain: "3 顆！兩顆負責把血送到鰓，一顆送到全身。" },

  // 生活
  { id: "l-cards", category: "生活", question: "一副撲克牌（不含鬼牌，A＝1、J＝11、Q＝12、K＝13），全部點數加起來是多少？", unit: "點", answer: 364, explain: "(1＋2＋…＋13) × 4 ＝ 91 × 4 ＝ 364；再加一張鬼牌算 1 點，剛好是一年 365 天。" },
  { id: "l-year-seconds", category: "生活", question: "一年（365 天）總共有幾秒？", unit: "秒", answer: 31_536_000, explain: "365 × 24 × 60 × 60 ＝ 31,536,000 秒。" },
  { id: "l-piano", category: "生活", question: "一台標準鋼琴有幾個琴鍵？", unit: "鍵", answer: 88, explain: "52 個白鍵＋36 個黑鍵，共 88 鍵。" },
  { id: "l-go", category: "生活", question: "標準圍棋棋盤上有幾個可以下子的交叉點？", unit: "個", answer: 361, explain: "19 × 19 ＝ 361 個交叉點。" },
  { id: "l-mahjong", category: "生活", question: "一副台灣 16 張麻將（含花牌）總共有幾張牌？", unit: "張", answer: 144, explain: "萬、筒、條、字牌共 136 張，加上 8 張花牌，共 144 張。" },
  { id: "l-basketball", category: "生活", question: "國際標準（FIBA）籃球場有多長？", unit: "公尺", answer: 28, explain: "長 28 公尺、寬 15 公尺。" },
  { id: "l-soccer", category: "生活", question: "國際比賽的標準足球場有多長？", unit: "公尺", answer: 105, explain: "FIFA 建議尺寸是長 105 公尺、寬 68 公尺。" },
  { id: "l-marathon", category: "生活", question: "全程馬拉松要跑幾公里？", unit: "公里", answer: 42.195, explain: "42.195 公里，這個距離從 1908 年倫敦奧運開始固定下來。" },
  { id: "l-a4", category: "生活", question: "一張 A4 紙的長邊是幾毫米？", unit: "毫米", answer: 297, explain: "A4 是 210 × 297 毫米；對折就變成 A5。" },
  { id: "l-monalisa", category: "生活", question: "達文西的《蒙娜麗莎》真跡有多高？", unit: "公分", answer: 77, explain: "只有 77 × 53 公分，很多人到羅浮宮才發現它比想像中小。" },
  { id: "l-titanic", category: "生活", question: "鐵達尼號是在哪一年沉沒的？", unit: "年", answer: 1912, explain: "1912 年 4 月 15 日，首航途中撞上冰山。", span: 60 },
  { id: "l-iphone", category: "生活", question: "第一支 iPhone 是在哪一年發表的？", unit: "年", answer: 2007, explain: "2007 年 1 月，賈伯斯在 Macworld 大會上發表。", span: 25 },
  { id: "l-moon-landing", category: "生活", question: "人類第一次登陸月球是在哪一年？", unit: "年", answer: 1969, explain: "1969 年 7 月，阿波羅 11 號的阿姆斯壯踏上月球。", span: 40 },
  { id: "l-kangxi", category: "生活", question: "《康熙字典》總共收錄了大約多少個字？", unit: "字", answer: 47035, explain: "共收錄 47,035 字，但日常生活只要認得大約 3,000–4,000 字就夠用。" },
  { id: "l-cruise", category: "生活", question: "民航客機一般的巡航高度大約幾公尺？", unit: "公尺", answer: 10700, explain: "大約 3 萬 5 千英尺，換算約 10,700 公尺，比聖母峰還高。" },
  { id: "l-sound", category: "生活", question: "聲音在空氣中（約 20°C）每秒走幾公尺？", unit: "公尺", answer: 343, explain: "約每秒 343 公尺；看到閃電後數秒數 × 343，就知道雷有多遠。" },
];
