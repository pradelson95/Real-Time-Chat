import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Clock3, MessageSquareText, Search } from "lucide-react";
import { api } from "../services/api";
import { requesterTokens, useSessionStore } from "../stores/session";
import type { ChatMessage, Conversation } from "../types";
import { Avatar, Badge, Button, Card, CardHeading, PageHeading } from "../components/ui";

interface HistoryItem extends Conversation {
  conversation_id: string;
  agent_name: string;
  status: string;
  created_at: string;
  closed_at?: string;
}

export default function HistoryPage() {
  const user = useSessionStore((state) => state.user);
  const token = useSessionStore((state) => state.token);
  const [selected, setSelected] = useState<HistoryItem | null>(null);
  const history = useQuery({
    queryKey: ["history", user?.role ?? "requester"],
    queryFn: async () => {
      if (token) return (await api.get<HistoryItem[]>("/conversations/history")).data;
      const collected: HistoryItem[] = [];
      for (const participantToken of requesterTokens.all()) {
        try {
          const response = await api.get<HistoryItem[]>("/conversations/history/requester", { headers: { "X-Participant-Token": participantToken } });
          collected.push(...response.data);
        } catch { continue; }
      }
      return [...new Map(collected.map((item) => [item.conversation_id, item])).values()].sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at));
    },
  });
  const transcript = useQuery({
    queryKey: ["history-messages", selected?.conversation_id],
    enabled: Boolean(selected),
    queryFn: async () => {
      if (!selected) return [];
      if (token) return (await api.get<ChatMessage[]>(`/conversations/history/${encodeURIComponent(selected.conversation_id)}/messages`)).data;
      for (const participantToken of requesterTokens.all()) {
        try {
          return (await api.get<ChatMessage[]>(`/conversations/history/requester/${encodeURIComponent(selected.conversation_id)}/messages`, { headers: { "X-Participant-Token": participantToken } })).data;
        } catch { continue; }
      }
      throw new Error("No se pudo cargar esta conversación.");
    },
  });

  return <div className="mx-auto max-w-[1280px]">
    <PageHeading eyebrow="Conversaciones" title="Historial" description="Revisa conversaciones anteriores y consulta sus mensajes." />
    {history.error && <p role="alert" className="mb-4 rounded-md bg-rose-50 px-4 py-3 text-xs text-rose-700">{history.error.message}</p>}
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(300px,0.85fr)_minmax(0,1.15fr)]">
      <Card className="overflow-hidden">
        <CardHeading><div><h2 className="text-sm font-bold">Conversaciones anteriores</h2><p className="mt-0.5 text-[11px] text-slate-500">{history.data?.length ?? 0} registros</p></div><Search size={16} className="text-slate-400" /></CardHeading>
        <div className="max-h-[680px] overflow-y-auto divide-y divide-line">
          {history.isLoading && <p className="p-5 text-xs text-slate-500">Cargando historial…</p>}
          {!history.isLoading && !history.data?.length && <div className="px-5 py-12 text-center"><MessageSquareText size={22} className="mx-auto text-slate-300" /><p className="mt-3 text-xs font-semibold text-slate-600">Aún no hay conversaciones</p><p className="mt-1 text-[11px] text-slate-400">Las conversaciones cerradas aparecerán aquí.</p></div>}
          {history.data?.map((item) => <button type="button" key={item.conversation_id} onClick={() => setSelected(item)} className={`flex w-full items-start gap-3 px-4 py-4 text-left transition hover:bg-[#fafbf9] ${selected?.conversation_id === item.conversation_id ? "bg-[#f1f6f1]" : ""}`}>
            <Avatar name={user ? item.requester_name : item.agent_name || item.department || "Conecta"} className="size-9" />
            <span className="min-w-0 flex-1"><span className="flex items-center justify-between gap-2"><span className="truncate text-xs font-bold">{user ? item.requester_name : item.agent_name || item.department}</span><Badge tone={item.status === "closed" ? "neutral" : "blue"}>{item.status}</Badge></span><span className="mt-1 block truncate text-[11px] text-slate-500">{item.reason}</span><span className="mt-2 flex items-center gap-1 text-[10px] text-slate-400"><Clock3 size={11} />{new Date(item.created_at).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" })}<span className="px-1">·</span>{item.department}</span></span>
          </button>)}
        </div>
      </Card>
      <Card className="min-h-[420px] overflow-hidden">
        <CardHeading>{selected ? <><div className="flex min-w-0 items-center gap-3"><Avatar name={user ? selected.requester_name : selected.agent_name || selected.department || "Conecta"} className="size-9" /><div className="min-w-0"><h2 className="truncate text-sm font-bold">{user ? selected.requester_name : selected.agent_name || selected.department}</h2><p className="mt-0.5 truncate text-[11px] text-slate-500">{selected.department} · {new Date(selected.created_at).toLocaleDateString("es", { dateStyle: "long" })}</p></div></div><Button variant="ghost" size="sm" className="lg:hidden" onClick={() => setSelected(null)}><ArrowLeft size={14} />Volver</Button></> : <div><h2 className="text-sm font-bold">Transcripción</h2><p className="mt-0.5 text-[11px] text-slate-500">Selecciona una conversación para ver sus mensajes.</p></div>}</CardHeading>
        {selected && <div className="max-h-[620px] space-y-4 overflow-y-auto bg-[#fafbf9] p-4 sm:p-6">
          {transcript.isLoading && <p className="text-xs text-slate-500">Cargando mensajes…</p>}
          {transcript.error && <p role="alert" className="text-xs text-rose-700">{transcript.error.message}</p>}
          {transcript.data?.map((message, index) => {
            const mine = message.sender_role === (user ? "agent" : "requester");
            return <div key={message.id ?? index} className={`flex ${mine ? "justify-end" : "justify-start"}`}><article className={`max-w-[80%] rounded-lg px-4 py-3 ${mine ? "bg-forest text-white" : "border border-line bg-white text-ink"}`}><p className="mb-1 text-[10px] font-semibold opacity-65">{message.sender_name}</p><p className="whitespace-pre-wrap text-sm leading-6">{message.content}</p><time className="mt-1 block text-right text-[10px] opacity-60">{message.created_at && new Date(message.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></article></div>;
          })}
          {!transcript.isLoading && !transcript.data?.length && <p className="py-8 text-center text-xs text-slate-400">No hay mensajes guardados para esta conversación.</p>}
        </div>}
      </Card>
    </div>
  </div>;
}