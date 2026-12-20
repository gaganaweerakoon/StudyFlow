import type { WorkspaceSnapshot } from '../domain/workspaceTypes';
import { inspectSqliteDatabaseBytes, stripCloudIntegrations, validateWorkspaceStructure } from './databaseImport';

// Write only the workspace document, never other documents in the live database.
export async function createSqliteExport(snapshot: WorkspaceSnapshot, locateWasm?: () => string) {
  const workspace = validateWorkspaceStructure(structuredClone(snapshot));
  stripCloudIntegrations(workspace);
  const { default: initSqlJs } = await import('sql.js');
  const SQL = await initSqlJs(locateWasm ? { locateFile: locateWasm } : undefined);
  const db = new SQL.Database();
  let bytes: Uint8Array;
  try {
    db.run(`PRAGMA user_version = 1;
      CREATE TABLE documents (
        name TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision > 0),
        data TEXT NOT NULL CHECK(json_valid(data))
      ) STRICT`);
    db.run("INSERT INTO documents VALUES ('workspace', 1, ?)", [JSON.stringify(workspace)]);
    bytes = db.export();
  } finally {
    db.close();
  }
  // Enforce the same integrity checks and file size limit as the restore flow.
  await inspectSqliteDatabaseBytes(bytes, 'StudyFlow.studyflow.sqlite', { locateWasm });
  return bytes;
}
