import { useQuery } from "@tanstack/react-query";
import { Activity, Clock3, MessageSquareText, Star } from "lucide-react";
import type { ReactNode } from "react";
import { api } from "../services/api";
import { Badge, Card, CardHeading, PageHeading } from "../components/ui";

interface FeedbackResponse {
  id: string;
  rating: number;
  sentiment: "positive" | "neutral" | "negative";
  comment: string | null;
  agent_name: string;
  department: string;
  created_at: string;
}

interface MetricsResponse {
  csat: {
    total: number;
    positive: number;
    neutral: number;
    negative: number;
    average_rating: number | null;
    responses: FeedbackResponse[];
  };
  department_response_times: {
    department: string;
    responded_conversations: number;
    average_response_seconds: number | null;
  }[];
}

function formatResponseTime(seconds: number | null) {
  if (seconds === null) return "Sin datos";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);
  return remainingSeconds ? `${minutes} min ${remainingSeconds} s` : `${minutes} min`;
}


export default function MetricsPage() {
  const query = useQuery({
    queryKey: ["admin-metrics"],
    queryFn: async () => (await api.get<MetricsResponse>("/admin/metrics")).data,
    refetchInterval: 30_000,
  });
  const data = query.data;

  return <div className="mx-auto max-w-[1480px]">
    <PageHeading
      eyebrow="Rendimiento del servicio"
      title="Métricas"
      description="Satisfacción de clientes y tiempo hasta la primera respuesta de un agente."
      action={<Badge tone="blue"><Activity size={13} />Actualización automática</Badge>}
    />

    {query.isLoading && <p className="py-12 text-center text-sm text-slate-500">Cargando métricas…</p>}
    {query.error && <p role="alert" className="mb-5 rounded-md bg-rose-50 px-4 py-3 text-sm text-rose-700">{query.error.message}</p>}
    {data && <>
      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Resumen de satisfacción">
        <MetricCard label="Encuestas recibidas" value={data.csat.total} detail="Total de conversaciones calificadas" icon={<MessageSquareText size={17} />} />
        <MetricCard label="Positivas" value={data.csat.positive} detail="Calificación de 4 o 5 estrellas" tone="green" icon={<span className="text-lg">☺</span>} />
        <MetricCard label="Negativas" value={data.csat.negative} detail="Calificación de 1 o 2 estrellas" tone="red" icon={<span className="text-lg">☹</span>} />
        <MetricCard label="Promedio CSAT" value={data.csat.average_rating === null ? "—" : `${data.csat.average_rating.toFixed(1)} / 5`} detail={`${data.csat.neutral} neutrales (3 estrellas)`} icon={<Star size={17} />} />
      </section>

      <Card className="mb-6 overflow-hidden">
        <CardHeading><div><h2 className="text-sm font-bold">Tiempo promedio de respuesta por departamento</h2><p className="mt-0.5 text-[11px] text-slate-500">Desde la asignación del chat hasta el primer mensaje del agente.</p></div><Clock3 size={17} className="text-slate-400" /></CardHeading>
        {data.department_response_times.length ? <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-xs">
          <thead className="bg-[#fafbf9] text-[10px] font-bold uppercase tracking-wide text-slate-400"><tr><th className="px-5 py-3">Departamento</th><th className="px-5 py-3">Tiempo promedio</th><th className="px-5 py-3">Conversaciones respondidas</th></tr></thead>
          <tbody className="divide-y divide-line">{data.department_response_times.map((department) => <tr key={department.department}><td className="px-5 py-3.5 font-semibold text-ink">{department.department}</td><td className="px-5 py-3.5">{formatResponseTime(department.average_response_seconds)}</td><td className="px-5 py-3.5 text-slate-500">{department.responded_conversations}</td></tr>)}</tbody>
        </table></div> : <p className="px-5 py-8 text-center text-xs text-slate-400">No hay departamentos para mostrar.</p>}
      </Card>

    </>}
  </div>;
}

function MetricCard({ label, value, detail, icon, tone = "neutral" }: { label: string; value: string | number; detail: string; icon: ReactNode; tone?: "neutral" | "green" | "red" }) {
  const iconTone = tone === "green" ? "bg-emerald-50 text-emerald-700" : tone === "red" ? "bg-rose-50 text-rose-700" : "bg-[#edf4ed] text-forest";
  return <Card className="p-5"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold text-slate-500">{label}</p><p className="mt-3 font-display text-3xl font-bold text-ink">{value}</p></div><span className={`grid size-9 place-items-center rounded-md ${iconTone}`}>{icon}</span></div><p className="mt-3 text-[11px] text-slate-400">{detail}</p></Card>;
}
