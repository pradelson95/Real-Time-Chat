import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Coffee, LoaderCircle, RefreshCw, Save, Timer } from "lucide-react";
import { api } from "../services/api";
import type { AdminUser } from "../types";
import { Avatar, Badge, Button, Card, CardHeading, PageHeading } from "../components/ui";
import StatusDuration from "../components/StatusDuration";

interface SettingsResponse {
  queue_alert_minutes: number;
}

interface PauseAlert {
  user_id: string;
  full_name: string;
  department: string;
  pause: "lunch" | "break";
  elapsed_minutes: number;
  limit_minutes: number;
  over_limit_minutes: number;
}

interface QueueAlert {
  queue_request_id: string;
  requester_name: string;
  department: string;
  elapsed_minutes: number;
  threshold_minutes: number;
  over_threshold_minutes: number;
}

interface AlertsResponse {
  queue_alert_minutes: number;
  pause_alerts: PauseAlert[];
  queue_alerts: QueueAlert[];
}

export default function AdminSettingsPage() {
  const queryClient = useQueryClient();
  const [queueAlertMinutes, setQueueAlertMinutes] = useState("10");
  const [notice, setNotice] = useState("");
  const usersQuery = useQuery({
    queryKey: ["admin-pause-settings-users"],
    queryFn: async () => (await api.get<AdminUser[]>("/admin/users")).data,
    refetchInterval: 4_000,
  });
  const settingsQuery = useQuery({
    queryKey: ["admin-system-settings"],
    queryFn: async () => (await api.get<SettingsResponse>("/admin/settings")).data,
  });
  const alertsQuery = useQuery({
    queryKey: ["admin-live-alerts"],
    queryFn: async () => (await api.get<AlertsResponse>("/admin/alerts")).data,
    refetchInterval: 4_000,
  });

  useEffect(() => {
    if (settingsQuery.data) setQueueAlertMinutes(String(settingsQuery.data.queue_alert_minutes));
  }, [settingsQuery.data]);

  const saveSettings = useMutation({
    mutationFn: async () => api.patch<SettingsResponse>("/admin/settings", { queue_alert_minutes: Number(queueAlertMinutes) }),
    onSuccess: ({ data }) => {
      setQueueAlertMinutes(String(data.queue_alert_minutes));
      setNotice("Umbral de espera actualizado.");
      void queryClient.invalidateQueries({ queryKey: ["admin-live-alerts"] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "No se pudo guardar el umbral."),
  });

  const savePauseLimits = useMutation({
    mutationFn: async ({ id, lunch, rest }: { id: string; lunch: number; rest: number }) =>
      api.patch(`/admin/users/${encodeURIComponent(id)}/pause-settings`, {
        lunch_limit_minutes: lunch,
        break_limit_minutes: rest,
      }),
    onSuccess: () => {
      setNotice("Límites de pausa actualizados.");
      void queryClient.invalidateQueries({ queryKey: ["admin-pause-settings-users"] });
    },
    onError: (error) => setNotice(error instanceof Error ? error.message : "No se pudieron guardar los límites."),
  });

  function submitPauseLimits(event: FormEvent<HTMLFormElement>, member: AdminUser) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    savePauseLimits.mutate({
      id: member.id,
      lunch: Number(values.get("lunch_limit_minutes")),
      rest: Number(values.get("break_limit_minutes")),
    });
  }

  const agents = usersQuery.data?.filter((user) => user.role === "agent") ?? [];
  const alerts = alertsQuery.data;

  return <div className="mx-auto max-w-[1500px]">
    <PageHeading
      eyebrow="Control del servicio"
      title="Configuración"
      description="Define límites de pausas y tiempos de espera; las alertas se actualizan automáticamente."
      action={<Button variant="secondary" size="sm" disabled={alertsQuery.isFetching} onClick={() => void alertsQuery.refetch()}><RefreshCw size={14} className={alertsQuery.isFetching ? "animate-spin" : ""} />Actualizar alertas</Button>}
    />

    {notice && <div role="status" className="mb-4 rounded-md border border-[#dce8dd] bg-[#edf4ed] px-4 py-3 text-xs text-[#385945]">{notice}</div>}

    <section className="mb-6 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]" aria-label="Alertas activas">
      <Card className="overflow-hidden">
        <CardHeading><div><h2 className="text-sm font-bold">Pausas excedidas</h2><p className="mt-0.5 text-[11px] text-slate-500">Solo empleados conectados</p></div><Badge tone={alerts?.pause_alerts.length ? "amber" : "green"}>{alerts?.pause_alerts.length ?? 0} alertas</Badge></CardHeading>
        {alertsQuery.isLoading ? <Loading /> : alerts?.pause_alerts.length ? <div className="divide-y divide-line">{alerts.pause_alerts.map((item) => <div key={item.user_id} className="flex items-center gap-3 px-4 py-3"><Avatar name={item.full_name} className="size-9" /><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{item.full_name}</p><p className="mt-1 text-[11px] text-slate-500">{item.pause === "lunch" ? "Almorzando" : "En descanso"} · {item.department}</p></div><span className="shrink-0 text-right text-[11px] font-semibold text-amber-800">{item.elapsed_minutes} / {item.limit_minutes} min<p className="font-normal text-slate-400">+{item.over_limit_minutes} min</p></span></div>)}</div> : <p className="px-5 py-8 text-center text-xs text-slate-400">No hay pausas excedidas.</p>}
      </Card>

      <Card className="overflow-hidden">
        <CardHeading><div><h2 className="text-sm font-bold">Esperas prolongadas</h2><p className="mt-0.5 text-[11px] text-slate-500">Umbral actual: {alerts?.queue_alert_minutes ?? settingsQuery.data?.queue_alert_minutes ?? 10} minutos</p></div><Badge tone={alerts?.queue_alerts.length ? "amber" : "green"}>{alerts?.queue_alerts.length ?? 0} alertas</Badge></CardHeading>
        {alertsQuery.isLoading ? <Loading /> : alerts?.queue_alerts.length ? <div className="divide-y divide-line">{alerts.queue_alerts.map((item) => <div key={item.queue_request_id} className="flex items-center gap-3 px-4 py-3"><span className="grid size-9 shrink-0 place-items-center rounded-md bg-amber-50 text-amber-700"><BellRing size={16} /></span><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{item.requester_name}</p><p className="mt-1 truncate text-[11px] text-slate-500">{item.department}</p></div><span className="shrink-0 text-right text-[11px] font-semibold text-amber-800">{item.elapsed_minutes} min<p className="font-normal text-slate-400">+{item.over_threshold_minutes} min</p></span></div>)}</div> : <p className="px-5 py-8 text-center text-xs text-slate-400">No hay solicitudes fuera del umbral.</p>}
      </Card>
    </section>

    <Card className="mb-6 overflow-hidden">
      <CardHeading><div><h2 className="text-sm font-bold">Alerta de espera</h2><p className="mt-0.5 text-[11px] text-slate-500">Avisar cuando una solicitud siga en cola más tiempo del permitido.</p></div><Timer size={17} className="text-slate-400" /></CardHeading>
      <form onSubmit={(event) => { event.preventDefault(); saveSettings.mutate(); }} className="flex flex-wrap items-end gap-3 px-4 py-4 sm:px-5">
        <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Tiempo máximo en cola (minutos)<input type="number" min={1} max={1440} required value={queueAlertMinutes} onChange={(event) => setQueueAlertMinutes(event.target.value)} className="h-10 w-48 rounded-md border border-line bg-white px-3 text-sm font-normal outline-none focus:border-forest" /></label>
        <Button type="submit" disabled={saveSettings.isPending || !queueAlertMinutes}><Save size={15} />Guardar umbral</Button>
      </form>
    </Card>

    <Card className="overflow-hidden">
      <CardHeading><div><h2 className="text-sm font-bold">Límites por empleado</h2><p className="mt-0.5 text-[11px] text-slate-500">Cada empleado puede tener tiempos distintos para almuerzo y descanso.</p></div><Coffee size={17} className="text-slate-400" /></CardHeading>
      {usersQuery.isLoading ? <Loading /> : <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-xs"><thead className="bg-[#f8f9f7] text-[10px] uppercase tracking-wide text-slate-400"><tr><th className="px-4 py-3 font-semibold">Empleado / estado</th><th className="px-4 py-3 font-semibold">Almuerzo (min)</th><th className="px-4 py-3 font-semibold">Descanso (min)</th><th className="px-4 py-3 font-semibold">Guardar</th></tr></thead><tbody className="divide-y divide-line">{agents.map((member) => <EmployeePauseRow key={member.id} member={member} pending={savePauseLimits.isPending} onSubmit={submitPauseLimits} />)}</tbody></table>{!agents.length && <p className="px-5 py-8 text-center text-xs text-slate-400">No hay empleados registrados.</p>}</div>}
    </Card>
  </div>;
}

function Loading() {
  return <div className="grid min-h-28 place-content-center"><LoaderCircle size={18} className="animate-spin text-forest" /></div>;
}

function EmployeePauseRow({ member, pending, onSubmit }: {
  member: AdminUser;
  pending: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>, member: AdminUser) => void;
}) {
  const formId = `pause-limits-${member.id}`;
  const status = !member.is_online
    ? { label: "Desconectado", tone: "neutral" as const }
    : member.availability_status === "available"
      ? { label: "Disponible", tone: "green" as const }
      : member.availability_status === "busy"
        ? { label: "Ocupado", tone: "amber" as const }
        : member.availability_status === "lunch"
          ? { label: "Almorzando", tone: "amber" as const }
          : member.availability_status === "break"
            ? { label: "En descanso", tone: "blue" as const }
            : { label: "Ausente", tone: "neutral" as const };

  return <tr>
    <td className="px-4 py-3"><div className="flex items-center gap-2.5"><Avatar name={member.full_name} className="size-8" /><span><span className="block font-semibold">{member.full_name}</span><span className="mt-1 block text-[10px] text-slate-400">{member.department_name ?? member.department}</span><span className="mt-1 flex flex-wrap items-center gap-1.5"><Badge tone={status.tone}>{status.label}</Badge>{member.is_online && (member.availability_status === "lunch" || member.availability_status === "break") && <StatusDuration status={member.availability_status} since={member.pause_started_at ?? undefined} />}</span></span></div></td>
    <td className="px-4 py-3"><input form={formId} aria-label={`Límite de almuerzo de ${member.full_name}`} name="lunch_limit_minutes" type="number" min={1} max={480} required defaultValue={member.lunch_limit_minutes ?? 60} className="h-9 w-24 rounded-md border border-line px-2 text-sm outline-none focus:border-forest" /></td>
    <td className="px-4 py-3"><input form={formId} aria-label={`Límite de descanso de ${member.full_name}`} name="break_limit_minutes" type="number" min={1} max={180} required defaultValue={member.break_limit_minutes ?? 15} className="h-9 w-24 rounded-md border border-line px-2 text-sm outline-none focus:border-forest" /></td>
    <td className="px-4 py-3"><form id={formId} onSubmit={(event) => onSubmit(event, member)}><Button type="submit" size="sm" variant="secondary" disabled={pending}><Save size={14} />Guardar</Button></form></td>
  </tr>;
}