/**
 * I544 P3: the context that carries a chat tab's Kiro facts to its approval
 * cards. The chat panel provides one memoized value, so it changes only when
 * the tab's engine or default-agent state changes, never during streaming.
 */
import * as React from "react";
import type { KiroAskHintTab } from "../resolvers/kiro-ask-hint";

export const KiroAskHintContext = React.createContext<KiroAskHintTab | null>(null);
