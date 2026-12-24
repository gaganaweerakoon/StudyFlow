import { createContext, useContext } from 'react';

export const DateLocale = createContext('en-US');
export const useDateLocale = () => useContext(DateLocale);
