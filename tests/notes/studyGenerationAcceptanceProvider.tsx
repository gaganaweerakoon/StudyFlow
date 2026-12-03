import {createContext,useContext,type ReactNode} from 'react';

export type SyntheticGeneration = (kind: string, prompt: string, source: string) => Promise<unknown>;
const Generator = createContext<SyntheticGeneration>(()=>Promise.reject(new Error('Missing synthetic generator')));
export function StudyGenerationTestProvider({generate,children}:{generate:SyntheticGeneration;children:ReactNode}) {
  return <Generator.Provider value={generate}>{children}</Generator.Provider>;
}
export function useAssistant() {
  return {generate: useContext(Generator), cooldown: 0};
}
