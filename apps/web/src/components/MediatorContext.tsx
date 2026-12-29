"use client";

import { createContext, useContext } from "react";
import type { BillingSummary, Principal } from "@contracts/types";

export interface MediatorContextValue {
  me: Principal | null;
  summary: BillingSummary | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export const MediatorContext = createContext<MediatorContextValue>({
  me: null,
  summary: null,
  loading: true,
  error: null,
  refresh: async () => {},
});

export function useMediator(): MediatorContextValue {
  return useContext(MediatorContext);
}
