/**
 * Location bank for 環遊世界猜猜看 (GeoGuess).
 *
 * Two sources, merged below:
 * - `CITY_SPOTS`: hand-written street-level points with Google Street View
 *   coverage and three hand-written hints each.
 * - `GEO_PHOTO_SPOTS` (generated): landmarks with freely licensed Wikimedia
 *   Commons photos. Photos need no API key, so they are the default scene;
 *   Street View is used only when a Maps key is configured.
 *
 * A photo spot within a few km of a city spot is folded into it (the city spot
 * gains its photos), so the same place never appears twice. `hints` are the
 * last-resort scene when neither Street View nor the photo can load. Hints never
 * name the place and get more specific as they go.
 */
import { GEO_PHOTO_SPOTS } from "./geoPhotoSpots";

export interface GeoPhoto {
  /** Hot-linked Wikimedia image (≈1920 px wide). */
  url: string;
  /** Commons file page, for attribution. */
  page: string;
  credit: string;
  license: string;
}

export interface GeoLocation {
  id: string;
  /** Answer shown at the reveal. */
  name: string;
  country: string;
  flag: string;
  lat: number;
  lng: number;
  hints: string[];
  photos?: GeoPhoto[];
}

/** Photo spots this close to a city spot (same country) are treated as the same place. */
const MERGE_KM = 5;

