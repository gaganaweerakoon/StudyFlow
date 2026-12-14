export const databaseId = 'ai-studio-android-studyflo-ea596e27-c4f1-4eb4-9dcc-4b2afb5ab9c8'
export const demo = 'demo-studyflow'
export function checkTarget(project: string, database: string, environment: 'emulator'|'pilot') {
  const expected = environment==='emulator' ? demo : environment==='pilot' ? 'gen-lang-client-0903770013' : ''
  if (!expected || project!==expected || database!==databaseId) throw Error('Unexpected sync target')
  return {project,database,environment}
}
