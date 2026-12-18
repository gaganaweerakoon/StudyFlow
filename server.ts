import 'dotenv/config';
import express from 'express';
import { createServer } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudyAssistantMiddleware } from './server/studyAssistant.ts';
import { createGoogleWorkspaceMiddleware } from './server/googleWorkspace.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const server = createServer(app);
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');

  // Mount StudyFlow API middlewares before SPA/static handlers
  app.use(createStudyAssistantMiddleware());
  app.use(createGoogleWorkspaceMiddleware());

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      // Share the HTTP listener so Vite clients also work behind the preview proxy.
      server: { middlewareMode: { server }, ws: { server } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const host = process.env.STUDYFLOW_HOST || (process.env.K_SERVICE || process.env.APP_URL ? '0.0.0.0' : '127.0.0.1');
  server.listen(port, host, () => {
    console.log(`StudyFlow server listening on http://${host}:${port}`);
  });
}

void startServer();
