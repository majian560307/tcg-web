// assign-skills.mjs — 给全部卡配「附条件技能」+ 注入 3 张合体融合体（幂等：重复跑结果一致）
// 口径（12-09 用户拍板）：每张卡都有技能；三国杀式附条件发动 + 游戏王式合体召唤；
// 大多数技能弱（+1/+1、奶1、条件苛刻），只有极少数强（分身大招/融合体/传说终结技）。
// 法术/陷阱的技能=打出时的一次性追加小效果（onPlay）；角色技能=条件触发。
import fs from "node:fs";
const path = "src/data_cards.json";
const cards = JSON.parse(fs.readFileSync(path, "utf8"));

// ── 技能表：id → Skill（text 是卡面技能行）──
const S = {};
const sk = (id, trigger, effect, text, cond, perTurn) => {
  S[id] = { trigger, effect, text, ...(cond ? { cond } : {}), ...(perTurn !== undefined ? { perTurn } : {}) };
};

/* ===== 12 分身：技能=她那个宇宙的物理法则（少数强卡在这里）===== */
sk("Avatar_Script", "turnStart", { k: "draw", v: 1 }, "回合开始：若手牌≤1，折一页新的（抽1）", { c: "handCount", op: "<=", v: 1 });
sk("Avatar_Stand_In", "onDamaged", { k: "buffSelf", atk: 1, hp: 0 }, "受伤后：镜中的她更清晰（+1攻）", { c: "selfHpBelow", v: 2 });
sk("Avatar_Props", "turnEnd", { k: "healHero", v: 1 }, "回合结束：水母替分身亮一点（奶1）", { c: "heroHpBelow", v: 15 });
sk("Avatar_Gaffer", "onAllyDeath", { k: "buffSelf", atk: 1, hp: 1 }, "友方角色死亡：引力把悲伤织成力量（+1/+1）");
sk("Avatar_Long_Take", "onAttack", { k: "buffSelf", atk: 1, hp: 0 }, "攻击时：她记得这个明天（本次+1攻）", { c: "attackerIsHero" });
sk("Avatar_Heroine", "onDamaged", { k: "grantKeyword", kw: "Shield" }, "受伤后：物理法则再次让路（重获圣盾）", { c: "selfHpBelow", v: 1 });
sk("Avatar_Stunt", "onKill", { k: "gainMana", v: 1 }, "击杀角色：签收成功，运费返还（+1法力）");
sk("Avatar_Child_Star", "onKill", { k: "healHero", v: 2 }, "击杀角色：吃掉这个梦（分身奶2）");
sk("Avatar_Method", "turnStart", { k: "buffSelf", atk: 0, hp: 1 }, "回合开始：自动存档覆盖（+1血）", { c: "selfHpBelow", v: 2 });
sk("Avatar_Stuntman", "onAllyDeath", { k: "damageRandomEnemy", v: 1 }, "友方角色死亡：一封退信弹出事件视界（随机敌1伤）");
sk("Avatar_Writer", "turnEnd", { k: "gainMana", v: 1 }, "回合结束：点燃一颗小恒星（+1法力）", { c: "manaAbove", v: 3 });
sk("Avatar_Director", "onEnemyPlay", { k: "damageRandomEnemy", v: 1 }, "敌方打出≥5费角色：提前给它的故事落幕（随机敌1伤）", { c: "playedCostAbove", v: 5 });

