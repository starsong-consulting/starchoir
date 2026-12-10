import { createContext, useContext } from 'react';
import { harnessLabel, type NativeHarness } from '../../../packages/protocol/src/native-harness.ts';

export const SessionHarness = createContext<NativeHarness | undefined>(undefined);
export const useHarnessName = () => harnessLabel(useContext(SessionHarness));
