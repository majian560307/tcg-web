// retheme-ui.mjs —— 机制文案换轨：英雄→分身、随从→角色、环境→宇宙、场地卡→宇宙卡
// 只替换中文字符串（含注释），英文标识符（Minion/heroPower）不碰。
import { readFileSync, writeFileSync } from 'node:fs';

const EDITS = {
  'src/main.ts': [
    ['选择攻击目标（点击敌方随从或英雄）', '选择攻击目标（点击敌方角色或分身）'],
    ['场地：${env.name}', '宇宙：${env.name}'],
    ["{ won: ['胜利！', '对手的牌打光了。'], lost: ['战败', '你的英雄倒下了。'], draw: ['平局', '双方同时倒下。'] }",
     "{ won: ['胜利！', '对手的牌打光了。'], lost: ['战败', '你的分身退回了她自己的时间线。'], draw: ['平局', '两条时间线同时崩塌。'] }"],
    ["toast('英雄技能本回合已用过')", "toast('回溯本回合已用过')"],
    ["toast('英雄技能需要 2 费')", "toast('回溯需要 2 费')"],
    ['场地借给双方的 ${FIELD_SIZE} 张场地卡', '宇宙借给双方的 ${FIELD_SIZE} 张宇宙卡'],
    ['你的对手也是玩家（由程序代打），各有各的主题牌组，打赢一个换一个。',
     '你的对手都是其他时间线的衍月分身（由程序代打），各自带着她们拍过的片子，打赢一个换一个。'],
    ['卡牌对决与<b', '平行宇宙大乱斗与<b'],
  ],
  'src/battle.ts': [
    ['不能直打英雄！必须先摧毁拥有嘲讽的敌方随从。', '不能直打分身！必须先摧毁拥有嘲讽的敌方角色。'],
    ['攻击${sideName(foeSide)}英雄', '攻击${sideName(foeSide)}分身'],
    ['吸血：${sideName(side)}英雄回复', '吸血：${sideName(side)}分身回复'],
    ['使用英雄技能，治疗', '使用回溯，治疗'],
    ['必须先摧毁嘲讽随从。', '必须先摧毁嘲讽角色。'],
    ['潜行随从不能成为目标。', '潜行角色不能成为目标。'],
    ['火山灼热：全场随从受到', '熔核宇宙灼热：全场角色受到'],
  ],
  'src/effects.ts': [
    ['英雄获得 ${heal} 点治疗', '分身获得 ${heal} 点治疗'],
    ['对敌方英雄造成 ${dmg} 点伤害', '对敌方分身造成 ${dmg} 点伤害'],
    ['对敌方全体随从造成', '对敌方全体角色造成'],
    ['全场随从受到', '全场角色受到'],
    ['己方全体随从+', '己方全体角色+'],
    ['`环境变为「', '`宇宙变为「'],
    ['`硬币！${sideName(side)}本回合', '`⚡ ${sideName(side)}本回合'],
  ],
  'src/engine.ts': [
    ['（决定环境效果 + 场地卡）', '（决定宇宙效果 + 宇宙卡）'],
    ['场地卡是环境借给双方的同一份', '宇宙卡是该宇宙借给双方的同一份'],
  ],
  'index.html': [
    ['<title>卡牌对决 · TCG Web</title>', '<title>平行宇宙大乱斗 · 衍月之痕</title>'],
    ['<h1>卡牌对决</h1>', '<h1>平行宇宙大乱斗</h1>'],
    ['<button id="hpBtn">英雄技能 (2费治疗2)</button>', '<button id="hpBtn">回溯 (2费·治疗2)</button>'],
  ],
};

for (const [file, pairs] of Object.entries(EDITS)) {
  let s = readFileSync(file, 'utf8');
  for (const [from, to] of pairs) {
    if (!s.includes(from)) throw new Error(`${file}: 找不到 [${from}]`);
    s = s.split(from).join(to);
  }
  writeFileSync(file, s);
  console.log('ok', file);
}