/* ===== 角色卡：大多数弱技能 ===== */
sk("Abyssal_Horror", "onKill", { k: "buffSelf", atk: 1, hp: 0 }, "击杀角色：深渊多看一眼（+1攻）");
sk("Arcane_Familiar", "turnStart", { k: "draw", v: 1 }, "回合开始：若手牌为空，场记补一页（抽1）", { c: "handCount", op: "<=", v: 0 });
sk("Battle_Hound", "onKill", { k: "buffSelf", atk: 1, hp: 0 }, "击杀角色：追车戏加一条（+1攻）");
sk("Blaze_Hydra", "onDamaged", { k: "damageRandomEnemy", v: 1 }, "受伤后：一个头喷火报复（随机敌1伤）", { c: "selfHpBelow", v: 3 });
sk("Blazing_Imp", "onAttack", { k: "damageEnemyHero", v: 1 }, "攻击时：顺手点一把火（敌分身1伤）", { c: "attackerIsHero" });
sk("Blazing_Phoenix", "onDamaged", { k: "healHero", v: 1 }, "受伤后：余温反哺（分身奶1）", { c: "selfHpBelow", v: 2 });
sk("Bog_Toad", "onDamaged", { k: "buffSelf", atk: 0, hp: 1 }, "受伤后：沼泽泥糊住伤口（+1血）", { c: "selfHpBelow", v: 1 });
sk("Bone_Archer", "onKill", { k: "draw", v: 1 }, "击杀角色：从骸骨堆里翻出线索（抽1）");
sk("Bone_Knight", "onAllyDeath", { k: "buffSelf", atk: 1, hp: 0 }, "友方角色死亡：骑士默哀后举剑（+1攻）");
sk("Bramble_Cat", "onAttack", { k: "buffSelf", atk: 1, hp: 0 }, "攻击时：荆棘缠上爪尖（本次+1攻）", { c: "attackerIsHero" });
sk("Cave_Spider", "onDamaged", { k: "buffSelf", atk: 1, hp: 0 }, "受伤后：影子里的牙更毒（+1攻）", { c: "selfHpBelow", v: 1 });
sk("Chaos_Serpent", "onKill", { k: "damageAllEnemies", v: 1 }, "击杀角色：混沌涟漪（敌全体1伤）");
sk("Charging_Boar", "onAttack", { k: "buffSelf", atk: 1, hp: 0 }, "攻击时：特技油门踩死（本次+1攻）", { c: "attackerIsHero" });
sk("Cinder_Imp", "turnEnd", { k: "damageEnemyHero", v: 1 }, "回合结束：火星溅到对面（敌分身1伤）", { c: "heroHpAbove", v: 18 });
sk("Coral_Fish", "onAllyDeath", { k: "buffSelf", atk: 1, hp: 0 }, "友方角色死亡：鱼群受惊聚拢（+1攻）");
sk("Crypt_Guardian", "onHeroDamaged", { k: "buffSelf", atk: 0, hp: 1 }, "分身受伤：守夜人把墓门抵得更紧（+1血）");
sk("Crystal_Golem", "onDamaged", { k: "buffSelf", atk: 0, hp: 1 }, "受伤后：晶壳再结晶（+1血）", { c: "selfHpBelow", v: 3 });
sk("Death_Harbinger", "onKill", { k: "healHero", v: 2 }, "击杀角色：预告片兑现（分身奶2）");
sk("Dusk_Bat", "onAttack", { k: "draw", v: 1 }, "攻击时：夜幕捎回一封信（抽1）", { c: "handCount", op: "<=", v: 1 });
sk("Echo_Wraith", "onAllyDeath", { k: "buffSelf", atk: 1, hp: 0 }, "友方角色死亡：残像多叠一层（+1攻）");
sk("Ember_Elemental", "turnEnd", { k: "damageRandomEnemy", v: 1 }, "回合结束：余烬乱飘（随机敌1伤）");
sk("Ember_Fox", "onKill", { k: "gainMana", v: 1 }, "击杀角色：狐火点亮（+1法力）");
sk("Eternal_Guardian", "onHeroDamaged", { k: "healHero", v: 1 }, "分身受伤：守卫把灯挑亮（奶1）");
sk("Flame_Imp", "onAttack", { k: "damageEnemyHero", v: 1 }, "攻击时：打火机再摁一下（敌分身1伤）", { c: "attackerIsHero" });
sk("Flame_Pup", "onKill", { k: "buffSelf", atk: 1, hp: 0 }, "击杀角色：学徒出师（+1攻）");
sk("Forest_Wolf", "onAttack", { k: "buffSelf", atk: 1, hp: 0 }, "攻击时：林线伏击得手（本次+1攻）", { c: "attackerIsHero" });
sk("Frost_Beetle", "onDamaged", { k: "buffSelf", atk: 0, hp: 1 }, "受伤后：冰壳冻合（+1血）", { c: "selfHpBelow", v: 1 });
sk("Frost_Warden", "onHeroDamaged", { k: "buffSelf", atk: 1, hp: 0 }, "分身受伤：关主落闸（+1攻）");
sk("Frost_Wisp", "onDamaged", { k: "debuffAttacker", atk: 1 }, "受伤后：霜雾缠住打它的手（攻方-1攻）");
sk("Frostbite_Owl", "onAttack", { k: "buffSelf", atk: 1, hp: 0 }, "攻击时：狙镜结霜校准（本次+1攻）", { c: "attackerIsHero" });
sk("Gravel_Hound", "onAllyDeath", { k: "buffSelf", atk: 1, hp: 0 }, "友方角色死亡：看门犬红了眼（+1攻）");
sk("Healing_Wisp", "turnEnd", { k: "healHero", v: 1 }, "回合结束：医疗包漏一点光（奶1）", { c: "heroHpBelow", v: 12 });
sk("Hollow_Shade", "onAllyDeath", { k: "buffSelf", atk: 1, hp: 0 }, "友方角色死亡：替身把空缺演上（+1攻）");
sk("Inferno_Drake", "onKill", { k: "damageEnemyHero", v: 2 }, "击杀角色：龙息扫过片场（敌分身2伤）");
sk("Iron_Bulwark", "onDamaged", { k: "buffSelf", atk: 0, hp: 1 }, "受伤后：武行组再叠一层垫（+1血）", { c: "selfHpBelow", v: 3 });
sk("Iron_Squire", "onAllyDeath", { k: "buffSelf", atk: 1, hp: 0 }, "友方角色死亡：见习场务顶班（+1攻）");
sk("Lava_Hound", "onAttack", { k: "damageEnemyHero", v: 1 }, "攻击时：熔岩甩尾（敌分身1伤）", { c: "attackerIsHero" });
sk("Malachar_Doomcaller", "onKill", { k: "damageAllEnemies", v: 2 }, "击杀角色：末日呼唤回响（敌全体2伤）");
sk("Mirror_Shade", "onDamaged", { k: "buffSelf", atk: 1, hp: 0 }, "受伤后：镜面裂纹折射杀意（+1攻）", { c: "selfHpBelow", v: 2 });
sk("Moss_Creeper", "turnEnd", { k: "buffSelf", atk: 0, hp: 1 }, "回合结束：苔藓慢慢长（+1血）", { c: "selfHpBelow", v: 2 });
sk("Mud_Golem", "onDamaged", { k: "buffSelf", atk: 0, hp: 1 }, "受伤后：河泥补身（+1血）", { c: "selfHpBelow", v: 2 });
sk("Night_Owl", "onAttack", { k: "draw", v: 1 }, "攻击时：夜巡捎回情报（抽1）", { c: "handCount", op: "<=", v: 1 });
sk("Phantom_Assassin", "onKill", { k: "gainMana", v: 1 }, "击杀角色：幻影收刀返场（+1法力）");
sk("Plague_Bearer", "onAllyDeath", { k: "damageRandomEnemy", v: 1 }, "友方角色死亡：疫信扩散（随机敌1伤）");
sk("Plague_Rat", "onAllyDeath", { k: "buffSelf", atk: 1, hp: 0 }, "友方角色死亡：拾疫壮大（+1攻）");
sk("Raging_Wolf", "onKill", { k: "buffSelf", atk: 1, hp: 0 }, "击杀角色：群演头目立威（+1攻）");
sk("Reckless_Berserker", "onDamaged", { k: "buffSelf", atk: 2, hp: 0 }, "受伤后：不要替身不要命（+2攻）");
sk("River_Sprite", "turnEnd", { k: "healHero", v: 1 }, "回合结束：拾光者递一点暖（奶1）", { c: "heroHpBelow", v: 10 });
sk("Rock_Tortoise", "onHeroDamaged", { k: "buffSelf", atk: 0, hp: 1 }, "分身受伤：老僧把壳缩紧（+1血）");
sk("Sand_Crawler", "onAllyDeath", { k: "buffSelf", atk: 1, hp: 0 }, "友方角色死亡：沙海吞悲（+1攻）");
sk("Shadow_Stalker", "onKill", { k: "draw", v: 1 }, "击杀角色：卧底拿到名单（抽1）");
sk("Shadow_Wraith", "onKill", { k: "healHero", v: 2 }, "击杀角色：掠食反哺（分身奶2）");
sk("Shield_Bearer", "onHeroDamaged", { k: "buffSelf", atk: 0, hp: 1 }, "分身受伤：人墙再举高一点（+1血）");
sk("Siege_Colossus", "onDamaged", { k: "buffSelf", atk: 1, hp: 0 }, "受伤后：攻城装甲过载（+1攻）", { c: "selfHpBelow", v: 4 });
sk("Solarius_the_Radiant", "turnStart", { k: "healHero", v: 2 }, "回合开始：光辉照拂（分身奶2）");
sk("Soul_Reaper", "onKill", { k: "buffSelf", atk: 1, hp: 1 }, "击杀角色：收割主角戏份（+1/+1）");
sk("Spirit_Mend", "onPlay", { k: "healHero", v: 1 }, "追加：缝合仪顺手补一针（奶1）");
sk("Stone_Elemental", "onDamaged", { k: "buffSelf", atk: 1, hp: 0 }, "受伤后：岩灵崩出棱角（+1攻）", { c: "selfHpBelow", v: 2 });
sk("Stone_Guard", "onHeroDamaged", { k: "buffSelf", atk: 0, hp: 1 }, "分身受伤：石垒再垒一层（+1血）");
sk("Stone_Sentinel", "onAllyDeath", { k: "buffSelf", atk: 1, hp: 0 }, "友方角色死亡：纪念石像睁眼（+1攻）");
sk("Storm_Crow", "onAttack", { k: "draw", v: 1 }, "攻击时：邮差顺路取件（抽1）", { c: "handCount", op: "<=", v: 1 });
sk("Storm_Rider", "onKill", { k: "gainMana", v: 1 }, "击杀角色：骑手借风（+1法力）");
sk("Storm_Titan", "onHeroDamaged", { k: "damageRandomEnemy", v: 2 }, "分身受伤：泰坦落雷（随机敌2伤）");
sk("Swamp_Rat", "onAllyDeath", { k: "buffSelf", atk: 1, hp: 0 }, "友方角色死亡：拾荒者捡漏（+1攻）");
sk("Thunder_Drake", "onKill", { k: "damageEnemyHero", v: 2 }, "击杀角色：战姬追雷（敌分身2伤）");
sk("Tide_Caller", "turnEnd", { k: "buffAllies", atk: 0, hp: 1 }, "回合结束：潮水托起全员（己方全体+1血）", { c: "boardCount", op: ">=", v: 3 });
sk("Venom_Fang", "onKill", { k: "buffSelf", atk: 1, hp: 0 }, "击杀角色：毒刃饮血开锋（+1攻）");
sk("Vine_Lurker", "onDamaged", { k: "buffSelf", atk: 0, hp: 1 }, "受伤后：藤蔓缠合伤口（+1血）", { c: "selfHpBelow", v: 1 });
sk("Void_Sovereign", "onKill", { k: "damageAllEnemies", v: 2 }, "击杀角色：影后谢幕，虚空鼓掌（敌全体2伤）");
sk("Void_Stalker", "onKill", { k: "buffSelf", atk: 1, hp: 0 }, "击杀角色：影猎手记下一笔（+1攻）");
sk("Wind_Dancer", "onAttack", { k: "buffSelf", atk: 1, hp: 0 }, "攻击时：威亚荡到最高点（本次+1攻）", { c: "attackerIsHero" });

