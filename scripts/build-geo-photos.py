#!/usr/bin/env python3
"""
Build src/engine/geoPhotoSpots.ts from scripts/geo-commons-photos.json.

The JSON is the Wikimedia Commons geosearch output of the reference
WorldGuessr clone (clone-worldguessr-website (1).zip → scripts/locations.json,
made by its fetch-locations.mjs). Every photo is freely licensed (CC / PD) and
is hot-linked from Wikimedia, so no API key is needed.

Run:  python3 scripts/build-geo-photos.py
"""
import json, pathlib, re, urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
rows = json.loads((ROOT / "scripts/geo-commons-photos.json").read_text())

# Close-ups, interiors, food, birds, people/ceremonies and anything that is
# not a recognisable outdoor scene. Filename fragments, matched on the decoded name.
DROP = [
    "Plafond_peint", "Le_Fils_de_Zaleucus", "north_rose_window", "VIP_Entry_to_Casino",
    "American_tree_sparrow", "/1920px-thumbnail.jpg", "Inside_the_Church_of_the_Holy_Sepulchre",
    "interior_5", "Fresh_made,_street_fried_quesadilla", "Quinceañeras", "The_crossing_between_the_North_Transept",
    "Monk_Landsknechts", "Monk_relief", "Decoration_element_inside_Taj_Mahal", "National_Guard_Bureau",
    "Street_light_in_Rome", "Protest_Demonstration", "Chinjamrye-02",
]

COUNTRY = {
    "France": ("法國", "🇫🇷", "歐洲"), "United Kingdom": ("英國", "🇬🇧", "歐洲"), "United States": ("美國", "🇺🇸", "北美洲"),
    "Canada": ("加拿大", "🇨🇦", "北美洲"), "Japan": ("日本", "🇯🇵", "亞洲"), "China": ("中國", "🇨🇳", "亞洲"),
    "South Korea": ("南韓", "🇰🇷", "亞洲"), "Thailand": ("泰國", "🇹🇭", "亞洲"), "Singapore": ("新加坡", "🇸🇬", "亞洲"),
    "United Arab Emirates": ("阿拉伯聯合大公國", "🇦🇪", "亞洲"), "Oman": ("阿曼", "🇴🇲", "亞洲"), "Qatar": ("卡達", "🇶🇦", "亞洲"),
    "Jordan": ("約旦", "🇯🇴", "亞洲"), "Israel": ("以色列", "🇮🇱", "亞洲"), "Turkey": ("土耳其", "🇹🇷", "歐亞交界"),
    "Italy": ("義大利", "🇮🇹", "歐洲"), "Spain": ("西班牙", "🇪🇸", "歐洲"), "Portugal": ("葡萄牙", "🇵🇹", "歐洲"),
    "Brazil": ("巴西", "🇧🇷", "南美洲"), "Argentina": ("阿根廷", "🇦🇷", "南美洲"), "Mexico": ("墨西哥", "🇲🇽", "北美洲"),
    "South Africa": ("南非", "🇿🇦", "非洲"), "Egypt": ("埃及", "🇪🇬", "非洲"), "Morocco": ("摩洛哥", "🇲🇦", "非洲"),
    "Russia": ("俄羅斯", "🇷🇺", "歐洲"), "Germany": ("德國", "🇩🇪", "歐洲"), "Czechia": ("捷克", "🇨🇿", "歐洲"),
    "Austria": ("奧地利", "🇦🇹", "歐洲"), "Hungary": ("匈牙利", "🇭🇺", "歐洲"), "Denmark": ("丹麥", "🇩🇰", "歐洲"),
    "Sweden": ("瑞典", "🇸🇪", "歐洲"), "Norway": ("挪威", "🇳🇴", "歐洲"), "Finland": ("芬蘭", "🇫🇮", "歐洲"),
    "Iceland": ("冰島", "🇮🇸", "歐洲"), "Ireland": ("愛爾蘭", "🇮🇪", "歐洲"), "Belgium": ("比利時", "🇧🇪", "歐洲"),
    "Croatia": ("克羅埃西亞", "🇭🇷", "歐洲"), "Greece": ("希臘", "🇬🇷", "歐洲"), "Poland": ("波蘭", "🇵🇱", "歐洲"),
    "Estonia": ("愛沙尼亞", "🇪🇪", "歐洲"), "Latvia": ("拉脫維亞", "🇱🇻", "歐洲"), "Lithuania": ("立陶宛", "🇱🇹", "歐洲"),
    "Georgia": ("喬治亞", "🇬🇪", "歐亞交界"), "Armenia": ("亞美尼亞", "🇦🇲", "歐亞交界"), "Azerbaijan": ("亞塞拜然", "🇦🇿", "歐亞交界"),
    "Nepal": ("尼泊爾", "🇳🇵", "亞洲"), "India": ("印度", "🇮🇳", "亞洲"), "Vietnam": ("越南", "🇻🇳", "亞洲"),
    "Cambodia": ("柬埔寨", "🇰🇭", "亞洲"), "Indonesia": ("印尼", "🇮🇩", "亞洲"), "Australia": ("澳洲", "🇦🇺", "大洋洲"),
    "New Zealand": ("紐西蘭", "🇳🇿", "大洋洲"), "Cuba": ("古巴", "🇨🇺", "北美洲"), "Bolivia": ("玻利維亞", "🇧🇴", "南美洲"),
    "Peru": ("秘魯", "🇵🇪", "南美洲"), "Chile": ("智利", "🇨🇱", "南美洲"), "Switzerland": ("瑞士", "🇨🇭", "歐洲"),
}

