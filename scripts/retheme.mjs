// retheme.mjs —— 世界观重塑：《平行宇宙大乱斗》
// 铁律：只改展示层 name/desc，id/数值/机制一个字不动。
// 四类痕迹：影片角色(Monster→角色卡，正派/反派/分身)、科技道具(Spell)、时空陷阱(Trap)、平行宇宙环境(场地→宇宙)。
import { readFileSync, writeFileSync } from 'node:fs';

const CARD_OVERRIDES = {
  /* ── 角色卡 · 正派/反派/群像 —— 各宇宙影片里的角色（原 Monster）── */
  // Common：龙套与配角，也是痕迹
  Battle_Hound: ['追车戏恶犬', '冲锋。动作片里那条永远追得上主角的狗。'],
  Bog_Toad: ['沼泽兵', '战争片里趴在泥水中、等了一整部戏的配角。'],
  Bramble_Cave: null, // 占位防误删（无此卡）
  Bramble_Cat: ['荆棘女贼', '侠盗片里没人看清过她怎么出手的。'],
  Cave_Spider: ['矿洞影魔', '恐怖片角色。一口通常就够了。'],
  Cinder_Imp: ['片场小火魔', '特技戏专用，指尖滚烫，导演说再来一条。'],
  Coral_Fish: ['珊瑚鱼群', '纪录片角色：单体无害，鱼群能在几秒内剔光血肉。'],
  Dusk_Bat: ['夜幕信使', '暗黑片的斥候，自暗影俯冲而下，直取无防备之敌。'],
  Ember_Fox: ['余烬狐女', '在火中起舞，仿佛烈焰根本不存在。'],
  Flame_Pup: ['爆破组学徒', '它的吠叫几乎和撕咬一样凶猛。'],
  Forest_Wolf: ['林线伏击者', '冲锋。还没等对方反应过来，它已从林线跃出。'],
  Frost_Beetle: ['冰壳甲虫', '冰封的外壳让它出乎意料地坚韧。'],
  Gravel_Hound: ['采石场看门犬', '废土片角色：在采石场培育，在战场上使用。'],
  Hollow_Shade: ['空洞替身', '比角色更像虚影——难以捉摸。'],
  Iron_Squire: ['见习场务', '坚定的片场新人，挡光的板子从不离手。'],
  Moss_Creeper: ['苔原慢行客', '文艺片角色：缓慢，却让人无法忽视。'],
  Mud_Golem: ['河滩泥偶', '被遗忘的剧本草稿以河滩的黏土塑成了它。'],
  Night_Owl: ['夜巡者', '惊悚片角色：寂静，耐心，暗夜中致命。'],
  River_Sprite: ['河畔拾光者', '奇幻片里诞生于水流与岸交界处的轻盈精灵。'],
  Rock_Tortoise: ['玄岩老僧', '武侠片里挡路的扫地僧。你要在这儿耗上一阵子了。'],
  Sand_Crawler: ['沙海幼虫', '沙漠冒险片开场必见。人畜无害？你会惊讶的。'],
  Shield_Bearer: ['举牌人墙', '一堵由金属与决心筑成的高墙。'],
  Stone_Elemental: ['暴走岩灵', '古老剧本的意识，化作暴烈的形体。'],
  Stone_Guard: ['石垒侍卫', '守住阵线，让主角得以推进。'],
  Storm_Crow: ['风暴邮差', '自长空尖啸而过，眨眼即逝。'],
  Swamp_Rat: ['沼泽拾荒者', '小巧、迅捷，而且出奇地难以捕捉。'],
  Vine_Lurker: ['藤蔓伪装者', '毫不起眼地融入灌木，从容得令人发毛。'],
  // Uncommon：有名字的角色
  Arcane_Familiar: ['场记魔宠', '战吼：抽1张牌。忠实的场记，总带来好消息。'],
  Blazing_Imp: ['纵火惯犯', '战吼：对敌方分身造成3点伤害。黑色电影里没人替他顶罪。'],
  Bone_Archer: ['骸骨神箭手', '每一支箭都带着从古骨中蒸馏出的致命毒液。'],
  Crystal_Golem: ['晶壳机甲', '科幻片里封存在纯粹能量外壳中的不破机甲。'],
  Echo_Wraith: ['回响残像', '被删掉过一次的镜头——它永远不会忘记第一条时间线。'],
  Frostbite_Owl: ['霜蚀狙手', '一记凝视，便让猎物动弹不得。'],
  Frost_Wisp: ['霜雾幽灵', '它的触碰抽走温度，只留眩晕。'],
  Healing_Wisp: ['医疗包精灵', '战吼：为你的分身恢复3点生命值。'],
  Iron_Bulwark: ['铁壁武行组', '它挡下所有攻击，你的角色就不必了。'],
  Lava_Hound: ['熔岩追猎犬', '战吼：对敌方分身造成2点伤害。'],
  Plague_Rat: ['疫潮传播者', '亡语：对所有敌人造成1点伤害。杀青了还要咬上一口。'],
  Shadow_Stalker: ['片场卧底', '冲锋。在守卫察觉之前，便已穿过所有防线。'],
  Stone_Sentinel: ['开机纪念石像', '早在第一次开机之前便已矗立的古老巨像。'],
  Tide_Caller: ['唤潮编导', '战吼：抽1张牌。向大海开口，大海便会回应。'],
  Venom_Fang: ['毒刃替身', '藏于暗影，静待最佳时机。'],
  Wind_Dancer: ['威亚特技演员', '冲锋。登场的瞬间便跃入战团。'],
  // Rare：单元剧主角与劲敌
  Blaze_Hydra: ['烈焰九头机甲', '战吼：对敌方分身造成3点伤害。然后继续进攻。'],
  Blazing_Phoenix: ['炽焰女侠', '冲锋。从自己的灰烬中重拍，怒火依旧。'],
  Bone_Knight: ['骸骨骑士', '亡语：抽1张牌。纵使倒下，也把下一件道具递到你手里。'],
  Charging_Boar: ['特技车手', '冲锋。不要刹车，不要NG。'],
  Crypt_Guardian: ['古墓守夜人', '亡语：为你的分身恢复4点生命值。守护超越剧终。'],
  Flame_Imp: ['打火机小子', '战吼：对敌方分身造成3点伤害。'],
  Frost_Warden: ['冰霜关主', '它冰冷的凝视让敌人寸步难行。'],
  Mirror_Shade: ['镜中分身', '战吼：为你的分身恢复3点生命值。另一条时间线的你。'],
  Phantom_Assassin: ['幻影刺客', '冲锋。凭空现身，一击即逝。'],
  Plague_Bearer: ['携疫信使', '亡语：对敌方分身造成2点伤害。生死皆致命。'],
  Raging_Wolf: ['群演头目', '冲锋。一千个人的场面里有他，就一定有乱。'],
  Siege_Colossus: ['攻城级机甲', '每一步都令摄影机颤抖。'],
  Soul_Reaper: ['收割者主角', '每一个杀青的角色都让它更强大。'],
  Thunder_Drake: ['雷霆战姬', '战吼：对敌方分身造成4点伤害。'],
  Void_Stalker: ['虚空影猎手', '剧毒加潜行——噩梦般的组合。'],
  // Epic：大片角色
  Abyssal_Horror: ['深渊凝视者', '亡语：对敌方分身造成6点伤害。深渊总能得偿所愿。'],
  Chaos_Serpent: ['混沌之蛇', '随着毒液注入混沌。'],
  Death_Harbinger: ['死亡预告片', '生命与剧毒等量齐观——都留给了敌人。'],
  Ember_Elemental: ['余烬暴走体', '战吼：对敌方分身造成4点伤害。'],
  Eternal_Guardian: ['永不清场的守卫', '无法被摧毁，也无法被拒绝。'],
  Inferno_Drake: ['炼狱火龙', '战吼：对敌方分身造成5点伤害。它降临时天空燃烧。'],
  Reckless_Berserker: ['无保护替身', '冲锋。不要威亚，不要NG，不要退路。'],
  Shadow_Wraith: ['暗影掠食者', '窃取每一个被它触及者的生命之力。'],
  Storm_Rider: ['风暴骑手', '冲锋。摩托车与雷暴齐鸣。'],
  Storm_Titan: ['风暴泰坦', '风暴从不征求意见。'],
  // Legendary：跨时空的传奇
  Malachar_Doomcaller: ['马拉卡尔·末日呼唤者', '战吼：对敌方分身造成8点伤害。仅他的嗓音便能令摄影棚崩塌。'],
  Solarius_the_Radiant: ['光辉者索拉里斯', '古老的光之使者。它的存在本身便能治愈盟友、致盲敌人。'],
  Void_Sovereign: ['虚空影后', '亡语：对敌方分身造成8点伤害。它吞噬一切——包括剧终本身。'],

  /* ── 科技道具 —— 各时空的工程 leftovers（原 Spell）── */
  Arcane_Missile: ['信号弹', '对敌方分身造成3点伤害。'],
  Arcane_Surge: ['剧透广播', '从你的牌组中抽1张牌。'],
  Cantrip: ['场记板', '打板。从你的牌组中抽1张牌。'],
  Ember_Shot: ['信号枪', '对敌方分身造成3点伤害。'],
  Fireball: ['等离子手雷', '对敌方分身造成4点伤害。'],
  Healing_Touch: ['纳米医疗贴', '为你的分身恢复4点生命值。'],
  Mending_Light: ['应急焊枪', '为你的分身恢复2点生命值。'],
  Minor_Flame: ['打火机', '对敌方分身造成2点伤害。'],
  Premonition: ['睡前笔记', '从你的牌组中抽1张牌。'],
  Quick_Draw: ['快进键', '从你的牌组中抽1张牌。'],
  Restore: ['修复台', '为你的分身恢复5点生命值。'],
  Scorch: ['烧录器', '对敌方分身造成5点伤害。'],
  Arcane_Barrage: ['弹幕发生器', '对敌方分身造成5点伤害。'],
  Arcane_Blast: ['冲击波护腕', '对敌方分身造成4点伤害。'],
  Chain_Lightning: ['特斯拉线圈', '对敌方分身造成6点伤害。'],
  Cinder_Blast: ['尘土弹', '对敌方分身造成6点伤害。'],
  Divination: ['剧本透印', '从你的牌组中抽1张牌。'],
  Firebolt: ['火漆弹', '对敌方分身造成3点伤害。'],
  Flash_Flood: ['消防水炮', '对敌方分身造成7点伤害。'],
  Frost_Nova: ['冷冻喷雾', '对敌方分身造成4点伤害。'],
  Greater_Heal: ['急救舱', '为你的分身恢复7点生命值。'],
  Life_Tap: ['输血泵', '为你的分身恢复4点生命值。'],
  Spirit_Mend: ['缝合仪', '为你的分身恢复5点生命值。'],
  Sudden_Insight: ['提词器', '从你的牌组中抽1张牌。'],
  Arcane_Storm: ['天气控制器', '对敌方分身造成7点伤害。'],
  Blizzard: ['气象弹头', '对敌方分身造成8点伤害。'],
  Divine_Light: ['影棚顶光', '为你的分身恢复9点生命值。'],
  Mass_Renewal: ['群演唤醒器', '为你的分身恢复8点生命值。'],
  Prophetic_Vision: ['动态分镜', '从你的牌组中抽1张牌。'],
  Soul_Drain: ['灵魂虹吸管', '对敌方分身造成7点伤害。'],
  Spark: ['电火花塞', '对敌方分身造成2点伤害。'],
  Starfall: ['星轨投影仪', '对敌方分身造成8点伤害。'],
  Consecration: ['清场广播', '对所有敌方角色造成2点伤害。'],
  Hellfire: ['燃烧弹', '对所有角色造成3点伤害。'],
  Holy_Nova: ['圣光氙灯', '为你的分身恢复11点生命值。'],
  Meteor_Fall: ['轨道陨石炮', '对敌方分身造成9点伤害。'],
  Meteor_Strike: ['轨道炮击许可', '对敌方分身造成10点伤害。'],
  Rain_of_Arrows: ['无人机箭阵', '对所有敌方角色造成3点伤害。'],
  Revelation: ['完整剧本', '从你的牌组中抽1张牌。泄露的是自己的结局。'],
  Void_Bolt: ['虚空钉', '对敌方分身造成9点伤害。'],
  War_Banner: ['战地扩音器', '赋予你所有角色+2/+2。'],
  World_Ender: ['片场拆迁令', '对敌方分身造成11点伤害。'],
  Apocalypse_Flame: ['终幕焰火', '对敌方分身造成15点伤害。'],
  Cataclysm: ['时间线对撞', '对所有角色造成5点伤害。湮灭面前，众生平等。'],
  Eternitys_Call: ['无限重拍权', '从你的牌组中抽1张牌。'],
  Genesis: ['重启键', '为你的分身恢复15点生命值。'],
  Rally_the_Ancients: ['杀青重聚', '赋予你所有角色+3/+3。它们的力量即你的力量。'],

  /* ── 时空陷阱 —— 埋在时间线里的机关（原 Trap）── */
  Thorn_Snare: ['时间绊索', '敌方攻击时，对所有敌方角色造成2点伤害。'],
  Warning_Ward: ['影子感应器', '每当敌方打出卡牌时，抽1张牌。'],
  Frost_Ambush: ['冷冻埋伏', '敌方攻击时，对所有角色造成2点伤害。'],
  Mana_Trap: ['电量陷阱', '当敌方打出法力值消耗大于等于4的卡牌时，获得1颗法力水晶。'],
  Overlord_Trap: ['巨物警报', '敌方打出法力值消耗大于等于5的卡牌时，对其造成5点伤害。'],
  Vengeful_Barrier: ['复仇回波', '敌方攻击时，恢复6点生命值。'],
  Ambush_Coven: ['伏击剧组', '敌方攻击时，对所有敌方角色造成5点伤害。'],
  Blooming_Retribution: ['绽放引信', '在敌方回合开始时，赋予你所有角色+2/+2。'],
  The_Reckoning: ['清算时刻', '敌方攻击时，对所有角色造成8点伤害。空场使用更佳。'],

  /* ── 换宇宙道具（原 Special）── */
  The_Coin: ['时空电池', '本回合获得1颗法力水晶。'],
  Forest: ['日常场记板', '将战场变为日常宇宙。'],
  Vulcano: ['熔核引爆器', '将战场变为熔核宇宙。'],
  Arctic: ['静默沙漏', '将战场变为静默宇宙。'],
  Holy_Ground: ['长明聚光灯', '将战场变为长明宇宙。'],
};

