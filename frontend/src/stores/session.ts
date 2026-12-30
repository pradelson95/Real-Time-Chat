import { create } from "zustand";
import type { AgentUser, AuthResponse } from "../types";

const TOKEN_KEY = "conecta.access_token";
const REFRESH_KEY = "conecta.refresh_token";
const USER_KEY = "conecta.agent";

function storedUser(): AgentUser | null {
  try {
    const value = sessionStorage.getItem(USER_KEY);
    return value ? (JSON.parse(value) as AgentUser) : null;
  } catch {
    return null;
  }
}

interface SessionState {
  token: string | null;
  refreshToken: string | null;
  user: AgentUser | null;
  setSession: (session: AuthResponse) => void;
  setUser: (user: AgentUser) => void;
  clearSession: () => void;
}

export const useSessionStore = create<SessionState>((set) => ({
  token: sessionStorage.getItem(TOKEN_KEY),
  refreshToken: sessionStorage.getItem(REFRESH_KEY),
  user: storedUser(),
  setSession: (session) => {
    sessionStorage.setItem(TOKEN_KEY, session.access_token);
    sessionStorage.setItem(REFRESH_KEY, session.refresh_token);
    sessionStorage.setItem(USER_KEY, JSON.stringify(session.user));
    set({ token: session.access_token, refreshToken: session.refresh_token, user: session.user });
  },
  setUser: (user) => {
    sessionStorage.setItem(USER_KEY, JSON.stringify(user));
    set({ user });
  },
  clearSession: () => {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(USER_KEY);
    set({ token: null, refreshToken: null, user: null });
  },
}));

export const requesterTokens = {
  all(): string[] {
    try {
      return JSON.parse(sessionStorage.getItem("conecta.requester_tokens") ?? "[]") as string[];
    } catch {
      return [];
    }
  },
  add(token: string) {
    const tokens = [...new Set([...this.all(), token])].slice(-20);
    sessionStorage.setItem("conecta.requester_tokens", JSON.stringify(tokens));
  },
};