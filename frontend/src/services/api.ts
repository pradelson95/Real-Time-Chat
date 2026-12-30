import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { useSessionStore } from "../stores/session";
import type { AuthResponse } from "../types";

export const api = axios.create({ baseURL: "/api/v1", headers: { Accept: "application/json" } });
export const publicApi = axios.create({ baseURL: "/api/v1", headers: { Accept: "application/json" } });

let refreshRequest: Promise<boolean> | null = null;

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = useSessionStore.getState().token;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ detail?: string }>) => {
    const original = error.config;
    const state = useSessionStore.getState();
    if (error.response?.status === 401 && original && !original.url?.includes("/auth/refresh") && state.refreshToken) {
      refreshRequest ??= axios.post<AuthResponse>("/api/v1/auth/refresh", { refresh_token: state.refreshToken })
        .then(({ data }) => { state.setSession(data); return true; })
        .catch(() => { state.clearSession(); return false; })
        .finally(() => { refreshRequest = null; });
      if (await refreshRequest) {
        original.headers.Authorization = `Bearer ${useSessionStore.getState().token}`;
        return api(original);
      }
    }
    const message = error.response?.data?.detail ?? error.message ?? "No se pudo conectar con el servidor.";
    return Promise.reject(new Error(message));
  },
);

export function websocketUrl(path: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/api/v1${path}`;
}