/* ===== 法术/陷阱：onPlay 一次性追加（多数奶1/抽1/1伤，弱）===== */
const spellAdd = {
  Apocalypse_Flame: [{ k: "damageEnemyHero", v: 2 }, "追加：终幕焰火余烬烫手（敌分身2伤）"],
  Arcane_Barrage: [{ k: "damageRandomEnemy", v: 1 }, "追加：弹幕扫到谁算谁（随机敌1伤）"],
  Arcane_Blast: [{ k: "damageEnemyHero", v: 1 }, "追加：冲击波震一下（敌分身1伤）"],
  Arcane_Missile: [{ k: "damageRandomEnemy", v: 1 }, "追加：信号弹照亮一个敌人（随机敌1伤）"],
  Arcane_Storm: [{ k: "damageRandomEnemy", v: 1 }, "追加：乱天气劈一道（随机敌1伤）"],
  Arcane_Surge: [{ k: "draw", v: 1 }, "追加：广播里夹带一页剧透（抽1）"],
  Arctic: [{ k: "gainMana", v: 1 }, "追加：沙漏倒回一点时间（+1法力）"],
  Blizzard: [{ k: "damageRandomEnemy", v: 1 }, "追加：弹头冻裂一角（随机敌1伤）"],
  Cantrip: [{ k: "draw", v: 1 }, "追加：场记板多记一行（抽1）"],
  Cataclysm: [{ k: "damageEnemyHero", v: 2 }, "追加：对撞冲击波（敌分身2伤）"],
  Chain_Lightning: [{ k: "damageRandomEnemy", v: 1 }, "追加：线圈余电（随机敌1伤）"],
  Cinder_Blast: [{ k: "damageRandomEnemy", v: 1 }, "追加：尘土迷眼（随机敌1伤）"],
  Consecration: [{ k: "healHero", v: 2 }, "追加：清场后灯还亮着（奶2）"],
  Divination: [{ k: "draw", v: 1 }, "追加：透印多显一行（抽1）"],
  Divine_Light: [{ k: "healHero", v: 1 }, "追加：顶光多照一寸（奶1）"],
  Ember_Shot: [{ k: "damageRandomEnemy", v: 1 }, "追加：信号枪走火（随机敌1伤）"],
  Eternitys_Call: [{ k: "draw", v: 1 }, "追加：重拍送一条备用胶片（抽1）"],
  Fireball: [{ k: "damageEnemyHero", v: 1 }, "追加：手雷破片（敌分身1伤）"],
  Firebolt: [{ k: "damageRandomEnemy", v: 1 }, "追加：火漆溅一点（随机敌1伤）"],
  Flash_Flood: [{ k: "damageRandomEnemy", v: 1 }, "追加：水炮冲倒一个（随机敌1伤）"],
  Forest: [{ k: "draw", v: 1 }, "追加：日常场记多一格（抽1）"],
  Frost_Nova: [{ k: "damageRandomEnemy", v: 1 }, "追加：喷雾冻伤一处（随机敌1伤）"],
  Genesis: [{ k: "healHero", v: 3 }, "追加：重启自检修复（奶3）"],
  Greater_Heal: [{ k: "healHero", v: 1 }, "追加：急救舱多输一袋（奶1）"],
  Healing_Touch: [{ k: "healHero", v: 1 }, "追加：医疗贴边角料（奶1）"],
  Hellfire: [{ k: "damageEnemyHero", v: 1 }, "追加：燃烧弹燎到分身（敌分身1伤）"],
  Holy_Ground: [{ k: "healHero", v: 2 }, "追加：聚光灯下暖一点（奶2）"],
  Holy_Nova: [{ k: "healHero", v: 2 }, "追加：氙灯余晖（奶2）"],
  Life_Tap: [{ k: "draw", v: 1 }, "追加：输血泵顺带抽一管（抽1）"],
  Mass_Renewal: [{ k: "buffAllies", atk: 0, hp: 1 }, "追加：群演醒来活动筋骨（己方全体+1血）"],
  Mending_Light: [{ k: "healHero", v: 1 }, "追加：焊枪余光（奶1）"],
  Meteor_Fall: [{ k: "damageEnemyHero", v: 1 }, "追加：陨石余波（敌分身1伤）"],
  Meteor_Strike: [{ k: "damageEnemyHero", v: 1 }, "追加：炮击许可附带震波（敌分身1伤）"],
  Minor_Flame: [{ k: "damageRandomEnemy", v: 1 }, "追加：打火机燎一下（随机敌1伤）"],
  Premonition: [{ k: "draw", v: 1 }, "追加：笔记里夹着下一页（抽1）"],
  Prophetic_Vision: [{ k: "draw", v: 1 }, "追加：分镜多画一格（抽1）"],
  Quick_Draw: [{ k: "gainMana", v: 1 }, "追加：快进省下半格电（+1法力）"],
  Rain_of_Arrows: [{ k: "damageRandomEnemy", v: 1 }, "追加：箭阵漏网一支（随机敌1伤）"],
  Rally_the_Ancients: [{ k: "buffAllies", atk: 1, hp: 0 }, "追加：重聚提气（己方全体+1攻）"],
  Restore: [{ k: "healHero", v: 1 }, "追加：修复台顺手抛光（奶1）"],
  Revelation: [{ k: "draw", v: 1 }, "追加：完整剧本附赠番外（抽1）"],
  Scorch: [{ k: "damageRandomEnemy", v: 1 }, "追加：烧录过热（随机敌1伤）"],
  Soul_Drain: [{ k: "healHero", v: 1 }, "追加：虹吸回漏（奶1）"],
  Spark: [{ k: "damageRandomEnemy", v: 1 }, "追加：火花塞跳电（随机敌1伤）"],
  Starfall: [{ k: "damageRandomEnemy", v: 1 }, "追加：投影漏一颗星（随机敌1伤）"],
  Sudden_Insight: [{ k: "draw", v: 1 }, "追加：提词器多滚一行（抽1）"],
  The_Reckoning: [{ k: "damageEnemyHero", v: 2 }, "追加：清算利息（敌分身2伤）"],
  Thunder_Drake_Spell: null,
  Void_Bolt: [{ k: "damageEnemyHero", v: 1 }, "追加：虚空钉穿透（敌分身1伤）"],
  War_Banner: [{ k: "buffAllies", atk: 1, hp: 0 }, "追加：扩音器提气（己方全体+1攻）"],
  World_Ender: [{ k: "damageEnemyHero", v: 2 }, "追加：拆迁令扬尘（敌分身2伤）"],
  Vulcano: [{ k: "damageRandomEnemy", v: 1 }, "追加：引爆器火星（随机敌1伤）"],
  Ambush_Coven: [{ k: "draw", v: 1 }, "追加：伏击剧组就位顺手记一条（抽1）"],
  Blooming_Retribution: [{ k: "damageRandomEnemy", v: 1 }, "追加：引信先爆一小节（随机敌1伤）"],
  Frost_Ambush: [{ k: "damageRandomEnemy", v: 1 }, "追加：埋伏先冻一下（随机敌1伤）"],
  Mana_Trap: [{ k: "gainMana", v: 1 }, "追加：电量陷阱回充（+1法力）"],
  Overlord_Trap: [{ k: "damageEnemyHero", v: 1 }, "追加：巨物警报震一下（敌分身1伤）"],
  Thorn_Snare: [{ k: "damageRandomEnemy", v: 1 }, "追加：绊索先勒一道（随机敌1伤）"],
  Vengeful_Barrier: [{ k: "damageRandomEnemy", v: 1 }, "追加：回波先弹一下（随机敌1伤）"],
  Warning_Ward: [{ k: "draw", v: 1 }, "追加：感应器提前报一页（抽1）"],
};
for (const [id, v] of Object.entries(spellAdd)) {
  if (!v) continue;
  sk(id, "onPlay", v[0], v[1]);
}

