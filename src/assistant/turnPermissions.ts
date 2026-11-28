export const turnTools = new Set([
  'create_note',
  'update_note',
  'delete_note',
  'create_event',
  'update_event',
  'delete_event',
  'create_task',
  'update_task',
  'delete_tasks',
  'create_goal',
  'update_goal',
  'delete_goal',
  'add_goal_milestone',
  'update_goal_milestone',
  'delete_goal_milestone',
  'create_deck',
  'delete_deck',
  'create_flashcards',
  'create_practice_test',
  'delete_practice_test',
  'create_exam',
  'update_exam',
  'delete_exam',
  'start_focus_session',
  'complete_tasks',
  'create_events',
  'create_tasks',
  'delete_events',
]);

export function allowedTurnTools(tool: unknown, explicitlyRequested: boolean): string[] {
  return explicitlyRequested && typeof tool === "string" && turnTools.has(tool) ? [tool] : [];
}
