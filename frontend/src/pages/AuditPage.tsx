import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useState } from "react";
import { api } from "../services/api";
import type { AuditItem } from "../types";
import { Avatar, Badge, Card, CardHeading, PageHeading } from "../components/ui";

export default function AuditPage() {
  const [search, setSearch] = useState("");
  const query = useQuery({
    queryKey: ["audit-history"],
    queryFn: async () => (await api.get<AuditItem[]>("/admin/audit?limit=500")).data,
    refetchInterval: 30_000,
  });
  const normalized = search.trim().toLowerCase();
  const items = (query.data ?? []).filter((item) =>
    `${item.actor_name ?? ""} ${item.action} ${item.target_type} ${item.target_id ?? ""}`.toLowerCase().includes(normalized)
  );
  return <div className="mx-auto max-w-[1480px]">
    <PageHeading eyebrow="Seguridad y trazabilidad" title="Actividad auditada" description="Historial de acciones, modificaciones e inicios de sesión realizados dentro del sistema." />
    <Card className="overflow-hidden">
      <CardHeading><div><h2 className="text-sm font-bold">Registro de actividades</h2><p className="mt-0.5 text-[11px] text-slate-500">{items.length} eventos encontrados</p></div><label className="flex h-9 w-full max-w-xs items-center gap-2 rounded-md border border-line px-3"><Search size={14} className="text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar usuario o acción…" className="min-w-0 flex-1 text-xs outline-none" /></label></CardHeading>
      {query.isLoading && <p className="py-12 text-center text-xs text-slate-500">Cargando actividad…</p>}
      {query.error && <p role="alert" className="m-5 rounded-md bg-rose-50 px-4 py-3 text-xs text-rose-700">{query.error.message}</p>}
      {items.length ? <div className="divide-y divide-line">{items.map((item) => <article key={item.id ?? `${item.action}-${item.created_at}`} className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_220px] sm:items-center">
        <div className="flex items-center gap-3"><Avatar name={item.actor_name ?? "Sistema"} className="size-9" /><div className="min-w-0"><p className="truncate text-sm font-semibold">{item.actor_name ?? "Sistema"}</p><div className="mt-1 flex flex-wrap items-center gap-2"><Badge tone="blue">{item.action.replaceAll(".", " · ").replaceAll("_", " ")}</Badge><span className="text-[11px] text-slate-400">{item.target_type}{item.target_id ? ` · ${item.target_id}` : ""}</span></div>{item.details && Object.keys(item.details).length > 0 && <p className="mt-1 truncate text-[11px] text-slate-500">{JSON.stringify(item.details)}</p>}</div></div>
        <time className="text-right text-[11px] text-slate-500">{new Date(item.created_at).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" })}</time>
      </article>)}</div> : !query.isLoading && <p className="px-5 py-12 text-center text-xs text-slate-400">No hay actividad que coincida con la búsqueda.</p>}
    </Card>
  </div>;
}
