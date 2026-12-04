# -*- coding: utf-8 -*-
"""主题灵感词表（RS-18）：每个词分到一个题材；禁用规则单独维护，状态由用户裁定。生成 words.csv（全部词、题材、规则与
是否可用）与游戏用的 theme-words.ts（只含可用的词）。

物件词：Quick, Draw! 345 类（Google，CC BY 4.0）；场景词：Places365 365 类（MIT CSAIL，MIT 许可）；词少的题材（海洋、动物、
玩具、节日、太空、童话）另从 Open Images 600 类（Google，CC BY 4.0）里补物件词，只取这几个题材需要的。

禁用的选择权在用户（2026-12-04：「哪些是禁用,哪些是可用,你给我维护清楚,不要给我随意删除,选择权在我」）：规则的状态只有
用户裁定的「禁用」才会把词排除；「待定」与「可用」的词都进词表。改题材、改分类或改规则状态时改本文件后重跑：
python3 classify.py
"""
import csv
import os

HERE = os.path.dirname(os.path.abspath(__file__))
TS_OUT = os.path.join(HERE, "../../../../src/server/theme-words.ts")

CATEGORIES = [
    "landscape", "ocean", "plant", "animal", "food", "building", "vehicle",
    "item", "toy", "festival", "space", "fairy_tale", "sport",
]
CATEGORY_TITLES = {
    "landscape": "风景", "ocean": "海洋", "plant": "植物", "animal": "动物", "food": "食物",
    "building": "建筑", "vehicle": "交通", "item": "物品", "toy": "玩具", "festival": "节日",
    "space": "太空", "fairy_tale": "童话", "sport": "运动",
}

# ---- 物件（Quick, Draw!）：每个词的题材 ----
OBJECT_CATEGORY = {
    "landscape": "campfire cloud lightning rain rainbow snowflake hurricane tornado beach mountain pond river",
    "ocean": "crab lobster octopus dolphin fish sea turtle shark whale ocean pool",
    "plant": "bush cactus flower grass house plant leaf mushroom palm tree tree garden",
    "animal": "ant bee butterfly snail bat bear bird camel cat cow crocodile dog duck elephant flamingo frog "
    "giraffe hedgehog horse kangaroo lion monkey mouse owl panda parrot penguin pig rabbit raccoon rhinoceros "
    "sheep snake squirrel swan tiger zebra mosquito scorpion spider",
    "food": "apple asparagus banana blackberry blueberry bread broccoli cake carrot cookie donut grapes "
    "hamburger hot dog ice cream lollipop onion peanut pear peas pineapple pizza popsicle potato sandwich "
    "steak strawberry string bean watermelon wine bottle wine glass",
    "building": "barn house The Eiffel Tower The Great Wall of China jail bridge church hospital lighthouse "
    "skyscraper windmill",
    "vehicle": "aircraft carrier airplane ambulance bicycle bulldozer bus canoe car cruise ship firetruck "
    "helicopter hot air balloon motorbike pickup truck police car sailboat school bus speedboat submarine "
    "tractor train truck van",
    "item": "alarm clock anvil axe backpack basket bathtub bed belt bench binoculars book bowtie bracelet "
    "broom bucket camera ceiling fan cello cell phone chair chandelier clarinet clock compass computer "
    "cooler couch diamond dishwasher door dresser drill drums envelope eyeglasses fan feather fire hydrant "
    "fireplace flashlight flip flops floor lamp fork frying pan garden hose guitar hammer harp hat headphones "
    "hot tub hourglass jacket key ladder laptop light bulb lipstick mailbox megaphone microphone microwave "
    "mug necklace oven paintbrush paint can pants pencil piano pillow pliers purse radio rake saw saxophone "
    "scissors screwdriver shoe shorts shovel sink sleeping bag sock spoon stereo stethoscope stove streetlight "
    "suitcase sweater table teapot telephone television tent toaster toothbrush toothpaste traffic light "
    "trombone trumpet t-shirt umbrella vase violin washing machine wristwatch "
    "arm beard brain ear elbow eye face finger foot goatee hand knee leg moustache mouth nose toe tooth "
    "The Mona Lisa animal migration calculator calendar camouflage circle hexagon keyboard line map octagon "
    "passport postcard spreadsheet square squiggle stitches stop sign triangle zigzag "
    "bandage bottlecap eraser fence marker nail paper clip picture frame power outlet remote control stairs "
    "wheel cannon knife lighter matches rifle skull sword syringe toilet underwear coffee cup cup",
    "toy": "boomerang crayon see saw swing set teddy-bear smiley face roller coaster waterslide",
    "festival": "birthday cake candle lantern snowman",
    "space": "flying saucer moon star sun",
    "fairy_tale": "crown angel mermaid dragon castle",
    "sport": "baseball baseball bat basketball diving board dumbbell golf club helmet hockey puck hockey stick "
    "parachute rollerskates skateboard snorkel soccer ball tennis racquet yoga",
}

