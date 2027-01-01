import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
export default defineConfig({
  plugins:[react(),tailwindcss()],
  define:{__STUDYFLOW_EDITION__:JSON.stringify('offline')},
  resolve:{dedupe:['react','react-dom'],alias:{'@/src':path.resolve(import.meta.dirname,'src'),'@':path.resolve(import.meta.dirname,'src')}},
  worker:{format:'es'},
  build:{rollupOptions:{output:{manualChunks(id){
    if(id.includes('/node_modules/recharts/'))return 'charts'
    if(id.includes('/node_modules/mathjs/'))return 'math'
    if(id.includes('/node_modules/katex/'))return 'notation'
  }}}}
})
