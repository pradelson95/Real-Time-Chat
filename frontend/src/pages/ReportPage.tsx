import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CalendarRange, RefreshCw } from "lucide-react";
import { api } from "../services/api";
import { Badge, Button, Card, CardHeading, PageHeading } from "../components/ui";

interface ReportResponse {
  period: { start: string; end: string };
  counts: {
    received: number;
    accepted: number;
    rejected: number;
    abandoned: number;
    pending: number;
    finished: number;
    transferred: number;
    positive_surveys: number;
    negative_surveys: number;
  };
  satisfaction_percent: number | null;
  average_chats_per_agent: number;
  average_wait_seconds: number | null;
  average_acceptance_seconds: number | null;
  average_first_response_seconds: number | null;
  average_attention_seconds: number | null;
  attended_ranking: { name: string; count: number }[];
  rejected_ranking: { name: string; count: number }[];
}

function secondsText(seconds: number | null) {
  if (seconds === null) return "Sin datos";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
}

export default function ReportPage() {
  const [period, setPeriod] = useState("month");
  const [startAt, setStartAt] = useState("");
  const [endAt, setEndAt] = useState("");
  const query = useQuery({
    queryKey: ["general-report", period, startAt, endAt],
    queryFn: async () => {
      const params = period === "custom"
        ? { period, start_at: startAt ? new Date(`${startAt}T00:00:00`).toISOString() : undefined, end_at: endAt ? new Date(`${endAt}T23:59:59`).toISOString() : undefined }
        : { period };
      return (await api.get<ReportResponse>("/admin/report", { params })).data;
    },
  });
  const data = query.data;

  return <div className="mx-auto max-w-[1480px]">
    <PageHeading eyebrow="Indicadores consolidados" title="Reporte general" description="Resultados operativos y cumplimiento de objetivos según el período seleccionado." action={<Button variant="secondary" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={14} className={query.isFetching ? "animate-spin" : ""} />Actualizar</Button>} />
    <Card className="mb-6 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Período
          <select value={period} onChange={(event) => setPeriod(event.target.value)} className="h-10 min-w-44 rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-forest">
            <option value="day">Diario</option><option value="week">Semanal</option><option value="month">Mensual</option><option value="custom">Personalizado</option>
          </select>
        </label>
        {period === "custom" && <>
          <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Desde<input type="date" value={startAt} onChange={(event) => setStartAt(event.target.value)} className="h-10 rounded-md border border-line px-3 text-sm" /></label>
          <label className="grid gap-1.5 text-xs font-semibold text-slate-700">Hasta<input type="date" value={endAt} onChange={(event) => setEndAt(event.target.value)} className="h-10 rounded-md border border-line px-3 text-sm" /></label>
        </>}
        <Badge tone="blue"><CalendarRange size={13} />{period === "day" ? "Hoy" : period === "week" ? "Últimos 7 días" : period === "month" ? "Últimos 30 días" : "Rango personalizado"}</Badge>
      </div>
    </Card>
    {query.isLoading && <p className="py-12 text-center text-sm text-slate-500">Generando reporte…</p>}
    {query.error && <p role="alert" className="mb-5 rounded-md bg-rose-50 px-4 py-3 text-sm text-rose-700">{query.error.message}</p>}
    {data && <>
      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <GoalMetric label="Chats recibidos" value={data.counts.received} goal="Meta: 20+" met={data.counts.received >= 20} />
        <GoalMetric label="Chats aceptados" value={data.counts.accepted} goal="Meta: 15+" met={data.counts.accepted >= 15} />
        <GoalMetric label="Chats rechazados" value={data.counts.rejected} goal="Meta: máximo 5" met={data.counts.rejected <= 5} />
        <GoalMetric label="Chats abandonados" value={data.counts.abandoned} goal="Meta: máximo 5" met={data.counts.abandoned <= 5} />
        <GoalMetric label="Chats pendientes" value={data.counts.pending} goal="Meta: máximo 5" met={data.counts.pending <= 5} />
        <GoalMetric label="Chats finalizados" value={data.counts.finished} goal="Meta: 15+" met={data.counts.finished >= 15} />
        <GoalMetric label="Chats transferidos" value={data.counts.transferred} goal="Meta: máximo 10" met={data.counts.transferred <= 10} />
        <GoalMetric label="Encuestas positivas" value={data.counts.positive_surveys} goal="Meta: 10+" met={data.counts.positive_surveys >= 10} />
      </section>
      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <GoalMetric label="Encuestas negativas" value={data.counts.negative_surveys} goal="Meta: máximo 5" met={data.counts.negative_surveys <= 5} />
        <GoalMetric label="Satisfacción general" value={data.satisfaction_percent === null ? "Sin datos" : `${data.satisfaction_percent.toFixed(1)}%`} goal="Meta: 85%+" met={(data.satisfaction_percent ?? 0) >= 85} />
        <GoalMetric label="Chats por agente" value={data.average_chats_per_agent.toFixed(1)} goal="Meta: 10+" met={data.average_chats_per_agent >= 10} />
        <GoalMetric label="Espera promedio" value={secondsText(data.average_wait_seconds)} goal="Meta: máximo 5 min" met={(data.average_wait_seconds ?? 0) <= 300 && data.average_wait_seconds !== null} />
      </section>
      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <GoalMetric label="Aceptación promedio" value={secondsText(data.average_acceptance_seconds)} goal="Meta: máximo 2 min" met={(data.average_acceptance_seconds ?? 0) <= 120 && data.average_acceptance_seconds !== null} />
        <GoalMetric label="Primera respuesta" value={secondsText(data.average_first_response_seconds)} goal="Meta: máximo 1 min" met={(data.average_first_response_seconds ?? 0) <= 60 && data.average_first_response_seconds !== null} />
        <GoalMetric label="Atención promedio" value={secondsText(data.average_attention_seconds)} goal="Meta: máximo 15 min" met={(data.average_attention_seconds ?? 0) <= 900 && data.average_attention_seconds !== null} />
      </section>
      <section className="grid gap-5 xl:grid-cols-2">
        <RankingCard title="Agentes con más chats atendidos" items={data.attended_ranking} goalCount={10} />
        <RankingCard title="Agentes con más chats rechazados" items={data.rejected_ranking} goalCount={3} rejected />
      </section>
    </>}
  </div>;
}

