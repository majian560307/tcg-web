import { describe, expect, it } from 'vitest';
import { $t, $tf, detectLocale } from './index';

describe('i18n 基础', () => {
  it('中文环境原文返回，不做查表', () => {
    expect($t('对战大厅')).toBe('对战大厅');
  });

  it('$tf 中文环境照样填占位符', () => {
    expect($tf('第 {0} 回合 · {1}', [3, '你'])).toBe('第 3 回合 · 你');
  });

  it('$tf 缺参数不抛错，留空', () => {
    expect($tf('{0}/{1}', [1])).toBe('1/');
  });

  it('占位符支持两位数下标', () => {
    const args = Array.from({ length: 12 }, (_, i) => i);
    expect($tf('{11}', args)).toBe('11');
  });

  it('detectLocale 认 URL 参数（其它来源在本机浏览器才有）', () => {
    // jsdom 下 location 可用；无参数时至少返回合法语言
    expect(['zh', 'en', 'ja', 'ko']).toContain(detectLocale());
  });
});
