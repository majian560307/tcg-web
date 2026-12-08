// retheme-avatars.mjs — 「衍月·平行世界系列」12 张传说角色卡（幂等：按 id 先删后加）
// 世界观依据：OSM 开源元宇宙官网——衍月是社区共用形象「穿越时空的少女」，她本人就有无数分身。
// v2 口径（12-09 用户拍板）：分身=不同平行世界的衍月本人，天马行空的宇宙想象力，
// 不再拘泥剧组职业身份。机制全部复用引擎已验证的 SpellEffect 枚举/关键词，零引擎改动。
import fs from "node:fs";

const path = "src/data_cards.json";

const base = {
  type: "Monster", rarity: "Legendary", spellEffect: "None", effectValue: 0,
  battlecryEffect: "None", battlecryValue: 0, deathrattleEffect: "None", deathrattleValue: 0,
  keywords: [], trapTrigger: "None", trapThreshold: 0,
  isToken: false, isStarter: false, tokenCount: 1, tokensToSpawn: [], targetEnvironment: null,
};

/** 12 个平行世界 = 12 个进入这个宇宙的衍月。全 Legendary（她是主角，永远）。 */
const AVATARS = [
  { id: "Avatar_Script", name: "衍月·折纸旅人", cost: 1, attack: 2, health: 2,
    keywords: ["Battlecry"], battlecryEffect: "DrawCard", battlecryValue: 1,
    desc: "战吼：抽 1 张牌。她的宇宙是折出来的——撕开一页，就是一次穿越。" },
  { id: "Avatar_Stand_In", name: "衍月·镜影少女", cost: 2, attack: 2, health: 3,
    keywords: ["Taunt"],
    desc: "嘲讽。镜子里的她先伸出手：打我，别打镜子外面那个。" },
  { id: "Avatar_Props", name: "衍月·萤火掌灯人", cost: 2, attack: 2, health: 2,
    keywords: ["Battlecry"], battlecryEffect: "Heal5", battlecryValue: 2,
    desc: "战吼：为分身恢复 2 点生命。那个宇宙没有太阳，亿万只发光水母替她亮着。" },
  { id: "Avatar_Gaffer", name: "衍月·引力织者", cost: 3, attack: 2, health: 3,
    keywords: ["Battlecry"], battlecryEffect: "BuffAllFriendlyMinions", battlecryValue: 1,
    desc: "战吼：己方全体角色 +1/+1。她的宇宙引力是温柔的——把所有人往彼此身边拉。" },
  { id: "Avatar_Long_Take", name: "衍月·溯流少女", cost: 3, attack: 4, health: 3,
    desc: "河水倒着流的宇宙。她记得所有明天，所以从不犹豫。" },
  { id: "Avatar_Heroine", name: "衍月·法则宠儿", cost: 3, attack: 2, health: 4,
    keywords: ["Shield"],
    desc: "主角光环。她走到哪个宇宙，哪个宇宙的物理法则就给她让路。" },
  { id: "Avatar_Stunt", name: "衍月·逐星信使", cost: 4, attack: 3, health: 3,
    keywords: ["Charge"],
    desc: "冲锋。那个宇宙里她把自己寄了出去——签收之前，先撞开一条时间线。" },
  { id: "Avatar_Child_Star", name: "衍月·食梦少女", cost: 4, attack: 2, health: 4,
    keywords: ["Lifesteal"],
    desc: "吸血。她以梦为食，你醒来的那一刻，她已经吃饱了。" },
  { id: "Avatar_Method", name: "衍月·存档守望者", cost: 5, attack: 5, health: 3,
    keywords: ["Reborn"],
    desc: "复生。她的宇宙带自动存档——死亡只是读档重来。" },
  { id: "Avatar_Stuntman", name: "衍月·黑洞邮差", cost: 5, attack: 3, health: 6,
    keywords: ["Taunt"], deathrattleEffect: "DamageEnemy5", deathrattleValue: 3,
    desc: "嘲讽，亡语：随机对敌方角色造成 3 点伤害。她替所有宇宙送信，退回的信都堆在事件视界里。" },
  { id: "Avatar_Writer", name: "衍月·造星者", cost: 6, attack: 4, health: 4,
    keywords: ["Battlecry"], battlecryEffect: "GainManaCrystal", battlecryValue: 1,
    desc: "战吼：获得 1 颗法力水晶。她的口袋里装着还没点燃的恒星。" },
  { id: "Avatar_Director", name: "衍月·终幕观测者", cost: 6, attack: 5, health: 5,
    keywords: ["Battlecry"], battlecryEffect: "DamageAllEnemyMinions", battlecryValue: 2,
    desc: "战吼：对所有敌方角色造成 2 点伤害。她站在所有宇宙的尽头回望——所有故事同时落幕。" },
];

const cards = JSON.parse(fs.readFileSync(path, "utf8"));
const before = cards.length;
const kept = cards.filter((c) => !AVATARS.some((a) => a.id === c.id));
for (const a of AVATARS) {
  kept.push({ ...base, ...a, folder: `Cards/Monster/05_Legendary/${a.id}.asset` });
}
kept.sort((x, y) => x.id.localeCompare(y.id));
fs.writeFileSync(path, JSON.stringify(kept, null, 2) + "\n");
console.log(`平行世界分身卡 ${AVATARS.length} 张就位：卡池 ${kept.length} 张（原 ${before}）`);
