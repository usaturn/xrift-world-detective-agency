import react from '@vitejs/plugin-react'
import path from 'path'
import { defineConfig, transformWithEsbuild } from 'vite'
import dts from 'vite-plugin-dts'
import federation from '@originjs/vite-plugin-federation'
import { xriftDev } from '@xrift/sdk/vite'

export default defineConfig({
  plugins: [
    react(),
    // <Item itemId> をローカルでも本番と同じバンドルで動かすための中継（要 xrift login）
    xriftDev(),
    dts({
      insertTypesEntry: true,
    }),
    {
      name: 'strip-world-components-doc-comments',
      apply: 'build',
      transform(code, id) {
        // 0.77.1 の本体は JSDoc で DevEnvironment に言及する。開発コードの混入検査が
        // コメントを拾わないよう、このパッケージだけライセンス表記を残して整形する。
        if (!id.includes('/node_modules/@xrift/world-components/dist/') || !id.endsWith('.js')) return
        return transformWithEsbuild(code, id, { target: 'esnext', legalComments: 'inline' })
      },
    },
    federation({
      name: 'xrift_xrift_world_detective_agency',
      filename: 'remoteEntry.js',
      exposes: {
        './World': './src/index.tsx',
      },
      shared: {
        react: {
          singleton: true,
          requiredVersion: '*',
        },
        'react-dom': {
          singleton: true,
          requiredVersion: '*',
        },
        'react-dom/client': {
          singleton: true,
        },
        'react/jsx-runtime': {
          singleton: true,
        },
        three: {
          singleton: true,
          requiredVersion: '*',
        },
        'three/addons/loaders/GLTFLoader.js': {
          singleton: true,
        },
        'three/addons/loaders/DRACOLoader.js': {
          singleton: true,
        },
        'three/addons/loaders/KTX2Loader.js': {
          singleton: true,
        },
        '@react-three/fiber': {
          singleton: true,
          requiredVersion: '*',
        },
        '@react-three/rapier': {
          singleton: true,
          requiredVersion: '*',
        },
        '@react-three/drei': {
          singleton: true,
          requiredVersion: '*',
        },
        '@react-three/uikit': {
          singleton: true,
          requiredVersion: '*',
        },
        '@pmndrs/uikit': {
          singleton: true,
          requiredVersion: '*',
        },
        '@xrift/world-components': {
          singleton: true,
          requiredVersion: '*',
        },
      },
    }),
  ],
  build: {
    rollupOptions: {
      input: [],
    },
    target: 'esnext',
    minify: false,
    cssCodeSplit: false,
    assetsDir: '',
  },
  resolve: {
    alias: {
      '~': path.resolve(__dirname, './src'),
    },
  },
  define: {
    global: 'globalThis',
  },
})