# ---- 补充物件（Open Images）：只给词少的题材，类名 → 题材 ----
SUPPLEMENT = {
    "ocean": ["Starfish", "Jellyfish", "Oyster", "Surfboard"],
    "animal": ["Caterpillar", "Dragonfly", "Ladybug", "Beetle"],
    "toy": ["Kite", "Dice", "Ball", "Flying disc", "Maracas"],
    "festival": ["Christmas tree", "Balloon", "Pumpkin"],
    "space": ["Rocket"],
    "fairy_tale": ["Tiara"],
}

# ---- 场景（Places365）：每个类名的题材 ----
SCENE_CATEGORY = {
    "landscape": "badlands butte campsite canal/natural canyon cliff creek crevasse desert/sand desert/vegetation "
    "desert_road farm field_road forest_path forest_road glacier grotto hot_spring ice_shelf lake/natural marsh "
    "mountain mountain_path mountain_snowy pasture pond river rock_arch rope_bridge sky snowfield swamp "
    "swimming_hole tundra valley volcano waterfall watering_hole wind_farm trench excavation "
    "archaelogical_excavation",
    "ocean": "aquarium beach boardwalk coast fishpond harbor ice_floe iceberg islet lagoon ocean pier "
    "underwater/ocean_deep wave oilrig",
    "plant": "bamboo_forest botanical_garden corn_field field/cultivated field/wild florist_shop/indoor "
    "forest/broadleaf formal_garden greenhouse/indoor greenhouse/outdoor hayfield japanese_garden lawn orchard "
    "park rainforest rice_paddy roof_garden topiary_garden tree_farm vegetable_garden vineyard wheat_field "
    "zen_garden nursery",
    "animal": "corral kennel/outdoor pet_shop veterinarians_office",
    "food": "bakery/shop candy_store coffee_shop diner/outdoor ice_cream_parlor kitchen market/outdoor pantry "
    "picnic_area pizzeria restaurant_patio sushi_bar banquet_hall bar beer_garden beer_hall butchers_shop "
    "cafeteria delicatessen dining_hall dining_room fastfood_restaurant food_court galley pub/indoor restaurant "
    "restaurant_kitchen wet_bar supermarket market/indoor",
    "building": "alley amphitheater apartment_building/outdoor aqueduct arch balcony/exterior barn beach_house "
    "boathouse bridge building_facade cabin/outdoor campus canal/urban chalet cottage courtyard dam "
    "doorway/outdoor downtown fire_station fountain gazebo/exterior general_store/outdoor house "
    "hunting_lodge/outdoor igloo inn/outdoor kasbah library/outdoor lighthouse mansion medina moat/water "
    "museum/outdoor oast_house office_building patio pavilion plaza porch promenade residential_neighborhood "
    "ruin schoolhouse shed skyscraper stable street tower viaduct village water_tower windmill yard "
    "church/outdoor mosque/outdoor synagogue/outdoor temple/asia pagoda "
    "alcove archive art_gallery art_school art_studio artists_loft assembly_line atrium/public attic auditorium "
    "balcony/interior bank_vault basement bathroom bazaar/indoor bazaar/outdoor beauty_salon bedchamber bedroom "
    "biology_laboratory bookstore booth/indoor bow_window/indoor burial_chamber catacomb cemetery chemistry_lab "
    "church/indoor classroom clean_room closet clothing_store computer_room conference_center conference_room "
    "construction_site corridor courthouse department_store dorm_room dressing_room drugstore elevator/door "
    "elevator_lobby elevator_shaft embassy entrance_hall escalator/indoor fabric_store fire_escape "
    "flea_market/indoor general_store/indoor gift_shop hardware_store home_office home_theater hospital "
    "hospital_room hotel/outdoor hotel_room industrial_area jacuzzi/indoor jail_cell jewelry_shop junkyard "
    "landfill laundromat lecture_room legislative_chamber library/indoor living_room lobby manufactured_home "
    "mausoleum mezzanine motel movie_theater/indoor museum/indoor music_studio natural_history_museum "
    "nursing_home office office_cubicles operating_room pharmacy phone_booth physics_laboratory reception "
    "repair_shop sauna science_museum server_room shoe_shop shopfront shopping_mall/indoor shower slum "
    "staircase storage_room television_room television_studio ticket_booth utility_room waiting_room "
    "youth_hostel army_base arcade barndoor orchestra_pit",
    "vehicle": "airfield boat_deck hangar/outdoor heliport highway landing_deck raft railroad_track runway "
    "train_station/platform airplane_cabin airport_terminal auto_factory auto_showroom berth bus_interior "
    "bus_station/indoor car_interior cockpit crosswalk driveway engine_room garage/indoor garage/outdoor "
    "gas_station hangar/indoor loading_dock lock_chamber parking_garage/indoor parking_garage/outdoor "
    "parking_lot subway_station/platform train_interior",
    "item": "",
    "toy": "amusement_park ball_pit carrousel childs_room playground playroom sandbox toyshop water_park "
    "amusement_arcade kindergarden_classroom recreation_room",
    "festival": "stage/outdoor arena/performance ballroom discotheque stage/indoor",
    "space": "",
    "fairy_tale": "castle palace throne_room tree_house",
    "sport": "arena/hockey athletic_field/outdoor baseball_field basketball_court/indoor bowling_alley "
    "football_field golf_course gymnasium/indoor ice_skating_rink/indoor ice_skating_rink/outdoor racecourse "
    "raceway ski_resort ski_slope soccer_field stadium/baseball stadium/football stadium/soccer "
    "swimming_pool/indoor swimming_pool/outdoor volleyball_court/outdoor arena/rodeo boxing_ring bullring "
    "locker_room martial_arts_gym",
}

