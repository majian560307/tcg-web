// retheme-avatars.mjs — 往卡池注入「衍月·分身系列」12 张传说角色卡（幂等：按 id 先删后加）
// 世界观依据：OSM 开源元宇宙官网「衍月开发者委员会」——衍月是社区共用形象（穿越时空的少女），
// 她本人就有无数个分身，所以「衍月的分身」本身就是卡组（角色卡），不只有 AI 扮演她。
// 每张的机制都对应她在某条时间线拍过的戏。全部用引擎已验证的 SpellEffect 枚举，零引擎改动。
import fs from "node:fs";

const path = "src/data_cards.json";

const base = {
  type: "Monster", rarity: "Legendary", spellEffect: "None", effectValue: 0,
  battlecryEffect: "None", battlecryValue: 0, deathrattleEffect: "None", deathrattleValue: 0,
  keywords: [], trapTrigger: "None", trapThreshold: 0,
  isToken: false, isStarter: false, tokenCount: 1, tokensToSpawn: [], targetEnvironment: null,
};

/** 12 条时间线 = 12 张分身卡（她是主角，稀有度全 Legendary） */
const AVATARS = [
  { id: "Avatar_Script", name: "衍月·场记", cost: 1, attack: 2, health: 2,
    keywords: ["Battlecry"], battlecryEffect: "DrawCard", battlecryValue: 1,
    desc: "战吼：抽 1 张牌。第一分身——她打过的板，是所有时间线的开机信号。" },
  { id: "Avatar_Stand_In", name: "衍月·替身", cost: 2, attack: 2, health: 3,
    keywords: ["Taunt"],
    desc: "嘲讽。挨打这种事，她专业外包，且从不请假。" },
  { id: "Avatar_Props", name: "衍月·道具师", cost: 2, attack: 2, health: 2,
    keywords: ["Battlecry"], battlecryEffect: "Heal5", battlecryValue: 2,
    desc: "战吼：为分身恢复 2 点生命。道具箱里有胶带、糖和一切片场奇迹。" },
  { id: "Avatar_Gaffer", name: "衍月·打光师", cost: 3, attack: 2, health: 3,
    keywords: ["Battlecry"], battlecryEffect: "BuffAllFriendlyMinions", battlecryValue: 1,
    desc: "战吼：所有友方角色 +1 攻击。再狼狈的脸，在她手里也有轮廓。" },
  { id: "Avatar_Long_Take", name: "衍月·长镜头", cost: 3, attack: 4, health: 3,
    desc: "她那条时间线从头到尾没切过机位，所以她也从不NG。" },
  { id: "Avatar_Heroine", name: "衍月·女主角", cost: 3, attack: 2, health: 4,
    keywords: ["Shield"],
    desc: "主角光环。她不是演女主角——所有时间线的女主角都是她的分镜头。" },
  { id: "Avatar_Stunt", name: "衍月·打女", cost: 4, attack: 3, health: 3,
    keywords: ["Charge"],
    desc: "冲锋。她吊威亚的那年，吊坏了三条时间线。" },
  { id: "Avatar_Child_Star", name: "衍月·童星", cost: 4, attack: 2, health: 4,
    keywords: ["Lifesteal"],
    desc: "吸血。她只拍了一条，却骗走了所有人的二十年。" },
  { id: "Avatar_Method", name: "衍月·方法派", cost: 5, attack: 5, health: 3,
    keywords: ["Reborn"],
    desc: "复生。入戏太深——死了也要把下一条拍完。" },
  { id: "Avatar_Stuntman", name: "衍月·武行", cost: 5, attack: 3, health: 6,
    keywords: ["Taunt"], deathrattleEffect: "DamageEnemy5", deathrattleValue: 3,
    desc: "嘲讽，亡语：随机对敌方角色造成 3 点伤害。他数过断过的骨头，和补拍次数一一对应。" },
  { id: "Avatar_Writer", name: "衍月·编剧", cost: 6, attack: 4, health: 4,
    keywords: ["Battlecry"], battlecryEffect: "GainManaCrystal", battlecryValue: 1,
    desc: "战吼：获得 1 颗法力水晶。加戏不需要理由，蓝够就行。" },
  { id: "Avatar_Director", name: "衍月·导演", cost: 6, attack: 5, health: 5,
    keywords: ["Battlecry"], battlecryEffect: "DamageAllEnemyMinions", battlecryValue: 2,
    desc: "战吼：对所有敌方角色造成 2 点伤害。「这条重拍。」——整场戏一起重拍。" },
];

const cards = JSON.parse(fs.readFileSync(path, "utf8"));
const before = cards.length;
const kept = cards.filter((c) => !AVATARS.some((a) => a.id === c.id));
for (const a of AVATARS) {
  kept.push({ ...base, ...a, folder: `Cards/Monster/05_Legendary/${a.id}.asset` });
}
kept.sort((x, y) => x.id.localeCompare(y.id));
fs.writeFileSync(path, JSON.stringify(kept, null, 2) + "\n");
console.log(`注入分身卡 ${AVATARS.length} 张：${before} → ${kept.length} 张`);
