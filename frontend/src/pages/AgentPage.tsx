import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CirclePause, Clock3, Headset, LoaderCircle, MessageSquareText, RefreshCw, UserRoundX, UsersRound } from "lucide-react";
import { Avatar, Badge, Button, Card, CardHeading, PageHeading } from "../components/ui";
import ConversationPage from "./ConversationPage";
import { api, websocketUrl } from "../services/api";
import { useSessionStore } from "../stores/session";
import type { AgentUser, Availability, Conversation } from "../types";

interface ActiveConversation extends Conversation {
  conversation_id: string;
  department_name: string;
}

interface TransferAgent {
  id: string;
  full_name: string;
}

interface NotificationEvent {
  type: string;
  message?: string;
  conversation?: ActiveConversation;
}

export default function AgentPage() {
  const user = useSessionStore((state) => state.user);
  const setUser = useSessionStore((state) => state.setUser);
  const token = useSessionStore((state) => state.token);
  const userId = user?.id;
  const userRole = user?.role;
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const [transferAgentId, setTransferAgentId] = useState("");
  const socketRef = useRef<WebSocket | null>(null);
  const activeQuery = useQuery({
    queryKey: ["agent-active"],
    queryFn: async () => (await api.get<ActiveConversation | null>("/conversations/active")).data,
    enabled: Boolean(user),
  });
  const transferAgents = useQuery({
    queryKey: ["transfer-agents"],
    queryFn: async () => (await api.get<TransferAgent[]>("/conversations/transfer-agents")).data,
    enabled: Boolean(user && activeQuery.data),
  });
  const active = activeQuery.data ?? null;

  useEffect(() => {
    if (!token || !userId || userRole !== "agent") return;
      let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      socket = new WebSocket(websocketUrl("/ws/agents"));
      socketRef.current = socket;
      const currentSocket = socket;
      currentSocket.addEventListener("open", () => currentSocket.send(JSON.stringify({ type: "authenticate", token })));
      currentSocket.addEventListener("message", (raw) => {
        let event: NotificationEvent;
        try { event = JSON.parse(String(raw.data)) as NotificationEvent; } catch { return; }
        if (event.type === "conversation_assigned" && event.conversation) {
          setNotice("Se te ha asignado una nueva conversación.");
          queryClient.setQueryData(["agent-active"], event.conversation);
          queryClient.invalidateQueries({ queryKey: ["transfer-agents"] });
        }
        if (event.type === "error") setNotice(event.message ?? "Se interrumpió el canal de asignaciones.");
      });
      currentSocket.addEventListener("close", () => {
        if (socketRef.current !== currentSocket) return;
        timer = setTimeout(() => setRetry((value) => value + 1), 2500);
      });
    } catch {
      setNotice("No se pudo abrir el canal de asignaciones.");
    }
    return () => {
      if (timer) clearTimeout(timer);
      if (socket && socketRef.current === socket) socketRef.current = null;
      socket?.close(1000, "Cambio de sesión");
    };
  }, [queryClient, retry, token, userId, userRole]);

  const availability = useMutation({
    mutationFn: async (status: Availability) => (await api.patch<{ status: Availability; pause_started_at: string | null }>("/users/me/availability", { status })).data,
    onMutate: (status) => {
      const previousUser = useSessionStore.getState().user;
      if (previousUser) {
        const pauseStartedAt = status === "lunch" || status === "break"
          ? previousUser.availability_status === status && previousUser.pause_started_at
            ? previousUser.pause_started_at
            : new Date().toISOString()
          : null;
        setUser({ ...previousUser, availability_status: status, pause_started_at: pauseStartedAt });
      }
      return { previousUser };
    },
    onSuccess: (result) => {
      const currentUser = useSessionStore.getState().user;
      if (currentUser) setUser({ ...currentUser, availability_status: result.status, pause_started_at: result.pause_started_at });
    },
    onError: (error, _status, context) => {
      if (context?.previousUser) setUser(context.previousUser as AgentUser);
      setNotice(error instanceof Error ? error.message : "No se pudo cambiar el estado.");
    },
  });
  const close = useMutation({
    mutationFn: async () => api.post(`/conversations/${encodeURIComponent(active?.conversation_id ?? "")}/close`),
    onSuccess: () => { queryClient.setQueryData(["agent-active"], null); queryClient.invalidateQueries({ queryKey: ["conversations"] }); setNotice("Conversación finalizada."); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "No se pudo finalizar la conversación."),
  });
  const reject = useMutation({
    mutationFn: async () => api.post(`/conversations/${encodeURIComponent(active?.conversation_id ?? "")}/reject`),
    onSuccess: () => { queryClient.setQueryData(["agent-active"], null); setNotice("La solicitud volvió a la cola."); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "No se pudo devolver la solicitud a la cola."),
  });
  const transfer = useMutation({
    mutationFn: async (agentId: string) => api.post(`/conversations/${encodeURIComponent(active?.conversation_id ?? "")}/transfer`, { target_agent_id: agentId }),
    onSuccess: () => { queryClient.setQueryData(["agent-active"], null); setTransferAgentId(""); setNotice("Conversación transferida correctamente."); },
    onError: (error) => setNotice(error instanceof Error ? error.message : "No se pudo transferir la conversación."),
  });

  return <div className="mx-auto max-w-[1480px]">
    <PageHeading eyebrow="Espacio de trabajo" title={`Hola, ${user?.full_name.split(" ")[0] ?? "equipo"}.`} description={`${user?.department_name ?? "Tu departamento"} · Gestiona tus conversaciones privadas.`} action={<Button variant="secondary" size="sm" onClick={() => { void activeQuery.refetch(); }}><RefreshCw size={14} />Actualizar</Button>} />
    <Card className="mb-6 flex flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-5">
      <div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-md bg-[#edf4ed] text-forest"><Headset size={18} /></span><div><p className="text-sm font-bold">Tu disponibilidad</p><p className="text-[11px] text-slate-500">Las nuevas solicitudes se asignan según este estado.</p></div></div>
      <div className="flex flex-wrap gap-1 rounded-md bg-[#f3f5f2] p-1" role="group" aria-label="Cambiar disponibilidad">{(["available", "busy", "away", "lunch", "break"] as const).map((status) => <button key={status} type="button" disabled={availability.isPending} onClick={() => availability.mutate(status)} aria-pressed={user?.availability_status === status} className={`h-8 rounded px-3 text-xs font-semibold transition ${user?.availability_status === status ? "bg-white text-forest shadow-sm" : "text-slate-500 hover:text-ink"}`}>{availabilityLabel(status)}</button>)}</div>
    </Card>

    {notice && <div role="status" className="mb-4 flex items-center justify-between rounded-md border border-[#dce8dd] bg-[#edf4ed] px-4 py-3 text-xs text-[#385945]"><span>{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="Cerrar aviso">×</button></div>}
    <div className="grid items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
      <div className="grid gap-5">
        <Card className="overflow-hidden">
          <CardHeading><div><h2 className="text-sm font-bold">Conversación activa</h2><p className="mt-0.5 text-[11px] text-slate-500">Asignadas a tu bandeja</p></div><Badge tone={active ? "green" : "neutral"}>{active ? "1 activa" : "0 activas"}</Badge></CardHeading>
          {active ? <button type="button" className="flex w-full items-center gap-3 p-4 text-left hover:bg-[#fafbf9]"><Avatar name={active.requester_name} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{active.requester_name}</span><span className="mt-1 block truncate text-xs text-slate-500">{active.reason}</span><span className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-400"><span className="size-1.5 rounded-full bg-emerald-500" />{active.department_name}</span></span><span className="size-2 rounded-full bg-forest" /></button> : <div className="px-5 py-8 text-center"><span className="mx-auto mb-2 grid size-10 place-items-center rounded-full bg-[#f3f5f2] text-slate-400"><MessageSquareText size={18} /></span><p className="text-xs font-semibold text-slate-600">Tu bandeja está despejada</p><p className="mt-1 text-[11px] leading-5 text-slate-400">Las conversaciones asignadas aparecerán aquí.</p></div>}
        </Card>
        <Card className="overflow-hidden">
          <CardHeading><div><h2 className="text-sm font-bold">Cola de espera</h2><p className="mt-0.5 text-[11px] text-slate-500">Solicitudes en el departamento</p></div><Clock3 size={16} className="text-slate-400" /></CardHeading>
          <div className="px-5 py-5"><p className="text-xs leading-5 text-slate-500">Las solicitudes pendientes se asignan automáticamente cuando un agente está disponible.</p><div className="mt-4 flex items-center justify-between rounded-md bg-[#f5f7f4] px-3 py-3 text-xs"><span className="text-slate-500">Agentes disponibles</span><span className="font-bold text-forest">{availabilityLabel(user?.availability_status)}</span></div></div>
        </Card>
      </div>

      <Card className="min-h-[620px] overflow-hidden">
        {active ? <>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-white px-4 py-3 sm:px-5">
            <div className="flex items-center gap-2 text-xs text-slate-500"><span className="font-semibold text-ink">Atendiendo a {active.requester_name}</span><span>·</span><span>{active.department_name}</span></div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="transfer-agent">Transferir conversación</label>
              <select id="transfer-agent" value={transferAgentId} onChange={(event) => setTransferAgentId(event.target.value)} className="h-8 max-w-40 rounded-md border border-line bg-white px-2 text-xs outline-none focus:border-forest"><option value="">Transferir a…</option>{transferAgents.data?.map((agent) => <option key={agent.id} value={agent.id}>{agent.full_name}</option>)}</select>
              <Button size="sm" variant="secondary" disabled={transfer.isPending || !transferAgentId} onClick={() => transfer.mutate(transferAgentId)}><UsersRound size={13} />Transferir</Button>
              <Button size="sm" variant="ghost" disabled={reject.isPending} onClick={() => reject.mutate()} title="Devolver esta solicitud a la cola"><UserRoundX size={13} />Rechazar</Button>
              <Button size="sm" variant="danger" disabled={close.isPending} onClick={() => close.mutate()}><Check size={13} />Resolver</Button>
            </div>
          </div>
          <ConversationPage role="agent" conversationId={active.conversation_id} participantToken={token} ownName={user?.full_name} peerName={active.requester_name} department={active.department_name} reason={active.reason} onClose={() => close.mutate()} />
        </> : <div className="grid min-h-[620px] place-content-center px-6 text-center">
          {activeQuery.isLoading ? <LoaderCircle size={22} className="mx-auto animate-spin text-forest" /> : <><span className="mx-auto mb-4 grid size-14 place-items-center rounded-xl bg-[#edf4ed] text-forest"><CirclePause size={22} /></span><h2 className="font-display text-base font-bold">Esperando una conversación</h2><p className="mx-auto mt-2 max-w-sm text-xs leading-5 text-slate-500">Mantén tu disponibilidad activa. Te avisaremos en cuanto llegue una nueva solicitud.</p><div className="mt-5 inline-flex items-center justify-center gap-2 text-[11px] text-slate-400"><span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />Canal de asignaciones activo</div></>}
        </div>}
      </Card>
    </div>
  </div>;
}

function availabilityLabel(status?: Availability) {
  if (status === "available") return "Disponible";
  if (status === "busy") return "Ocupado";
  if (status === "lunch") return "Almuerzo";
  if (status === "break") return "Descanso";
  return "Ausente";
}