# ---- 禁用规则：状态只能是「禁用」「可用」（用户裁定，附原话日期）或「待定」（agent 提议，未裁定，词照常可用）----
BANNED, ALLOWED, PENDING = "禁用", "可用", "待定"
OBJECT_RULES = [
    ("body", "人体部位", PENDING, "",
     "arm beard brain ear elbow eye face finger foot goatee hand knee leg moustache mouth nose toe tooth"),
    ("people", "人物与人形角色", PENDING, "", "angel mermaid yoga The Mona Lisa"),
    ("animal_face", "带脸的动物与角色", ALLOWED, "用户 2026-12-04：「为啥不要动物五官呀,我从来没说这个禁用呀」",
     "bat bear bird camel cat cow crocodile dog dolphin dragon duck elephant fish flamingo frog giraffe hedgehog "
     "horse kangaroo lion monkey mouse owl panda parrot penguin pig rabbit raccoon rhinoceros sea turtle shark "
     "sheep smiley face snake snowman squirrel swan teddy-bear tiger whale zebra"),
    ("text", "文字、数字与抽象图形", PENDING, "",
     "animal migration calculator calendar camouflage circle hexagon keyboard line map octagon passport "
     "postcard spreadsheet square squiggle stitches stop sign triangle zigzag"),
    ("small", "太小或难认", PENDING, "",
     "bandage bottlecap eraser fence marker nail paper clip picture frame power outlet remote control stairs "
     "wheel mosquito"),
    ("weapon", "武器", PENDING, "", "cannon knife rifle sword"),
    ("danger", "危险品、医疗与危险动物", PENDING, "", "lighter matches syringe skull scorpion spider"),
    ("indecent", "不雅与酒类", PENDING, "", "toilet underwear wine bottle wine glass"),
    ("disaster", "灾害与监禁", PENDING, "", "hurricane tornado jail"),
    ("synonym", "与场景词同名或近义", PENDING, "",
     "beach bridge castle church coffee cup cup garden hospital lighthouse mountain ocean pond pool river "
     "roller coaster skyscraper waterslide windmill"),
]
SCENE_RULES = [
    ("indoor", "以人或屏幕为主的室内", PENDING, "",
     "airplane_cabin airport_terminal alcove amusement_arcade archive arena/performance arena/rodeo art_gallery "
     "art_school art_studio artists_loft assembly_line atrium/public attic auditorium auto_factory "
     "auto_showroom balcony/interior ballroom bank_vault banquet_hall basement bathroom bazaar/indoor "
     "beauty_salon bedchamber bedroom berth biology_laboratory bookstore booth/indoor bow_window/indoor "
     "boxing_ring bus_interior bus_station/indoor butchers_shop cafeteria car_interior chemistry_lab "
     "church/indoor classroom clean_room closet clothing_store cockpit computer_room conference_center "
     "conference_room corridor courthouse delicatessen department_store dining_hall dining_room discotheque "
     "dorm_room dressing_room drugstore elevator/door elevator_lobby elevator_shaft embassy engine_room "
     "entrance_hall escalator/indoor fabric_store fastfood_restaurant flea_market/indoor food_court galley "
     "garage/indoor general_store/indoor gift_shop hangar/indoor hardware_store home_office home_theater "
     "hospital_room hotel_room jacuzzi/indoor jewelry_shop kindergarden_classroom laundromat lecture_room "
     "legislative_chamber library/indoor living_room lobby locker_room market/indoor martial_arts_gym "
     "mezzanine movie_theater/indoor museum/indoor music_studio natural_history_museum nursing_home office "
     "office_cubicles operating_room pet_shop pharmacy physics_laboratory reception recreation_room "
     "repair_shop restaurant restaurant_kitchen sauna science_museum server_room shoe_shop "
     "shopping_mall/indoor shower stage/indoor staircase storage_room subway_station/platform supermarket "
     "television_room television_studio ticket_booth train_interior utility_room veterinarians_office "
     "waiting_room youth_hostel orchestra_pit"),
    ("religion", "宗教建筑（宝塔除外）", BANNED, "用户 2026-12-04：「只留宝塔」",
     "church/outdoor mosque/outdoor synagogue/outdoor temple/asia"),
    ("death", "死亡、战争与暴力", PENDING, "",
     "army_base bullring burial_chamber catacomb cemetery jail_cell mausoleum trench"),
    ("bar", "酒吧", PENDING, "", "bar beer_garden beer_hall pub/indoor wet_bar"),
    ("dirty", "脏乱与工业", PENDING, "",
     "archaelogical_excavation construction_site excavation fire_escape gas_station hospital industrial_area "
     "junkyard kennel/outdoor landfill loading_dock lock_chamber oilrig slum"),
    ("plain", "平淡或难认", PENDING, "",
     "barndoor bazaar/outdoor corral crosswalk driveway garage/outdoor hotel/outdoor manufactured_home motel "
     "parking_garage/indoor parking_garage/outdoor parking_lot phone_booth shopfront"),
    ("ambiguous", "歧义", PENDING, "", "arcade nursery"),
]

