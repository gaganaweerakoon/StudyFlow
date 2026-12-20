import type {ChatEvent} from '../src/assistant/protocol'
export async function* streamProvider(..._args:unknown[]):AsyncGenerator<ChatEvent>{throw Error('Online requests are disabled in this dashboard preview.')}
