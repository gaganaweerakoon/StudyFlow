// Child of StudyFlow only. The key goes to its parent pipe, never to a log.
import { createRelay } from './server.mjs';
const { app, local, key } = createRelay(process.argv[2]);
process.stdin.on('end', () => process.exit(0)).resume();
local.listen(43181, '127.0.0.1', () => {
  app.listen(43180, '127.0.0.1', () => process.stdout.write(key + '\n'));
});