# Places365 类名转成英文词：去掉下划线；斜杠后的限定词按表处理。
DROP_QUALIFIERS = {"outdoor", "exterior", "natural", "public", "shop"}
SPECIAL = {
    "underwater/ocean_deep": "deep ocean underwater",
    "desert/vegetation": "desert with shrubs",
    "childs_room": "child's room",
    "mountain_snowy": "snowy mountain",
    "train_station/platform": "train station platform",
    "moat/water": "castle moat",
}


def object_word(name: str) -> str:
    """Quick, Draw! 类名：地标去掉冠词并保留大写，其余小写。"""
    return name[4:] if name.startswith("The ") else name.lower()


def scene_word(name: str) -> str:
    if name in SPECIAL:
        return SPECIAL[name]
    base, _, qualifier = name.partition("/")
    base = base.replace("_", " ")
    if not qualifier or qualifier in DROP_QUALIFIERS:
        return base
    return f"{qualifier.replace('_', ' ')} {base}"


def split_words(text: str, vocabulary: list) -> list:
    """按词表最长匹配切分空格分隔的串（物件名里本身有空格，如 hot air balloon）。"""
    tokens = text.split()
    out = []
    i = 0
    by_len = sorted(vocabulary, key=lambda w: -len(w.split()))
    while i < len(tokens):
        for word in by_len:
            n = len(word.split())
            if tokens[i : i + n] == word.split():
                out.append(word)
                i += n
                break
        else:
            raise SystemExit(f"not in vocabulary: {' '.join(tokens[i:i + 4])}")
    return out


def assign(vocabulary, groups, tokenize, what):
    """每个词恰好一个分组（题材或规则）；`complete` 时每个词都必须有分组。"""
    out = {}
    for group, text in groups:
        for word in tokenize(text, vocabulary):
            if word in out:
                raise SystemExit(f"{what}: {word} assigned twice")
            out[word] = group
    return out


