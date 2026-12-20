import type {DashboardAiOverview} from '../src/assistant/protocol'
import type {ClientRestructureEvent} from '../src/assistant/chatClient'
export async function generateDashboardOverview(..._args:unknown[]):Promise<{overview: DashboardAiOverview}>{throw Error('Online requests are disabled in this dashboard preview.')}
export async function* streamNotesRestructure(..._args:unknown[]):AsyncGenerator<ClientRestructureEvent>{throw Error('Online requests are disabled in this dashboard preview.')}
