import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Activity, ArrowDownRight, ArrowUpRight, CircleUserRound, Headset, LoaderCircle, Plus, RefreshCw, UsersRound } from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../services/api";
import { departmentSchema, type DepartmentValues } from "../schemas/forms";
import { deriveAvailabilitySnapshots } from "../lib/availability-time";
import type { AdminOverview, AdminUser, AuditItem, Department, QueueItem, Conversation } from "../types";
import { Avatar, Badge, Button, Card, CardHeading, Field, PageHeading } from "../components/ui";
import StatusDuration from "../components/StatusDuration";

interface AdminConversation extends Conversation {
  id: string;
  agent_name: string;
  created_at: string;
}

interface AdminData {
  overview: AdminOverview;
  users: AdminUser[];
  departments: Department[];
  audit: AuditItem[];
  active: AdminConversation[];
  queue: QueueItem[];
}

function elapsed(date: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 60_000));
  return minutes < 1 ? "Ahora" : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export default function AdminPage() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState("");
  const [edits, setEdits] = useState<Record<string, { department: string; role: string }>>({});
  const query = useQuery({
    queryKey: ["admin-dashboard"],
    queryFn: async (): Promise<AdminData> => {
      const [overview, users, departments, audit, active, queue] = await Promise.all([
        api.get<AdminOverview>("/admin/overview"),
        api.get<AdminUser[]>("/admin/users"),
        api.get<Department[]>("/admin/departments"),
        api.get<AuditItem[]>("/admin/audit?limit=500"),
        api.get<AdminConversation[]>("/admin/conversations"),
        api.get<QueueItem[]>("/admin/queue"),
      ]);
      return { overview: overview.data, users: users.data, departments: departments.data, audit: audit.data, active: active.data, queue: queue.data };
    },
    refetchInterval: 30_000,
  });
  const data = query.data;
  const departmentForm = useForm<DepartmentValues>({ resolver: zodResolver(departmentSchema), defaultValues: { name: "", slug: "" } });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin-dashboard"] });
  const updateUser = useMutation({
    mutationFn: async ({ id, changes }: { id: string; changes: Record<string, string | boolean> }) => api.patch(`/admin/users/${encodeURIComponent(id)}`, changes),
    onSuccess: () => { setNotice("Usuario actualizado."); void refresh(); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "No se pudo actualizar el usuario."),
  });
  const updateDepartment = useMutation({
    mutationFn: async ({ slug, active }: { slug: string; active: boolean }) => api.patch(`/admin/departments/${encodeURIComponent(slug)}`, { active }),
    onSuccess: () => { setNotice("Departamento actualizado."); void refresh(); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "No se pudo actualizar el departamento."),
  });
  const createDepartment = useMutation({
    mutationFn: async (values: DepartmentValues) => api.post("/admin/departments", values),
    onSuccess: () => { departmentForm.reset(); setNotice("Departamento creado."); void refresh(); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "No se pudo crear el departamento."),
  });

  const chartDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - index));
    const key = date.toLocaleDateString("es", { day: "2-digit", month: "short" });
    const count = data?.audit.filter((item) => new Date(item.created_at).toLocaleDateString("es", { day: "2-digit", month: "short" }) === key).length ?? 0;
    return { day: key, actividad: count };
  });
  const availableAgents = data?.users.filter((user) => user.is_active && user.is_online && user.role === "agent" && user.availability_status === "available").length ?? 0;
  const activeUsers = data?.users.filter((user) => user.is_active).length ?? 0;
  const availabilitySnapshots = data ? deriveAvailabilitySnapshots(data.audit) : new Map();

  return <div className="mx-auto max-w-[1500px]">
    <PageHeading eyebrow="Control del servicio" title="Resumen operativo" description="Estado del equipo, conversaciones y solicitudes en espera." action={<Button variant="secondary" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={14} className={query.isFetching ? "animate-spin" : ""} />Actualizar datos</Button>} />
    {notice && <div role="status" className="mb-4 flex items-center justify-between rounded-md border border-[#dce8dd] bg-[#edf4ed] px-4 py-3 text-xs text-[#385945]"><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Cerrar aviso">×</button></div>}
    {query.isLoading && <div className="grid min-h-52 place-content-center"><LoaderCircle className="mx-auto animate-spin text-forest" /><p className="mt-3 text-xs text-slate-500">Cargando datos administrativos…</p></div>}
    {query.error && <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{query.error.message}</div>}
    {data && <>
      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Métricas principales">
        <Metric title="Usuarios activos" value={activeUsers} caption="Cuentas habilitadas" icon={<UsersRound size={17} />} tone="green" />
        <Metric title="Conversaciones activas" value={data.overview.active_chats} caption="En atención ahora" icon={<Activity size={17} />} tone="blue" />
        <Metric title="Solicitudes en espera" value={data.overview.pending_requests} caption="Personas en cola" icon={<ArrowDownRight size={17} />} tone="amber" />
        <Metric title="Agentes disponibles" value={availableAgents} caption={`${data.overview.online_users.length} conectados`} icon={<Headset size={17} />} tone="green" />
      </section>

      <section className="mb-6 grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,0.8fr)]">
        <Card className="min-w-0 overflow-hidden"><CardHeading><div><h2 className="text-sm font-bold">Conversaciones por departamento</h2><p className="mt-0.5 text-[11px] text-slate-500">Activas y solicitudes pendientes</p></div><Badge tone="blue">En vivo</Badge></CardHeading><div className="h-[285px] px-3 py-4"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.overview.departments} margin={{ top: 6, right: 10, bottom: 0, left: -16 }} barGap={4}><CartesianGrid stroke="#edf0ec" vertical={false} /><XAxis dataKey="name" tick={{ fill: "#758078", fontSize: 10 }} tickLine={false} axisLine={false} /><YAxis allowDecimals={false} tick={{ fill: "#9aa39c", fontSize: 10 }} tickLine={false} axisLine={false} /><Tooltip cursor={{ fill: "#f5f7f4" }} contentStyle={{ border: "1px solid #e3e8e3", borderRadius: 8, fontSize: 12 }} /><Legend wrapperStyle={{ fontSize: 11, paddingTop: 10 }} /><Bar dataKey="chats_activos" name="Activas" fill="#246a50" radius={[4, 4, 0, 0]} /><Bar dataKey="solicitudes_pendientes" name="En espera" fill="#e4a062" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div></Card>
        <Card className="min-w-0 overflow-hidden"><CardHeading><div><h2 className="text-sm font-bold">Actividad reciente</h2><p className="mt-0.5 text-[11px] text-slate-500">Eventos registrados · últimos 7 días</p></div><ArrowUpRight size={16} className="text-slate-400" /></CardHeading><div className="h-[285px] px-3 py-4"><ResponsiveContainer width="100%" height="100%"><AreaChart data={chartDays} margin={{ top: 10, right: 10, bottom: 0, left: -20 }}><defs><linearGradient id="activityFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#75a881" stopOpacity={0.28} /><stop offset="100%" stopColor="#75a881" stopOpacity={0} /></linearGradient></defs><CartesianGrid stroke="#edf0ec" vertical={false} /><XAxis dataKey="day" tick={{ fill: "#758078", fontSize: 10 }} tickLine={false} axisLine={false} /><YAxis allowDecimals={false} tick={{ fill: "#9aa39c", fontSize: 10 }} tickLine={false} axisLine={false} /><Tooltip contentStyle={{ border: "1px solid #e3e8e3", borderRadius: 8, fontSize: 12 }} /><Area type="monotone" dataKey="actividad" stroke="#246a50" strokeWidth={2} fill="url(#activityFill)" /></AreaChart></ResponsiveContainer></div></Card>
      </section>

      <section className="mb-6 grid gap-4 xl:grid-cols-2">
        <Card className="overflow-hidden"><CardHeading><div><h2 className="text-sm font-bold">Cola de espera</h2><p className="mt-0.5 text-[11px] text-slate-500">Solicitudes en orden de llegada</p></div><Badge tone={data.queue.length ? "amber" : "green"}>{data.queue.length} esperando</Badge></CardHeading>{data.queue.length ? <div className="divide-y divide-line">{data.queue.map((item, index) => <div key={item.id} className="flex items-center gap-3 px-4 py-3.5"><span className="grid size-8 shrink-0 place-items-center rounded-md bg-[#fff4e9] text-xs font-bold text-[#a35c2d]">{index + 1}</span><Avatar name={item.requester_name} className="size-9" /><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{item.requester_name}</p><p className="mt-1 truncate text-[11px] text-slate-500">{item.department} · {item.reason}</p></div><span className="shrink-0 text-[10px] text-slate-400">{elapsed(item.created_at)}</span></div>)}</div> : <p className="px-5 py-9 text-center text-xs text-slate-400">No hay solicitudes pendientes.</p>}</Card>
        <Card className="overflow-hidden"><CardHeading><div><h2 className="text-sm font-bold">Conversaciones en curso</h2><p className="mt-0.5 text-[11px] text-slate-500">Sesiones atendidas actualmente</p></div><Badge tone="green">{data.active.length} activas</Badge></CardHeading>{data.active.length ? <div className="divide-y divide-line">{data.active.slice(0, 5).map((conversation) => <div key={conversation.id} className="flex items-center gap-3 px-4 py-3.5"><Avatar name={conversation.requester_name} className="size-9" /><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{conversation.requester_name}</p><p className="mt-1 truncate text-[11px] text-slate-500">{conversation.agent_name} · {conversation.department}</p></div><span className="shrink-0 text-[10px] text-slate-400">{elapsed(conversation.created_at)}</span></div>)}</div> : <p className="px-5 py-9 text-center text-xs text-slate-400">No hay conversaciones activas.</p>}</Card>
      </section>

      <Card className="mb-6 overflow-hidden"><CardHeading><div><h2 className="text-sm font-bold">Equipo y departamentos</h2><p className="mt-0.5 text-[11px] text-slate-500">Disponibilidad y presencia actual</p></div><Badge>{data.users.length} personas</Badge></CardHeading><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-xs"><thead className="bg-[#f8f9f7] text-[10px] uppercase tracking-wide text-slate-400"><tr><th className="px-4 py-3 font-semibold">Persona</th><th className="px-4 py-3 font-semibold">Departamento</th><th className="px-4 py-3 font-semibold">Rol</th><th className="px-4 py-3 font-semibold">Disponibilidad</th><th className="px-4 py-3 font-semibold">Conexión</th><th className="px-4 py-3 font-semibold">Cuenta</th><th className="px-4 py-3 font-semibold">Acción</th></tr></thead><tbody className="divide-y divide-line">{data.users.map((member) => {
        const edit = edits[member.id ?? ""] ?? { department: member.department, role: member.role };
        const statusSnapshot = availabilitySnapshots.get(member.id);
        const statusSince = statusSnapshot?.status === member.availability_status ? statusSnapshot.since : undefined;
        return <tr key={member.id} className="hover:bg-[#fcfdfb]"><td className="px-4 py-3"><div className="flex items-center gap-2.5"><Avatar name={member.full_name} className="size-8 text-xs" /><span><span className="block font-semibold text-ink">{member.full_name}</span><span className="mt-0.5 block text-[10px] text-slate-400">{member.email}</span></span></div></td><td className="px-4 py-3"><select aria-label={`Departamento de ${member.full_name}`} value={edit.department} onChange={(event) => setEdits((current) => ({ ...current, [member.id]: { ...edit, department: event.target.value } }))} className="h-8 max-w-40 rounded border border-line bg-white px-2 text-xs">{data.departments.filter((department) => department.active).map((department) => <option key={department.slug} value={department.slug}>{department.name}</option>)}</select></td><td className="px-4 py-3"><select aria-label={`Rol de ${member.full_name}`} value={edit.role} onChange={(event) => setEdits((current) => ({ ...current, [member.id]: { ...edit, role: event.target.value } }))} className="h-8 rounded border border-line bg-white px-2 text-xs"><option value="agent">Agente</option><option value="admin">Admin</option></select></td><td className="px-4 py-3"><div className="grid justify-items-start gap-1"><Badge tone={member.availability_status === "available" ? "green" : member.availability_status === "busy" || member.availability_status === "lunch" ? "amber" : member.availability_status === "break" ? "blue" : "neutral"}>{member.availability_status === "available" ? "Disponible" : member.availability_status === "busy" ? "Ocupado" : member.availability_status === "lunch" ? "Almorzando" : member.availability_status === "break" ? "En descanso" : "Ausente"}</Badge><StatusDuration status={member.availability_status} since={statusSince} /></div></td><td className="px-4 py-3"><span className="inline-flex items-center gap-1.5 text-slate-500"><span className={`size-1.5 rounded-full ${member.is_online ? "bg-emerald-500" : "bg-slate-300"}`} />{member.is_online ? "En línea" : "Desconectado"}</span></td><td className="px-4 py-3"><Badge tone={member.is_active ? "green" : "red"}>{member.is_active ? "Activa" : "Inactiva"}</Badge></td><td className="px-4 py-3"><div className="flex gap-1.5"><Button size="sm" variant="secondary" disabled={updateUser.isPending || (edit.department === member.department && edit.role === member.role)} onClick={() => updateUser.mutate({ id: member.id, changes: { department: edit.department, role: edit.role } })}>Guardar</Button><Button size="sm" variant="ghost" onClick={() => updateUser.mutate({ id: member.id, changes: { is_active: !member.is_active } })}>{member.is_active ? "Desactivar" : "Activar"}</Button></div></td></tr>;
      })}</tbody></table></div></Card>

      <section className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.7fr)]">
        <Card className="overflow-hidden"><CardHeading><div><h2 className="text-sm font-bold">Departamentos</h2><p className="mt-0.5 text-[11px] text-slate-500">Equipos disponibles en el servicio</p></div><CircleUserRound size={16} className="text-slate-400" /></CardHeading><div className="divide-y divide-line">{data.departments.map((department) => <div key={department.slug} className="flex items-center gap-3 px-4 py-3"><span className="grid size-8 place-items-center rounded-md bg-[#edf4ed] text-forest"><UsersRound size={15} /></span><span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold">{department.name}</span><span className="text-[10px] text-slate-400">{department.slug}</span></span><Badge tone={department.active ? "green" : "neutral"}>{department.active ? "Activo" : "Inactivo"}</Badge><Button size="sm" variant="ghost" disabled={updateDepartment.isPending} onClick={() => updateDepartment.mutate({ slug: department.slug, active: !department.active })}>{department.active ? "Desactivar" : "Activar"}</Button></div>)}</div><form onSubmit={departmentForm.handleSubmit((values) => createDepartment.mutate(values))} className="grid gap-3 border-t border-line bg-[#fafbf9] p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"><Field label="Nombre" placeholder="Ej. Atención comercial" {...departmentForm.register("name")} error={departmentForm.formState.errors.name?.message} /><Field label="Identificador" placeholder="atencion-comercial" {...departmentForm.register("slug")} error={departmentForm.formState.errors.slug?.message} /><Button type="submit" disabled={createDepartment.isPending}><Plus size={15} />Crear equipo</Button></form></Card>
      </section>
    </>}
  </div>;
}

function Metric({ title, value, caption, icon, tone }: { title: string; value: number; caption: string; icon: React.ReactNode; tone: "green" | "blue" | "amber" }) {
  const icons = { green: "bg-[#edf4ed] text-forest", blue: "bg-sky-50 text-sky-700", amber: "bg-amber-50 text-amber-700" };
  return <Card className="p-4"><div className="flex items-start justify-between gap-3"><span className="text-xs font-medium text-slate-500">{title}</span><span className={`grid size-8 place-items-center rounded-md ${icons[tone]}`}>{icon}</span></div><div className="mt-3 flex items-baseline gap-2"><span className="font-display text-2xl font-bold tabular-nums">{value}</span><span className="text-[10px] text-slate-400">{caption}</span></div></Card>;
}