def main():
    objects = [l.strip() for l in open(os.path.join(HERE, "quickdraw-categories.txt"), encoding="utf-8") if l.strip()]
    places = [l.split()[0][3:] for l in open(os.path.join(HERE, "places365-categories.txt"), encoding="utf-8") if l.strip()]
    scene_tokens = lambda text, _v: text.split()

    object_category = assign(objects, OBJECT_CATEGORY.items(), split_words, "object category")
    scene_category = assign(places, SCENE_CATEGORY.items(), scene_tokens, "scene category")
    for vocab, cats, what in ((objects, object_category, "object"), (places, scene_category, "scene")):
        missing = [w for w in vocab if w not in cats]
        if missing:
            raise SystemExit(f"{what} without category: {missing}")
    rules = {r[0]: r for r in OBJECT_RULES + SCENE_RULES}
    object_rule = assign(objects, [(r[0], r[4]) for r in OBJECT_RULES], split_words, "object rule")
    scene_rule = assign(places, [(r[0], r[4]) for r in SCENE_RULES], scene_tokens, "scene rule")

    rows = []

    def add(source, original, word, kind, category, rule_id):
        status = rules[rule_id][2] if rule_id else ""
        title = rules[rule_id][1] if rule_id else ""
        rows.append((source, original, word, kind, category, title, status, "no" if status == BANNED else "yes"))

    for word in objects:
        add("quickdraw", word, object_word(word), "object", object_category[word], object_rule.get(word))
    for name in places:
        add("places365", name, scene_word(name), "scene", scene_category[name], scene_rule.get(name))
    open_images = {
        l.split(",", 1)[1].strip()
        for l in open(os.path.join(HERE, "openimages-classes-boxable.csv"), encoding="utf-8")
        if l.strip()
    }
    for category, names in SUPPLEMENT.items():
        for name in names:
            if name not in open_images:
                raise SystemExit(f"not an Open Images class: {name}")
            add("openimages", name, name.lower(), "object", category, None)

    with open(os.path.join(HERE, "words.csv"), "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["source", "original", "word", "kind", "category", "rule", "rule_status", "available"])
        w.writerows(rows)

    available = [r for r in rows if r[7] == "yes"]
    pairs = [(r[2], r[3]) for r in available]
    if len(set(pairs)) != len(pairs):
        dup = sorted({p for p in pairs if pairs.count(p) > 1})
        raise SystemExit(f"duplicate available word within a kind: {dup}")
    lines = [
        "// 主题灵感词表（B2-0005 §1，RS-18）：由 docs/research/assets/theme-words/classify.py 生成，不要手改。",
        "// 物件词来自 Quick, Draw!（Google，CC BY 4.0），词少的题材另从 Open Images（Google，CC BY 4.0）补；场景词来自",
        "// Places365（MIT CSAIL，MIT 许可）。只排除用户裁定为「禁用」的规则下的词（禁用清单见 B2-0005 §1）。",
        'import type { ThemeCategory, ThemeKind } from "./vocab.ts";',
        "",
        "export interface ThemeWord {",
        "  readonly word: string;",
        "  readonly kind: ThemeKind;",
        "  readonly category: ThemeCategory;",
        "}",
        "",
        "const w = (kind: ThemeKind, category: ThemeCategory, words: readonly string[]): ThemeWord[] =>",
        "  words.map((word) => ({ word, kind, category }));",
        "",
        "export const THEME_WORDS: readonly ThemeWord[] = [",
    ]
    for kind in ("object", "scene"):
        for category in CATEGORIES:
            group = [r[2] for r in available if r[3] == kind and r[4] == category]
            if group:
                quoted = ", ".join(f'"{g}"' for g in group)
                lines.append(f'  ...w("{kind}", "{category}", [{quoted}]),')
    lines.append("];")
    with open(TS_OUT, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    print("题材\t物件\t场景（可用）")
    for category in CATEGORIES:
        o = sum(1 for r in available if r[3] == "object" and r[4] == category)
        s = sum(1 for r in available if r[3] == "scene" and r[4] == category)
        print(f"{CATEGORY_TITLES[category]}\t{o}\t{s}")
    print(f"可用 {len(available)} / {len(rows)}")
    for rid, title, status, _note, _words in OBJECT_RULES + SCENE_RULES:
        n = sum(1 for r in rows if r[5] == title)
        print(f"{status}\t{title}\t{n}")


if __name__ == "__main__":
    main()