const CITY_SPOTS: GeoLocation[] = [
  { id: "g1", name: "台北・西門町", country: "台灣", flag: "🇹🇼", lat: 25.0422, lng: 121.5079, hints: ["機車多到停滿整條人行道", "招牌是繁體中文", "附近有一棟八角形的紅磚老戲院"] },
  { id: "g2", name: "東京・澀谷", country: "日本", flag: "🇯🇵", lat: 35.6595, lng: 139.7005, hints: ["車子靠左行駛", "路口一次湧出上千人斜著過馬路", "附近有一尊等主人的忠犬銅像"] },
  { id: "g3", name: "京都・祇園", country: "日本", flag: "🇯🇵", lat: 35.0037, lng: 135.7788, hints: ["木造町屋、石板小巷", "車子靠左行駛", "運氣好能看到穿和服的藝妓"] },
  { id: "g4", name: "首爾・明洞", country: "南韓", flag: "🇰🇷", lat: 37.5636, lng: 126.985, hints: ["滿街都是化妝品店", "招牌上的字是圓圈和方塊組成的", "晚上路邊攤賣辣炒年糕和雞蛋糕"] },
  { id: "g5", name: "曼谷・考山路", country: "泰國", flag: "🇹🇭", lat: 13.759, lng: 100.497, hints: ["天氣又濕又熱", "車子靠左行駛，路上有嘟嘟車", "背包客天堂，到處都在賣炒河粉和芒果糯米"] },
  { id: "g6", name: "新加坡・牛車水", country: "新加坡", flag: "🇸🇬", lat: 1.2839, lng: 103.8437, hints: ["幾乎就在赤道上", "招牌同時有英文和簡體中文", "街道乾淨到連口香糖都禁止販售"] },
  { id: "g7", name: "香港・旺角", country: "香港", flag: "🇭🇰", lat: 22.3193, lng: 114.1694, hints: ["霓虹招牌從樓上伸到馬路中間", "車子靠左行駛，有雙層巴士和紅色計程車", "繁體中文混著英文，大家講廣東話"] },
  { id: "g8", name: "雪梨・環形碼頭", country: "澳洲", flag: "🇦🇺", lat: -33.861, lng: 151.2108, hints: ["在南半球，十二月是夏天", "車子靠左行駛", "港邊有一座像帆船的白色歌劇院"] },
  { id: "g9", name: "皇后鎮", country: "紐西蘭", flag: "🇳🇿", lat: -45.0312, lng: 168.6626, hints: ["湖邊小鎮，背後是雪山", "車子靠左行駛", "全世界第一個商業高空彈跳就在附近"] },
  { id: "g10", name: "巴黎・蒙馬特", country: "法國", flag: "🇫🇷", lat: 48.8867, lng: 2.3431, hints: ["街角都有露天咖啡座", "路牌是藍底白字的琺瑯牌", "山丘上有一座白色圓頂大教堂"] },
  { id: "g11", name: "倫敦・西敏", country: "英國", flag: "🇬🇧", lat: 51.5007, lng: -0.1246, hints: ["常常下毛毛雨", "車子靠左行駛，紅色雙層巴士和黑色計程車", "河邊有一座很有名的大鐘樓"] },
  { id: "g12", name: "羅馬・特雷維噴泉", country: "義大利", flag: "🇮🇹", lat: 41.9009, lng: 12.4833, hints: ["石板路窄巷，偉士牌機車到處鑽", "冰淇淋店一間接一間", "背對噴泉往後丟硬幣，就會再回來"] },
  { id: "g13", name: "巴塞隆納・蘭布拉大道", country: "西班牙", flag: "🇪🇸", lat: 41.3809, lng: 2.173, hints: ["地中海陽光，晚上十點才吃晚餐", "林蔭大道上滿是街頭藝人", "附近有一座蓋了一百多年還沒蓋完的教堂"] },
  { id: "g14", name: "阿姆斯特丹・運河區", country: "荷蘭", flag: "🇳🇱", lat: 52.3731, lng: 4.8922, hints: ["腳踏車比人還多", "窄窄的房子沿著運河排排站", "國家很平，很多土地比海平面還低"] },
  { id: "g15", name: "柏林・布蘭登堡門", country: "德國", flag: "🇩🇪", lat: 52.5163, lng: 13.3777, hints: ["行人號誌燈上是一個戴帽子的小綠人", "路名常常以 -straße 結尾", "這座城市曾經被一道牆分成兩半"] },
  { id: "g16", name: "布拉格・老城", country: "捷克", flag: "🇨🇿", lat: 50.0875, lng: 14.4213, hints: ["紅屋頂、尖塔，被稱為百塔之城", "啤酒比水還便宜", "廣場上的天文鐘每個整點會有使徒出來繞一圈"] },
  { id: "g17", name: "雷克雅維克", country: "冰島", flag: "🇮🇸", lat: 64.1466, lng: -21.9426, hints: ["冬天白天只有四小時", "房子是彩色鐵皮屋", "附近能看到極光、間歇泉和火山"] },
  { id: "g18", name: "里斯本・阿爾法瑪", country: "葡萄牙", flag: "🇵🇹", lat: 38.7114, lng: -9.13, hints: ["陡坡上有黃色的老電車", "牆上貼滿藍白色的磁磚", "歐洲大陸最西邊的首都"] },
  { id: "g19", name: "伊斯坦堡・塔克西姆", country: "土耳其", flag: "🇹🇷", lat: 41.0369, lng: 28.985, hints: ["清真寺的尖塔一天五次傳出禱告聲", "路邊賣烤肉捲和芝麻圈麵包", "一座城市橫跨歐洲和亞洲兩大洲"] },
  { id: "g20", name: "杜拜・市中心", country: "阿拉伯聯合大公國", flag: "🇦🇪", lat: 25.1972, lng: 55.2744, hints: ["沙漠中的超高摩天樓群", "招牌是阿拉伯文和英文", "世界最高的大樓就在這裡"] },
  { id: "g21", name: "開普敦", country: "南非", flag: "🇿🇦", lat: -33.9249, lng: 18.4241, hints: ["在南半球，車子靠左行駛", "城市背後有一座山頂平得像桌子的山", "附近海灘可以看到野生企鵝"] },
  { id: "g22", name: "奈洛比", country: "肯亞", flag: "🇰🇪", lat: -1.2864, lng: 36.8172, hints: ["幾乎在赤道上，但海拔高所以很涼爽", "車子靠左行駛，路上有彩繪小巴", "市區旁邊就是能看到長頸鹿的國家公園"] },
  { id: "g23", name: "紐約・時代廣場", country: "美國", flag: "🇺🇸", lat: 40.758, lng: -73.9855, hints: ["黃色計程車塞滿馬路", "到處是巨大的電子看板", "被稱為「大蘋果」的城市"] },
  { id: "g24", name: "舊金山・九曲花街", country: "美國", flag: "🇺🇸", lat: 37.8021, lng: -122.4187, hints: ["坡超級陡，路邊停車要把輪子轉向路緣", "叮叮噹噹的纜車爬上山坡", "附近有一座紅色的懸索大橋"] },
  { id: "g25", name: "洛杉磯・好萊塢", country: "美國", flag: "🇺🇸", lat: 34.1016, lng: -118.3267, hints: ["棕櫚樹和大太陽", "人行道上嵌著一顆顆星星和名字", "山上有一排白色的大字招牌"] },
  { id: "g26", name: "溫哥華", country: "加拿大", flag: "🇨🇦", lat: 49.2827, lng: -123.1207, hints: ["山、海、森林都在城市旁邊", "路牌是英文，速限用公里", "城市裡有一座比紐約中央公園還大的森林公園"] },
  { id: "g27", name: "多倫多", country: "加拿大", flag: "🇨🇦", lat: 43.6532, lng: -79.3832, hints: ["冬天冷到地下街連成一整片", "紅色路面電車在市區跑", "湖邊有一座針一樣的高塔"] },
  { id: "g28", name: "墨西哥城", country: "墨西哥", flag: "🇲🇽", lat: 19.4326, lng: -99.1332, hints: ["海拔超過兩千公尺的大城市", "路邊攤賣塔可餅", "市中心廣場上飄著一面超大國旗"] },
  { id: "g29", name: "里約熱內盧・科帕卡巴納", country: "巴西", flag: "🇧🇷", lat: -22.9711, lng: -43.1822, hints: ["海灘步道是黑白波浪花紋", "大家講葡萄牙語", "山頂有一座張開雙手的巨大基督像"] },
  { id: "g30", name: "布宜諾斯艾利斯", country: "阿根廷", flag: "🇦🇷", lat: -34.6037, lng: -58.3816, hints: ["在南半球，講西班牙語", "街頭有人跳探戈", "市中心有一座白色方尖碑，旁邊是超寬的大道"] },
  { id: "g31", name: "聖地牙哥", country: "智利", flag: "🇨🇱", lat: -33.4489, lng: -70.6693, hints: ["在南半球，講西班牙語", "城市背後就是高聳的雪山", "這個國家又細又長，南北超過四千公里"] },
  { id: "g32", name: "庫斯科", country: "秘魯", flag: "🇵🇪", lat: -13.5163, lng: -71.9785, hints: ["海拔三千多公尺，走幾步就會喘", "石牆是古代帝國不用水泥砌成的", "從這裡出發去天空之城馬丘比丘"] },
  { id: "g33", name: "孟買", country: "印度", flag: "🇮🇳", lat: 18.922, lng: 72.8347, hints: ["喇叭聲從早響到晚", "車子靠左行駛，黃黑色的計程車和嘟嘟車", "海邊有一座巨大的石頭拱門"] },
  { id: "g34", name: "吉隆坡", country: "馬來西亞", flag: "🇲🇾", lat: 3.1579, lng: 101.7116, hints: ["天氣濕熱，午後常有雷陣雨", "車子靠左行駛", "市中心有一對銀色的雙子星高塔"] },
  { id: "g35", name: "雅加達", country: "印尼", flag: "🇮🇩", lat: -6.1754, lng: 106.8272, hints: ["在赤道南邊一點，又熱又塞車", "車子靠左行駛，摩托車多到數不清", "市中心廣場上有一座頂端是金色火焰的紀念塔"] },
  { id: "g36", name: "赫爾辛基", country: "芬蘭", flag: "🇫🇮", lat: 60.1699, lng: 24.9384, hints: ["夏天半夜太陽還沒下山", "路牌同時寫兩種語言", "幾乎每棟公寓都有桑拿"] },
  { id: "g37", name: "愛丁堡", country: "英國", flag: "🇬🇧", lat: 55.9497, lng: -3.191, hints: ["灰色石頭老城，常常颳風下雨", "車子靠左行駛", "死火山上蓋著一座城堡，街頭有人吹風笛"] },
  { id: "g38", name: "威尼斯", country: "義大利", flag: "🇮🇹", lat: 45.4372, lng: 12.3346, hints: ["整座城市沒有汽車", "交通靠船，連計程車都是船", "船夫戴草帽、穿條紋衫，划著貢多拉"] },
  { id: "g39", name: "檀香山・威基基", country: "美國", flag: "🇺🇸", lat: 21.2793, lng: -157.8293, hints: ["一年四季都是夏天", "海灘上大家在衝浪", "島上的問候語是 Aloha"] },
  { id: "g40", name: "班夫", country: "加拿大", flag: "🇨🇦", lat: 51.1784, lng: -115.5708, hints: ["被落磯山脈包圍的小鎮", "路上可能會遇到麋鹿", "附近的湖是不可思議的土耳其藍"] },
  { id: "g41", name: "布達佩斯", country: "匈牙利", flag: "🇭🇺", lat: 47.4979, lng: 19.0402, hints: ["一條大河把城市分成兩半", "到處都是溫泉浴場", "河邊有一座像蛋糕一樣華麗的國會大廈"] },
  { id: "g42", name: "哥本哈根・新港", country: "丹麥", flag: "🇩🇰", lat: 55.6798, lng: 12.5907, hints: ["腳踏車道比汽車道還寬", "運河邊排著彩色房子", "附近海邊坐著一尊小美人魚銅像"] },
];

function roughKm(a: GeoLocation, b: GeoLocation): number {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = b.lat - a.lat;
  return Math.hypot(x, y) * 111.2;
}

function mergeBanks(cities: GeoLocation[], photoSpots: GeoLocation[]): GeoLocation[] {
  const used = new Set<string>();
  const merged = cities.map((city) => {
    const near = photoSpots.filter((spot) => spot.country === city.country && roughKm(city, spot) <= MERGE_KM);
    near.forEach((spot) => used.add(spot.id));
    const photos = near.flatMap((spot) => spot.photos ?? []);
    return photos.length ? { ...city, photos: [...(city.photos ?? []), ...photos] } : city;
  });
  return [...merged, ...photoSpots.filter((spot) => !used.has(spot.id))];
}

export const GEO_LOCATIONS: GeoLocation[] = mergeBanks(CITY_SPOTS, GEO_PHOTO_SPOTS);

/** Locations that can be played without a Maps key. */
export const GEO_PHOTO_LOCATIONS: GeoLocation[] = GEO_LOCATIONS.filter((loc) => (loc.photos?.length ?? 0) > 0);

export function geoLocationById(id: string | undefined): GeoLocation | undefined {
  return GEO_LOCATIONS.find((loc) => loc.id === id);
}
