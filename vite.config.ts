import { defineConfig } from 'vite';

/**
 * 部署位：https://app.osmaigc.com/tcg/（OSM 开源元宇宙 ECS 上的子路径）
 * 开发服务器仍挂在根 '/'，只有 build 用 '/tcg/' 前缀。
 */
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/tcg/' : '/',
  build: { outDir: 'dist', assetsDir: 'assets', target: 'es2020' },
}));
