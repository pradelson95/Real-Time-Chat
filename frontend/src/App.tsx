import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import AppRoutes from "./routes/AppRoutes";
import AuthDialog from "./components/AuthDialog";
import { api } from "./services/api";
import { useSessionStore } from "./stores/session";
import { routes } from "./routes/paths";
import type { AgentUser } from "./types";

export default function App() {
  const [authOpen, setAuthOpen] = useState(false);
  const user = useSessionStore((state) => state.user);
  const clearSession = useSessionStore((state) => state.clearSession);
  const navigate = useNavigate();
  const logout = useMutation({
    mutationFn: async () => api.post("/auth/logout"),
    onSettled: () => { clearSession(); navigate(routes.home); },
  });
  const onAuthenticated = () => {
    const currentUser = useSessionStore.getState().user as AgentUser | null;
    navigate(currentUser?.role === "admin" ? "/admin" : "/workspace");
  };

  return <>
    <AppRoutes user={user} onLogin={() => setAuthOpen(true)} onLogout={() => logout.mutate()} />
    <AuthDialog open={authOpen} onOpenChange={setAuthOpen} onAuthenticated={onAuthenticated} />
  </>;
}