NAME = {
    "Eiffel Tower": "巴黎・艾菲爾鐵塔", "Notre-Dame Cathedral": "巴黎・聖母院", "Mont-Saint-Michel": "聖米歇爾山",
    "Palace of Versailles": "凡爾賽宮", "Big Ben": "倫敦・大笨鐘", "Tower Bridge": "倫敦・塔橋", "London Eye": "倫敦眼",
    "Edinburgh Castle": "愛丁堡城堡", "Times Square": "紐約・時代廣場", "Empire State Building": "紐約・帝國大廈",
    "Statue of Liberty": "紐約・自由女神像", "Central Park": "紐約・中央公園", "Golden Gate Bridge": "舊金山・金門大橋",
    "Santa Monica Pier": "洛杉磯・聖塔莫尼卡碼頭", "Millennium Park": "芝加哥・千禧公園", "Space Needle": "西雅圖・太空針塔",
    "Waikiki Beach": "檀香山・威基基海灘", "Diamond Head": "檀香山・鑽石頭山", "CN Tower": "多倫多・加拿大國家電視塔",
    "Vancouver Waterfront": "溫哥華・海濱", "Old Montreal": "蒙特婁舊城", "Shibuya Crossing": "東京・澀谷十字路口",
    "Sensō-ji Temple": "東京・淺草寺", "Chureito Pagoda": "富士吉田・忠靈塔", "Fushimi Inari-taisha": "京都・伏見稻荷大社",
    "Forbidden City": "北京・故宮", "the Bund": "上海・外灘", "Mutianyu Great Wall": "慕田峪長城",
    "Gyeongbokgung Palace": "首爾・景福宮", "Grand Palace": "曼谷・大皇宮", "Wat Arun": "曼谷・鄭王廟",
    "Marina Bay Sands": "新加坡・濱海灣金沙", "Burj Khalifa": "杜拜・哈里發塔", "Sheikh Zayed Grand Mosque": "阿布達比・謝赫扎耶德大清真寺",
    "Souq Waqif": "杜哈・瓦奇夫市集", "Petra": "佩特拉古城", "Hagia Sophia": "伊斯坦堡・聖索菲亞",
    "Galata Tower": "伊斯坦堡・加拉達塔", "Göreme": "卡帕多奇亞・格雷梅", "Colosseum": "羅馬・競技場",
    "Trevi Fountain": "羅馬・特雷維噴泉", "St Mark's Square": "威尼斯・聖馬可廣場", "Cattedrale di Santa Maria del Fiore": "佛羅倫斯・聖母百花大教堂",
    "Milan Cathedral": "米蘭大教堂", "Positano": "波西塔諾", "Sagrada Família": "巴塞隆納・聖家堂", "Park Güell": "巴塞隆納・奎爾公園",
    "Plaza de España": "塞維亞・西班牙廣場", "Alhambra": "格拉納達・阿爾罕布拉宮", "Ribeira": "波多・里貝拉河岸",
    "Belém Tower": "里斯本・貝倫塔", "Christ the Redeemer": "里約熱內盧・救世基督像", "Obelisco": "布宜諾斯艾利斯・方尖碑",
    "Ángel de la Independencia": "墨西哥城・獨立天使", "Chichén Itzá": "奇琴伊察", "Table Mountain": "開普敦・桌山",
    "Pyramids of Giza": "吉薩金字塔", "Karnak Temple": "路克索・卡納克神廟", "Jemaa el-Fnaa": "馬拉喀什・不眠廣場",
    "Chefchaouen": "藍色山城舍夫沙萬", "Fez el-Bali": "非斯舊城", "Saint Basil's Cathedral": "莫斯科・聖瓦西里大教堂",
    "State Hermitage Museum": "聖彼得堡・冬宮", "Brandenburg Gate": "柏林・布蘭登堡門", "Neuschwanstein Castle": "新天鵝堡",
    "Cologne Cathedral": "科隆大教堂", "Elbphilharmonie": "漢堡・易北愛樂廳", "Charles Bridge": "布拉格・查理大橋",
    "Old Town Square": "布拉格・老城廣場", "St. Stephen's Cathedral": "維也納・聖史蒂芬大教堂", "Schönbrunn Palace": "維也納・美泉宮",
    "Parliament": "布達佩斯・國會大廈", "Fisherman's Bastion": "布達佩斯・漁人堡", "Little Mermaid": "哥本哈根・小美人魚",
    "Nyhavn": "哥本哈根・新港", "Gamla Stan": "斯德哥爾摩・老城", "Oslo Opera House": "奧斯陸歌劇院",
    "Helsinki Cathedral": "赫爾辛基大教堂", "Hallgrímskirkja": "雷克雅維克・哈爾格林姆教堂", "Ha'penny Bridge": "都柏林・半便士橋",
    "Cliffs of Moher": "莫赫懸崖", "Grand Place": "布魯塞爾・大廣場", "Bruges": "布魯日", "Dubrovnik Old Town": "杜布羅夫尼克舊城",
    "Oia": "聖托里尼・伊亞", "Acropolis of Athens": "雅典衛城", "Main Market Square": "克拉科夫・中央廣場",
    "Warsaw Old Town": "華沙舊城", "Tallinn Old Town": "塔林舊城", "Riga Old Town": "里加舊城", "Vilnius Old Town": "維爾紐斯舊城",
    "Tbilisi Old Town": "提比里斯舊城", "Republic Square": "葉里溫・共和廣場", "Icherisheher": "巴庫・內城",
    "Thamel": "加德滿都・塔美爾", "Taj Mahal": "阿格拉・泰姬瑪哈陵", "Gateway of India": "孟買・印度門", "Hawa Mahal": "齋浦爾・風之宮",
    "Hanoi Old Quarter": "河內・舊城區", "Ha Long Bay": "下龍灣", "Angkor Wat": "吳哥窟", "Borobudur": "婆羅浮屠",
    "Tegallalang Rice Terraces": "峇里島・德格拉朗梯田", "Sydney Opera House": "雪梨歌劇院", "Twelve Apostles": "十二門徒岩",
    "Uluru": "烏魯魯（艾爾斯岩）", "Sky Tower": "奧克蘭・天空塔", "Queenstown": "皇后鎮", "Old Havana": "哈瓦那舊城",
    "Salar de Uyuni": "烏尤尼鹽沼", "Cusco": "庫斯科", "Machu Picchu": "馬丘比丘", "Valparaíso": "瓦爾帕萊索",
    "Ahu Tongariki": "復活節島・摩艾石像", "Matterhorn": "馬特洪峰", "Interlaken": "因特拉肯",
    "Louvre Museum": "巴黎・羅浮宮", "Marienplatz": "慕尼黑・瑪利亞廣場", "Church of the Holy Sepulchre": "耶路撒冷・聖墓教堂",
    "Sultan Qaboos Grand Mosque": "馬斯喀特・蘇丹卡布斯大清真寺",
}


