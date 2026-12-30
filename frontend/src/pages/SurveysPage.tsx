import { useQuery } from "@tanstack/react-query";
import { MessageSquareText } from "lucide-react";
import { api } from "../services/api";
import { Avatar, Badge, Card, CardHeading, PageHeading } from "../components/ui";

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
}

export default function SurveysPage() {
  const query = useQuery({
    queryKey: ["admin-surveys"],
    queryFn: async () => (await api.get<MetricsResponse>("/admin/metrics")).data,
    refetchInterval: 30_000,
  });
  const data = query.data;
  const sentimentLabel = { positive: "Positiva", neutral: "Neutral", negative: "Negativa" };
  return <div className="mx-auto max-w-[1480px]">
    <PageHeading eyebrow="Experiencia del cliente" title="Encuestas" description="Comentarios y calificaciones recibidas al finalizar las conversaciones." />
    {query.isLoading && <p className="py-12 text-center text-sm text-slate-500">Cargando encuestas…</p>}
    {query.error && <p role="alert" className="mb-5 rounded-md bg-rose-50 px-4 py-3 text-sm text-rose-700">{query.error.message}</p>}
    {data && <>
      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Encuestas recibidas" value={data.csat.total} tone="neutral" />
        <Metric label="Positivas" value={data.csat.positive} tone="green" />
        <Metric label="Neutrales" value={data.csat.neutral} tone="blue" />
        <Metric label="Negativas" value={data.csat.negative} tone="red" />
      </section>
      <Card className="overflow-hidden">
        <CardHeading><div><h2 className="text-sm font-bold">Comentarios de satisfacción</h2><p className="mt-0.5 text-[11px] text-slate-500">Todas las respuestas asociadas a su agente y departamento.</p></div><Badge><MessageSquareText size={13} />{data.csat.responses.length} respuestas</Badge></CardHeading>
        {data.csat.responses.length ? <div className="divide-y divide-line">{data.csat.responses.map((response) => <article key={response.id} className="grid gap-3 px-5 py-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
          <div className="flex gap-3"><Avatar name={response.agent_name} className="size-10" /><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">{response.agent_name}</span><Badge tone={response.sentiment === "positive" ? "green" : response.sentiment === "negative" ? "red" : "neutral"}>{sentimentLabel[response.sentiment]}</Badge></div><p className="mt-1 text-[11px] text-slate-500">{response.department}</p><p className="mt-2 text-amber-500" aria-label={`${response.rating} de 5 estrellas`}>{"★".repeat(response.rating)}<span className="text-slate-200">{"★".repeat(5 - response.rating)}</span></p>{response.comment ? <p className="mt-3 whitespace-pre-wrap break-words rounded-md bg-[#f7f8f5] px-4 py-3 text-sm leading-6 text-slate-600">{response.comment}</p> : <p className="mt-3 text-xs italic text-slate-400">El cliente no agregó un comentario.</p>}</div></div>
          <time className="text-[11px] text-slate-400">{new Date(response.created_at).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" })}</time>
        </article>)}</div> : <p className="px-5 py-12 text-center text-xs text-slate-400">Todavía no se han recibido encuestas.</p>}
      </Card>
    </>}
  </div>;
}

function Metric({ label, value, tone }: { label: string; value: number; tone: "neutral" | "green" | "blue" | "red" }) {
  const tones = { neutral: "text-ink", green: "text-emerald-700", blue: "text-sky-700", red: "text-rose-700" };
  return <Card className="p-5"><p className="text-xs font-semibold text-slate-500">{label}</p><p className={`mt-3 font-display text-3xl font-bold ${tones[tone]}`}>{value}</p></Card>;
}