/* ===== 融合体（isToken：不进卡池/收藏/开包，只能合体召唤）===== */
const FUSIONS = [
  { id: "Fusion_Twin_Moon", name: "衍月·双月同天", cost: 0, attack: 4, health: 7,
    keywords: ["Taunt", "Shield"],
    desc: "合体召唤：镜影少女 + 溯流少女。镜里镜外两个她同时抬头——两轮月亮挂在同一片天上。",
    skill: { trigger: "onHeroDamaged", effect: { k: "healHero", v: 2 }, text: "分身受伤：双月交辉（奶2）" } },
  { id: "Fusion_Starforge", name: "衍月·燃星投递员", cost: 0, attack: 6, health: 5,
    keywords: ["Charge"],
    desc: "合体召唤：造星者 + 逐星信使。她把还没点燃的恒星塞进邮包，一路烧着送过去。",
    skill: { trigger: "onKill", effect: { k: "gainMana", v: 2 }, text: "击杀角色：恒星签收（+2法力）" } },
  { id: "Fusion_Event_Horizon", name: "衍月·视界尽头", cost: 0, attack: 7, health: 7,
    keywords: ["Taunt", "Lifesteal"],
    desc: "合体召唤：黑洞邮差 + 终幕观测者。所有退信与所有落幕堆在同一个视界——她站在边上，替一切签收。",
    skill: { trigger: "onKill", effect: { k: "damageAllEnemies", v: 2 }, text: "击杀角色：视界坍缩（敌全体2伤）" } },
];