/* ---------- 1) 卡牌 ---------- */
const cardsPath = 'src/data_cards.json';
const cards = JSON.parse(readFileSync(cardsPath, 'utf8'));
const missing = [];
for (const c of cards) {
  const o = CARD_OVERRIDES[c.id];
  if (o === undefined) { missing.push(c.id); continue; }
  if (o === null) continue; // 占位
  c.name = o[0];
  c.desc = o[1];
}
if (missing.length) throw new Error('未覆盖的卡: ' + missing.join(', '));
for (const k of Object.keys(CARD_OVERRIDES)) {
  if (CARD_OVERRIDES[k] !== null && !cards.some((c) => c.id === k)) {
    throw new Error('映射里有不存在的卡 id: ' + k);
  }
}
writeFileSync(cardsPath, JSON.stringify(cards, null, 1) + '\n');
console.log(`cards ok: ${cards.length} 张全部重命名`);

/* ---------- 2) 宇宙（原环境） ---------- */
const ENVS = [
  { id: 'Forest', name: '日常宇宙', desc: '最接近你出发地的那个时空：没有加成也没有惩罚，公平乱斗的中立之地。' },
  { id: 'Vulcano', name: '熔核宇宙', desc: '时间线正在过热的宇宙：所有角色每回合结束受到1点灼烧伤害。' },
  { id: 'Arctic', name: '静默宇宙', desc: '被冻结的时间线：治疗只有一半效果，且每回合少抽1张牌。' },
  { id: 'HolyGround', name: '长明宇宙', desc: '片场永不熄灯的宇宙：道具系治疗提升50%。' },
];
for (const f of ['src/data_environments.json', 'data/environments.json']) {
  const envs = JSON.parse(readFileSync(f, 'utf8'));
  for (const e of envs) {
    const o = ENVS.find((x) => x.id === e.id);
    if (o) { e.name = o.name; e.desc = o.desc; }
  }
  writeFileSync(f, JSON.stringify(envs, null, 1) + '\n');
}
console.log('environments ok');

/* ---------- 3) 场地(宇宙) 卡池说明 ---------- */
const venuesPath = 'src/data_venues.json';
const venues = JSON.parse(readFileSync(venuesPath, 'utf8'));
for (const v of venues) {
  const o = ENVS.find((x) => x.id === v.id);
  if (o) { v.name = o.name; v.desc = o.desc; }
}
writeFileSync(venuesPath, JSON.stringify(venues, null, 1) + '\n');
console.log('venues ok');