function GoalMetric({ label, value, goal, met }: { label: string; value: string | number; goal: string; met: boolean }) {
  return <Card className="p-5"><div className="flex items-start justify-between gap-3"><p className="text-xs font-semibold text-slate-500">{label}</p><Badge tone={met ? "green" : "red"}>{met ? "Dentro del goal" : "Fuera del goal"}</Badge></div><p className="mt-3 font-display text-2xl font-bold text-ink">{value}</p><p className={`mt-2 text-[11px] font-semibold ${met ? "text-emerald-700" : "text-rose-700"}`}>{goal}</p></Card>;
}

function RankingCard({ title, items, goalCount, rejected = false }: { title: string; items: { name: string; count: number }[]; goalCount: number; rejected?: boolean }) {
  return <Card className="overflow-hidden"><CardHeading><div><h2 className="text-sm font-bold">{title}</h2><p className="mt-0.5 text-[11px] text-slate-500">Ordenados de mayor a menor</p></div></CardHeading>{items.length ? <div className="divide-y divide-line">{items.map((item, index) => <div key={item.name} className="flex items-center gap-3 px-5 py-3.5"><span className="grid size-8 place-items-center rounded-full bg-[#edf4ed] text-xs font-bold text-forest">{index + 1}</span><span className="flex-1 text-sm font-semibold">{item.name}</span><Badge tone={rejected ? (item.count <= goalCount ? "green" : "red") : (item.count >= goalCount ? "green" : "amber")}>{item.count} chats</Badge></div>)}</div> : <p className="px-5 py-10 text-center text-xs text-slate-400">Sin datos en el período seleccionado.</p>}</Card>;
}
