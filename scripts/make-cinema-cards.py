# -*- coding: utf-8 -*-
"""平行宇宙电影院 → 卡牌对决 隐藏卡生成器。

单一数据源铁律：片名/兑换码等身份层从电影院 manifest.json 现取；
「能力」层（数值/技能，参考影片剧情）是本文件 CARDS 里的手写设计。
院线改片单后重跑本脚本即可对齐：src/data_cards_cinema.json + src/data_cinema_grants.json
+ public/cinema-posters/*.jpg（海报缩略图，卡面直接嵌原片海报）。

兑换码 = sha1('yanyue-cinema:' + film_id) 前 8 位，服务端 computeAchievements 用同一派生。
"""
import json, hashlib, io, sys, os
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
from PIL import Image

CINEMA = 'D:/projects/bizdev/parallel_cinema'
TCG = 'G:/TCG Web/tcg-web'

def code_of(film_id):
    h = hashlib.sha1(('yanyue-cinema:' + film_id).encode()).hexdigest().upper()
    return f'TICKET-{h[:4]}-{h[4:8]}'

def base(cid, name, rarity, cost, type_, atk, hp, desc, poster, **kw):
    c = {
        'id': cid, 'name': name, 'desc': desc, 'type': type_, 'rarity': rarity,
        'cost': cost, 'attack': atk, 'health': hp,
        'spellEffect': 'None', 'effectValue': 0,
        'battlecryEffect': 'None', 'battlecryValue': 0,
        'deathrattleEffect': 'None', 'deathrattleValue': 0,
        'keywords': [], 'trapTrigger': 'None', 'trapThreshold': 0,
        'isToken': False, 'isStarter': False, 'tokenCount': 0,
        'folder': '平行宇宙电影院', 'tokensToSpawn': [], 'targetEnvironment': None,
        'poster': poster,
    }
    c.update(kw)
    return c

# ── 手写设计层：能力全部参考各片剧情（详见 desc 注释）──
# 强度标尺：隐藏卡 = 十刷换来的，必须比同费用常规卡强一档。
# 常规随从身材曲线(攻+血)：1费2.7 2费4.2 3费5.3 4费6.7 5费8.7 6费10 7费12 → 隐藏卡取曲线+1.5~2；
# 法术对齐同效果常规法术 +2 效果值或 -1 费。
DESIGN = {
    # 《珠光岁月》珍珠为媒，蚌病成珠 —— 受创反而长成珍珠
    'zhi-guang-sui-yue': dict(name='珠光岁月', rarity='Rare', cost=3, type='Monster', atk=3, hp=4,
        desc='岁月把伤口磨成珠光。',
        skill={'trigger': 'onDamaged', 'effect': {'k': 'buffSelf', 'atk': 1, 'hp': 1}, 'text': '蚌病成珠：每次受创后 +1/+1'}),
    # 《超时空古城》古城跨越时空回响 —— 法力随时空涨潮（5费8.7+2 → 6/6，另带回声涨潮）
    'chao-shi-kong-gu-cheng': dict(name='超时空古城', rarity='Epic', cost=5, type='Monster', atk=6, hp=6,
        desc='城墙在无数个时空里同时矗立，回声彼此送达。',
        skill={'trigger': 'turnStart', 'effect': {'k': 'gainMana', 'v': 1}, 'text': '古城回声：每回合初 +1 法力（上限 10）'}),
    # 《石之魂》顽石有灵，慢而坚韧 —— 石棱磨甲（4费6.7+2 → 3/7 嘲讽）
    'shi-zhi-hun': dict(name='石之魂', rarity='Rare', cost=4, type='Monster', atk=3, hp=7,
        desc='石头不是没有灵魂，只是懒得证明。', keywords=['Taunt'],
        skill={'trigger': 'onDamaged', 'effect': {'k': 'debuffAttacker', 'atk': 1}, 'text': '石棱磨甲：受击后攻方 -1 攻击'}),
    # 《时空之谜》谜底只向空白显露 —— 2费白板4.2，它2/3且留白即抽（+1.3带过牌）
    'shi-kong-zhi-mi': dict(name='时空之谜', rarity='Epic', cost=2, type='Monster', atk=2, hp=3,
        desc='谜面写满就找不到答案了——留出空白。',
        skill={'trigger': 'turnStart', 'cond': {'c': 'handCount', 'op': '<=', 'v': 3}, 'effect': {'k': 'draw', 'v': 1}, 'text': '谜底显露：回合初若手牌≤3，抽 1 张'}),
    # 《泰顺赋》廊桥山水养人 —— 桥体本身就护得住人（4费6.7+2 → 4/6 疗养）
    'tai-shun-fu': dict(name='泰顺赋', rarity='Rare', cost=4, type='Monster', atk=4, hp=6,
        desc='廊桥横跨的不是溪，是急匆匆的年月。',
        skill={'trigger': 'turnEnd', 'effect': {'k': 'healHero', 'v': 2}, 'text': '山水养人：回合末分身回复 2'}),
    # 《犹豫·上》大抉择令世界失衡 —— 3费5.3+2，且反噬打穿英雄
    'you-yu-hui-hui-mie-shi-jie-shang': dict(name='你的每一次犹豫都会毁灭世界·上', rarity='Epic', cost=3, type='Monster', atk=4, hp=3,
        desc='她每犹豫一次，世界就裂开一寸。片尾，裂缝已经爬满天空。',
        skill={'trigger': 'onEnemyPlay', 'cond': {'c': 'playedCostAbove', 'v': 4}, 'effect': {'k': 'damageEnemyHero', 'v': 3}, 'text': '失衡的代价：敌方打出费用≥5 的牌后，其分身受 3'}),
    # 《犹豫·下》世界无差别坍塌，之后才有重建 —— 常规4费全场受3，它5费全场受6
    'you-yu-hui-hui-mie-shi-jie-xia': dict(name='你的每一次犹豫都会毁灭世界·下', rarity='Legendary', cost=5, type='Spell', atk=0, hp=0,
        desc='世界确实毁灭了。然后她发现了比犹豫更糟的事：后悔。',
        spellEffect='DamageAllMinions', effectValue=6),
    # 《犹豫·电影版》长片重制：大场馆里每一次出手都震塌一片天（6费10+2，崩解升 2）
    'film-1792857578222': dict(name='你的每一次犹豫都会毁灭世界·电影版', rarity='Legendary', cost=6, type='Monster', atk=6, hp=6,
        desc='同样的故事，更大场馆里的每一次出手都震塌一片天。',
        keywords=['Taunt'],
        skill={'trigger': 'onAttack', 'effect': {'k': 'damageAllEnemies', 'v': 2}, 'text': '世界崩解：每次攻击后敌方随从全体受 2'}),
    # 《美与和平》美在和平里才得以歇息 —— 常规3费奶5，它3费奶7（同费+2）
    'mei-yu-he-ping': dict(name='美与和平', rarity='Epic', cost=3, type='Spell', atk=0, hp=0,
        desc='美从不在战乱里过夜，它只在和平中歇息。',
        spellEffect='Heal5', effectValue=7),
    # 《无人歌神》无人听时唱得更响 —— 3费5.3+2，受伤高歌更狠
    'wu-ren-ge-shen': dict(name='无人歌神', rarity='Epic', cost=3, type='Monster', atk=3, hp=4,
        desc='没有观众的那一夜，他把话筒捏出了血，然后全场起立——尽管根本没有全场。',
        skill={'trigger': 'onHeroDamaged', 'effect': {'k': 'buffSelf', 'atk': 2, 'hp': 2}, 'text': '无人听我，便唱得更响：分身受伤后 +2/+2'}),
}