def decoded(url: str) -> str:
    return urllib.parse.unquote(url)


def clean_credit(text):
    if not text:
        return "Wikimedia Commons 貢獻者"
    text = re.sub(r"\s*This image was made by.*$", "", text)
    text = re.sub(r"\s*Email.*$", "", text)
    text = text.replace("…", "").strip(" ,;")
    return text[:60] or "Wikimedia Commons 貢獻者"


def hints(continent, lat, lng, flag, country):
    ns = "北半球" if lat >= 0 else "南半球"
    ew = "東經" if lng >= 0 else "西經"
    return [f"這裡在{continent}", f"{ns}・{ew}約 {round(abs(lng) / 10) * 10} 度", f"國旗是 {flag}"]


spots = {}
for row in rows:
    if any(fragment in decoded(row["imageUrl"]) for fragment in DROP):
        continue
    name = row["name"]
    if name not in NAME:
        raise SystemExit(f"missing zh name for {name}")
    country_zh, flag, continent = COUNTRY[row["country"]]
    spot = spots.setdefault(name, {
        "name": NAME[name],
        "country": country_zh,
        "flag": flag,
        "lat": row["lat"],
        "lng": row["lng"],
        "hints": hints(continent, row["lat"], row["lng"], flag, country_zh),
        "photos": [],
    })
    spot["photos"].append({
        "url": row["imageUrl"],
        "page": row.get("imagePage") or "",
        "credit": clean_credit(row.get("credit")),
        "license": row.get("license") or "CC",
    })

out = []
for i, spot in enumerate(spots.values(), start=1):
    out.append({"id": f"w{i}", **spot})

header = '''/**
 * GENERATED by scripts/build-geo-photos.py — do not edit by hand.
 *
 * Landmark spots with freely licensed Wikimedia Commons photos (from the
 * reference WorldGuessr clone's geosearch dump). Photos are hot-linked from
 * Wikimedia and need no API key; credit + licence are shown at the reveal.
 */
import type { GeoLocation } from "./geoLocations";

export const GEO_PHOTO_SPOTS: GeoLocation[] = '''
(ROOT / "src/engine/geoPhotoSpots.ts").write_text(header + json.dumps(out, ensure_ascii=False, indent=2) + ";\n")
print(f"{len(out)} spots, {sum(len(s['photos']) for s in out)} photos")
