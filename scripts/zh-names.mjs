// 英文队名 -> 中文队名（五大联赛当季球队）
export const ZH_NAMES = {
  // 英超
  'Arsenal': '阿森纳', 'Manchester City': '曼城', 'Liverpool': '利物浦',
  'Brighton & Hove Albion': '布莱顿', 'Leeds United': '利兹联', 'Brentford': '布伦特福德',
  'Chelsea': '切尔西', 'AFC Bournemouth': '伯恩茅斯', 'Hull City': '赫尔城',
  'Tottenham Hotspur': '热刺', 'Aston Villa': '阿斯顿维拉', 'Newcastle United': '纽卡斯尔联',
  'Everton': '埃弗顿', 'Coventry City': '考文垂', 'Nottingham Forest': '诺丁汉森林',
  'Fulham': '富勒姆', 'Ipswich Town': '伊普斯维奇', 'Sunderland': '桑德兰',
  'Manchester United': '曼联', 'Crystal Palace': '水晶宫',
  // 西甲
  'Barcelona': '巴塞罗那', 'Real Madrid': '皇家马德里', 'Atlético Madrid': '马德里竞技',
  'Real Betis': '皇家贝蒂斯', 'Sevilla': '塞维利亚', 'Real Sociedad': '皇家社会',
  'Villarreal': '比利亚雷亚尔', 'Athletic Club': '毕尔巴鄂竞技', 'Alavés': '阿拉维斯',
  'Racing Santander': '桑坦德竞技', 'Osasuna': '奥萨苏纳', 'Deportivo': '拉科鲁尼亚',
  'Rayo Vallecano': '巴列卡诺', 'Espanyol': '西班牙人', 'Valencia': '瓦伦西亚',
  'Celta Vigo': '塞尔塔', 'Getafe': '赫塔菲', 'Levante': '莱万特',
  'Elche': '埃尔切', 'Málaga': '马拉加',
  // 意甲
  'Lazio': '拉齐奥', 'AS Roma': '罗马', 'Internazionale': '国际米兰', 'AC Milan': 'AC米兰',
  'Como': '科莫', 'Frosinone': '弗洛西诺内', 'Juventus': '尤文图斯', 'Bologna': '博洛尼亚',
  'Napoli': '那不勒斯', 'Atalanta': '亚特兰大', 'Genoa': '热那亚', 'Cagliari': '卡利亚里',
  'Torino': '都灵', 'Monza': '蒙扎', 'Lecce': '莱切', 'Fiorentina': '佛罗伦萨',
  'Venezia': '威尼斯', 'Sassuolo': '萨索洛', 'Udinese': '乌迪内斯', 'Parma': '帕尔马',
  // 德甲
  'Borussia Dortmund': '多特蒙德', 'Bayern Munich': '拜仁慕尼黑', 'Bayer Leverkusen': '勒沃库森',
  'SC Freiburg': '弗赖堡', 'RB Leipzig': 'RB莱比锡', 'Werder Bremen': '云达不莱梅',
  'Eintracht Frankfurt': '法兰克福', 'FC Augsburg': '奥格斯堡', 'Mainz': '美因茨',
  'SV Elversberg': '埃尔沃斯贝格', 'Hamburg SV': '汉堡', 'VfB Stuttgart': '斯图加特',
  'FC Cologne': '科隆', 'SC Paderborn 07': '帕德博恩', 'TSG Hoffenheim': '霍芬海姆',
  'Schalke 04': '沙尔克04', '1. FC Union Berlin': '柏林联合', 'Borussia Mönchengladbach': '门兴格拉德巴赫',
  // 法甲
  'Paris Saint-Germain': '巴黎圣日耳曼', 'Marseille': '马赛', 'Paris FC': '巴黎FC', 'Lyon': '里昂',
  'AS Monaco': '摩纳哥', 'Lille': '里尔', 'Brest': '布雷斯特', 'Nice': '尼斯',
  'Stade Rennais': '雷恩', 'Lorient': '洛里昂', 'Lens': '朗斯', 'Toulouse': '图卢兹',
  'Le Mans': '勒芒', 'Strasbourg': '斯特拉斯堡', 'AJ Auxerre': '欧塞尔', 'Troyes': '特鲁瓦',
  'Angers': '昂热', 'Le Havre AC': '勒阿弗尔',
  // 欧冠（非五大联赛球队）
  'Sporting CP': '葡萄牙体育', 'Club Brugge': '布鲁日', 'Galatasaray': '加拉塔萨雷',
  'Fenerbahce': '费内巴切', 'Bodo/Glimt': '博德闪耀', 'LASK Linz': '林茨',
  'FC Porto': '波尔图', 'Shakhtar Donetsk': '顿涅茨克矿工', 'Viking FK': '维京',
  'PSV Eindhoven': '埃因霍温', 'AEK Athens': '雅典AEK', 'Feyenoord Rotterdam': '费耶诺德',
  'Sabah FK': '萨巴赫', 'Slavia Prague': '布拉格斯拉维亚', 'Slovan Bratislava': '布拉迪斯拉发',
  // 欧联（非五大联赛球队）
  'Ferencvaros': '费伦茨瓦罗斯', 'Benfica': '本菲卡', 'Union St.-Gilloise': '圣吉罗斯',
  'Besiktas': '贝西克塔斯', 'NEC Nijmegen': '奈梅亨', 'Olympiacos': '奥林匹亚科斯',
  'AZ Alkmaar': '阿尔克马尔', 'Anderlecht': '安德莱赫特', 'Levski Sofia': '索菲亚列夫斯基',
  'Dinamo Zagreb': '萨格勒布迪纳摩', 'RB Salzburg': '萨尔茨堡红牛', 'Viktoria Plzen': '比尔森胜利',
  'OFI Crete': '克里特OFI', 'Torreense': '托伦斯', 'Celtic': '凯尔特人',
  'Omonia Nicosia': '奥莫尼亚', 'NK Celje': '采列', 'Sparta Prague': '布拉格斯巴达',
  'Jagiellonia Bialystok': '比亚韦斯托克雅盖隆', 'SK Sturm Graz': '格拉茨风暴',
  'Lillestrom': '利勒斯特罗姆', 'Lech Poznan': '波兹南莱赫',
  "Hapoel Be'er": '贝尔谢巴工人', 'Ararat-Armenia': '阿拉拉特亚美尼亚',
}