def main():
    man = json.load(open(f'{CINEMA}/content/manifest.json', encoding='utf-8'))
    sched = {}
    for s in man.get('schedules', []):
        sched.setdefault(s['id'], s)  # 同片多场次取第一条

    out_dir = f'{TCG}/public/cinema-posters'
    os.makedirs(out_dir, exist_ok=True)
    cards, grants = [], {}
    for fid, d in DESIGN.items():
        if fid not in sched:
            print(f'!! manifest 无此片，跳过: {fid}')
            continue
        s = sched[fid]
        cid = DESIGN_FILM2CARD[fid]
        ext = os.path.splitext(s['poster'])[1] or '.jpg'
        dst = f'{out_dir}/{cid}{ext}'
        im = Image.open(f"{CINEMA}/content/{s['poster']}")
        im.thumbnail((450, 800))
        im.convert('RGB').save(dst, 'JPEG', quality=70) if ext.lower() in ('.jpg', '.jpeg') else im.save(dst)
        code = code_of(fid)
        cards.append(base(cid, d['name'], d['rarity'], d['cost'], d['type'], d['atk'], d['hp'],
                          d['desc'], f'/cinema-posters/{cid}{ext}',
                          **{k: v for k, v in d.items() if k in ('keywords', 'skill', 'spellEffect', 'effectValue')}))
        grants[code] = [cid]

    # 犹豫·下 与 电影版 是同一 IP 不同条目：都收
    films = [{'filmId': fid, 'cardId': DESIGN_FILM2CARD[fid], 'title': s['title'],
              'planeName': s.get('plane_name', ''), 'poster': f'/cinema-posters/{DESIGN_FILM2CARD[fid]}{os.path.splitext(s["poster"])[1] or ".jpg"}',
              'code': code_of(fid)}
             for fid, s in ((f, sched[f]) for f in DESIGN if f in sched)]
    json.dump(cards, open(f'{TCG}/src/data_cards_cinema.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    json.dump(grants, open(f'{TCG}/src/data_cinema_grants.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    json.dump(films, open(f'{TCG}/src/data_cinema_films.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print(f'生成 {len(cards)} 张隐藏卡 + {len(grants)} 个兑换码')
    for c in cards:
        print(grants[code_of([k for k, v in DESIGN_FILM2CARD.items() if v == c["id"]][0])], c['id'], c['name'], c['rarity'], c['poster'])

DESIGN_FILM2CARD = {
    'zhi-guang-sui-yue': 'Film_Pearl_Times',
    'chao-shi-kong-gu-cheng': 'Film_TimeCity',
    'shi-zhi-hun': 'Film_Stone_Soul',
    'shi-kong-zhi-mi': 'Film_Time_Riddle',
    'tai-shun-fu': 'Film_Taishun_Ode',
    'you-yu-hui-hui-mie-shi-jie-shang': 'Film_Hesitation_Upper',
    'you-yu-hui-hui-mie-shi-jie-xia': 'Film_Hesitation_Lower',
    'film-1792857578222': 'Film_Hesitation_Feature',
    'mei-yu-he-ping': 'Film_Beauty_Peace',
    'wu-ren-ge-shen': 'Film_Silent_Singer',
}

if __name__ == '__main__':
    main()
