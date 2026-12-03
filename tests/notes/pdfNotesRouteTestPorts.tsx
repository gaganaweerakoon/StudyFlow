import { createContext, useContext, type ReactNode } from 'react';

type Session = { readonly authReady: boolean; readonly user: { readonly uid: string } | null };
const SessionContext = createContext<Session>({authReady: false, user: null});

export function SyntheticPreviewAuth({ value, children }: {value: Session; children: ReactNode}) {
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useAuth() {
  return useContext(SessionContext);
}

// The real Notes route's existing general assistant is not the Notes preview provider.
// This fixture deliberately has no credentials or working ordinary assistant network surface.
export function useAssistant() {
  return {
    askPip: () => { throw new Error('Unexpected general Pip action in Notes inspection acceptance'); },
    restructureMarkdown: () => { throw new Error('Unexpected general Markdown action in Notes inspection acceptance'); },
    stop: () => {},
    cooldown: undefined,
    busy: false,
  };
}