// ── 应用（幂等）──
let n = 0;
for (const c of cards) {
  if (S[c.id]) { c.skill = S[c.id]; n++; }
  else if (c.skill && !FUSIONS.some(f => f.id === c.id)) delete c.skill;
}
// 融合体先删后加
const kept = cards.filter(c => !FUSIONS.some(f => f.id === c.id));
for (const f of FUSIONS) {
  kept.push({
    id: f.id, name: f.name, desc: f.desc, type: "Monster", rarity: "Legendary",
    cost: f.cost, attack: f.attack, health: f.health,
    spellEffect: "None", effectValue: 0, battlecryEffect: "None", battlecryValue: 0,
    deathrattleEffect: "None", deathrattleValue: 0, keywords: f.keywords,
    trapTrigger: "None", trapThreshold: 0, isToken: true, isStarter: false,
    tokenCount: 1, folder: `Cards/Monster/06_Fusion/${f.id}.asset`,
    tokensToSpawn: [], targetEnvironment: null, skill: f.skill,
  });
}
kept.sort((a, b) => a.id.localeCompare(b.id));
fs.writeFileSync(path, JSON.stringify(kept, null, 2) + "\n");
const noSkill = kept.filter(c => !c.isToken && !c.skill).map(c => c.id);
console.log(`技能就位 ${n} 张 + 融合体 ${FUSIONS.length} 张；卡池 ${kept.length} 张`);
if (noSkill.length) { console.log("⚠ 无技能卡:", noSkill.join(",")); process.exit(1); }
