/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  // GitHub Pages（/madoriApp/ 配下）でも、リポジトリ名変更・独自ドメイン・ローカル preview でも動くよう相対パスにする
  base: './',
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'node',
    // 生成結果のファイル間キャッシュ（テスト専用。node_modules/.cache/madori-gen/）
    setupFiles: ['src/test/genCache.setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // GEN_VERSION 5 でクローゼットのモード（弱・強）が候補の列挙に入り、プール構築が約2倍になった。
    // 全プールを走査するテストが並列実行の負荷で 5 秒の既定を超えないよう、既定を延ばす
    testTimeout: 30_000,
  },
})
