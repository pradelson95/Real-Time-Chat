import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BellRing, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api } from "../services/api";
import { routes } from "../routes/paths";

interface PauseAlert {
  user_id: string;
  full_name: string;
  department: string;
  pause: "lunch" | "break";
  started_at: string;
  elapsed_minutes: number;
  limit_minutes: number;
}

interface AlertsResponse {
  pause_alerts: PauseAlert[];
}

export default function OverduePauseNotifications() {
  const navigate = useNavigate();
  const seenAlerts = useRef(new Set<string>());
  const [notifications, setNotifications] = useState<PauseAlert[]>([]);
  const alerts = useQuery({
    queryKey: ["admin-live-alerts"],
    queryFn: async () => (await api.get<AlertsResponse>("/admin/alerts")).data,
    refetchInterval: 4_000,
  });

  useEffect(() => {
    if (!alerts.data) return;
    const activeKeys = new Set(alerts.data.pause_alerts.map((item) => `${item.user_id}:${item.started_at}`));
    for (const oldKey of seenAlerts.current) {
      if (!activeKeys.has(oldKey)) seenAlerts.current.delete(oldKey);
    }
    const fresh = alerts.data.pause_alerts.filter((item) => {
      const key = `${item.user_id}:${item.started_at}`;
      if (seenAlerts.current.has(key)) return false;
      seenAlerts.current.add(key);
      return true;
    });
    if (fresh.length) setNotifications((current) => [...current, ...fresh]);
  }, [alerts.data]);

  useEffect(() => {
    if (!notifications.length) return;
    const timer = window.setTimeout(() => setNotifications((current) => current.slice(1)), 12_000);
    return () => window.clearTimeout(timer);
  }, [notifications]);

  function dismiss(startedAt: string, userId: string) {
    setNotifications((current) => current.filter((item) => item.user_id !== userId || item.started_at !== startedAt));
  }

  return <div className="fixed right-4 top-4 z-[60] grid w-[min(380px,calc(100vw-2rem))] gap-2" aria-live="assertive">
    {notifications.map((item) => <section key={`${item.user_id}:${item.started_at}`} role="alert" className="rounded-lg border border-amber-300 bg-white p-4 shadow-xl">
      <div className="flex items-start gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-md bg-amber-50 text-amber-700"><BellRing size={17} /></span><div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-2"><p className="text-sm font-bold text-ink">Pausa excedida</p><button type="button" onClick={() => dismiss(item.started_at, item.user_id)} aria-label="Cerrar notificación" className="text-slate-400 hover:text-ink"><X size={16} /></button></div><p className="mt-1 text-xs leading-5 text-slate-600">{item.full_name} · {item.pause === "lunch" ? "almuerzo" : "descanso"} · {item.department}</p><p className="mt-1 text-xs font-semibold text-amber-800">{item.elapsed_minutes} min transcurridos (límite: {item.limit_minutes} min)</p><button type="button" onClick={() => { dismiss(item.started_at, item.user_id); navigate(routes.settings); }} className="mt-3 text-xs font-semibold text-forest hover:underline">Ver alertas y empleados</button></div></div>
    </section>)}
  </div>;
}
