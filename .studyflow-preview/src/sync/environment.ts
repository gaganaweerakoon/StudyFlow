export const databaseId = 'ai-studio-android-studyflo-ea596e27-c4f1-4eb4-9dcc-4b2afb5ab9c8'
export const sharedDatabases = Object.freeze({
  A: databaseId,
  B: 'ai-studio-studyflow-3b1bdf27-19eb-42a3-a8c9-5f4c4df66774',
  C: 'ai-studio-studyflowachieve-02453d26-e729-447c-b81a-128afdba8f22',
})
export const demo = 'demo-studyflow'
export function checkTarget(project: string, database: string, environment: 'emulator'|'pilot') {
  const expected = environment==='emulator' ? demo : environment==='pilot' ? 'gen-lang-client-0903770013' : ''
  if (!expected || project!==expected || database!==databaseId) throw Error('Unexpected sync target')
  return {project,database,environment,alias:'A' as const}
}
