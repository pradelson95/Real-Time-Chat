import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { CheckCheck, Clock3, Paperclip, Send, ShieldCheck, Star, X } from "lucide-react";
import { Avatar, Badge, Button, Card } from "../components/ui";
import { useConversationSocket, type SocketEvent } from "../hooks/useConversationSocket";
import { routes } from "../routes/paths";
import { publicApi } from "../services/api";
import type { ConversationRequestResponse } from "../types";

interface RequestState extends ConversationRequestResponse {
  full_name: string;
  department: string;
  reason: string;
  agentName?: string;
}

interface Props {
  role?: "agent" | "requester";
  conversationId?: string;
  participantToken?: string | null;
  ownName?: string;
  peerName?: string;
  department?: string;
  reason?: string;
  actions?: ReactNode;
  onClose?: () => void;
}

function safeDate(value?: string) {
  const date = value ? new Date(value) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

export default function ConversationPage(props: Props) {
  const location = useLocation();
  const navigate = useNavigate();
  const routeState = location.state as RequestState | null;
  const role = props.role ?? "requester";
  const [conversationId, setConversationId] = useState(props.conversationId ?? routeState?.conversation_id ?? null);
  const [queueId, setQueueId] = useState(routeState?.queue_request_id ?? null);
  const [agentName, setAgentName] = useState(routeState?.agentName ?? "Buscando agente");
  const [message, setMessage] = useState("");
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ownName = props.ownName ?? routeState?.full_name ?? "Solicitante";
  const participantToken = props.participantToken ?? routeState?.participant_token ?? null;
  const peerName = props.peerName ?? agentName;
  const activeName = role === "agent" ? (props.peerName ?? "Solicitante") : peerName;
  const department = props.department ?? routeState?.department ?? "";
  const onAssigned = useCallback((event: SocketEvent) => {
    if (event.conversation_id) {
      setAgentName(event.agent?.full_name ?? "Agente asignado");
      setConversationId(event.conversation_id);
      setQueueId(null);
    }
  }, []);
  const socket = useConversationSocket({
    conversationId,
    queueId,
    token: participantToken,
    role,
    onAssigned: role === "requester" ? onAssigned : undefined,
  });
  const feedback = useMutation({
    mutationFn: async () => {
      if (!conversationId || !participantToken) throw new Error("No se pudo identificar la conversación.");
      return publicApi.post(`/conversations/${encodeURIComponent(conversationId)}/feedback`, {
        rating,
        comment,
      }, { headers: { "X-Participant-Token": participantToken } });
    },
  });

  useEffect(() => {
    if (props.conversationId && props.conversationId !== conversationId) {
      setConversationId(props.conversationId);
      setQueueId(null);
    }
  }, [conversationId, props.conversationId]);

  useEffect(() => {
    if (role === "requester" && (!participantToken || (!conversationId && !queueId))) navigate(routes.home, { replace: true });
  }, [conversationId, navigate, participantToken, queueId, role]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [socket.messages, socket.typing]);
  useEffect(() => () => { if (typingTimer.current) clearTimeout(typingTimer.current); }, []);

  if (role === "requester" && !participantToken) return null;

  if (role === "requester" && socket.closed) {
    return <div className="mx-auto grid min-h-[calc(100vh-180px)] max-w-xl place-items-center">
      <Card className="w-full p-6 sm:p-8">
        {feedback.isSuccess ? <div className="py-5 text-center"><span className="mx-auto grid size-12 place-items-center rounded-full bg-[#edf4ed] text-forest"><CheckCheck size={22} /></span><h1 className="mt-4 font-display text-xl font-bold">¡Gracias por tu opinión!</h1><p className="mt-2 text-sm text-slate-500">Tu respuesta nos ayuda a mejorar la atención.</p><Button type="button" className="mt-6" onClick={() => navigate(routes.home)}>Finalizar</Button></div> : <>
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-forest">Encuesta de satisfacción</p>
          <h1 className="mt-2 font-display text-2xl font-bold">¿Cómo fue tu atención?</h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">Califica la conversación con {agentName === "Buscando agente" ? "el agente" : agentName}. Tu comentario es opcional.</p>
          <form className="mt-6 grid gap-5" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); feedback.mutate(); }}>
            <fieldset>
              <legend className="mb-2 text-xs font-semibold text-slate-700">Tu calificación</legend>
              <div className="flex gap-2" role="group" aria-label="Calificación de 1 a 5 estrellas">{[1, 2, 3, 4, 5].map((value) => <button key={value} type="button" onClick={() => setRating(value)} aria-label={`${value} ${value === 1 ? "estrella" : "estrellas"}`} aria-pressed={rating === value} className="rounded p-1 text-amber-500 transition hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest">{<Star size={32} fill={rating >= value ? "currentColor" : "none"} />}</button>)}</div>
              {rating > 0 && <p className="mt-1 text-xs text-slate-500">{rating <= 2 ? "Lamentamos que tu experiencia no haya sido buena." : rating === 3 ? "Gracias; seguiremos mejorando." : "¡Nos alegra que hayas tenido una buena experiencia!"}</p>}
            </fieldset>
            <label className="grid gap-1.5"><span className="text-xs font-semibold text-slate-700">Comentario <span className="font-normal text-slate-400">(opcional)</span></span><textarea value={comment} onChange={(event) => setComment(event.target.value)} rows={4} maxLength={1000} placeholder="Cuéntanos cómo podemos mejorar…" className="resize-y rounded-md border border-line bg-white px-3 py-2.5 text-sm leading-6 outline-none focus:border-forest focus:ring-2 focus:ring-forest/10" /><span className="text-right text-[10px] text-slate-400">{comment.length}/1000</span></label>
            {feedback.error && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2.5 text-xs text-rose-700">{feedback.error instanceof Error ? feedback.error.message : "No se pudo enviar la encuesta."}</p>}
            <div className="flex flex-wrap items-center justify-between gap-3"><button type="button" onClick={() => navigate(routes.home)} className="text-xs font-semibold text-slate-500 hover:text-ink">Ahora no</button><Button type="submit" disabled={rating === 0 || feedback.isPending}>{feedback.isPending ? "Enviando…" : "Enviar opinión"}</Button></div>
          </form>
        </>}
      </Card>
    </div>;
  }

  function closeConversation() {
    if (props.onClose) {
      props.onClose();
      return;
    }
    socket.sendControl(queueId ? "cancel_queue" : "close_conversation");
    navigate(routes.home);
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (socket.sendMessage(message, ownName)) setMessage("");
  }

  function handleMessageKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  function handleTyping(value: string) {
    setMessage(value);
    socket.sendTyping(Boolean(value.trim()));
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => socket.sendTyping(false), 1200);
  }

  const conversationNotice = socket.notice;
  return <div className="mx-auto flex min-h-[calc(100vh-126px)] max-w-[1140px] flex-col overflow-hidden rounded-lg border border-line bg-white shadow-panel">
    <header className="flex min-h-[76px] items-center justify-between gap-3 border-b border-line px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-3"><div className="relative"><Avatar name={activeName} className="size-11 bg-[#e1ede3]" /><span className={`absolute bottom-0 right-0 size-3 rounded-full border-2 border-white ${socket.online ? "bg-emerald-500" : "bg-slate-300"}`} /></div><div className="min-w-0"><h1 className="truncate text-sm font-bold">{activeName}</h1><p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500"><span className={socket.online ? "text-emerald-700" : "text-slate-500"}>{socket.online ? "En línea" : queueId ? "Buscando equipo" : "Desconectado"}</span><span className="text-slate-300">·</span><span>{department}</span></p></div></div>
      <div className="flex items-center gap-2">{props.actions}<Badge tone={socket.connected ? "green" : queueId ? "amber" : "neutral"}><span className={`size-1.5 rounded-full ${socket.connected ? "bg-emerald-500" : queueId ? "bg-amber-500" : "bg-slate-400"}`} />{socket.connection}</Badge><button type="button" onClick={closeConversation} aria-label="Cerrar conversación" title={role === "agent" ? "Finalizar conversación" : "Cerrar conversación"} className="grid size-9 place-items-center rounded-md border border-line text-slate-500 hover:bg-rose-50 hover:text-rose-700"><X size={16} /></button></div>
    </header>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-[#fbfcfa] px-4 py-2.5 text-xs text-slate-500 sm:px-6"><span className="inline-flex items-center gap-2"><ShieldCheck size={14} className="text-forest" />Conversación privada</span>{queueId && <span className="inline-flex items-center gap-1.5 font-semibold text-amber-800"><Clock3 size={14} />Posición en cola: {socket.queuePosition}</span>}{props.reason && <span className="hidden max-w-[45%] truncate sm:block">Motivo: {props.reason}</span>}{socket.unread > 0 && <Badge tone="blue">{socket.unread} sin leer</Badge>}</div>
    <div ref={listRef} className="flex-1 space-y-5 overflow-y-auto bg-[radial-gradient(#dfe7df_0.6px,transparent_0.6px)] bg-[size:18px_18px] px-4 py-6 sm:px-8" role="log" aria-live="polite">
      {queueId && <div className="mx-auto max-w-sm rounded-lg border border-amber-200 bg-amber-50 px-4 py-4 text-center text-xs leading-5 text-amber-900"><Clock3 size={16} className="mx-auto mb-2" />Tu solicitud está en espera. Te conectaremos con un agente en cuanto esté disponible.</div>}
      {conversationNotice && <p className="mx-auto max-w-md rounded-full bg-white/90 px-4 py-2 text-center text-[11px] text-slate-500 shadow-sm">{conversationNotice}</p>}
      {socket.messages.map((item, index) => {
        const date = safeDate(item.created_at);
        const previousDate = index > 0 ? safeDate(socket.messages[index - 1].created_at).toDateString() : "";
        const own = item.sender_role === role;
        return <div key={item.client_message_id ?? item.id ?? `${date.getTime()}-${index}`}>
          {date.toDateString() !== previousDate && <div className="my-4 flex items-center gap-3 text-[10px] font-semibold text-slate-400"><span className="h-px flex-1 bg-line" />{date.toLocaleDateString("es", { day: "numeric", month: "long" })}<span className="h-px flex-1 bg-line" /></div>}
          <article className={`flex ${own ? "justify-end" : "justify-start"}`}><div className={`max-w-[min(78%,520px)] rounded-lg px-4 py-3 shadow-sm ${own ? "rounded-br-sm bg-forest text-white" : "rounded-bl-sm border border-line bg-white text-ink"}`}><p className="whitespace-pre-wrap break-words text-sm leading-6">{item.content}</p><div className={`mt-1.5 flex items-center justify-end gap-1 text-[10px] ${own ? "text-white/65" : "text-slate-400"}`}><time>{date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>{own && <CheckCheck size={12} className={item.is_read ? "text-[#c5e6d0]" : "opacity-60"} />}</div></div></article>
        </div>;
      })}
      {socket.typing && <div className="flex items-center gap-2 text-xs text-slate-500"><span className="flex gap-1"><i className="size-1.5 animate-bounce rounded-full bg-slate-400" /><i className="size-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:100ms]" /><i className="size-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:200ms]" /></span>{activeName} está escribiendo</div>}
      {!socket.messages.length && !queueId && <div className="grid min-h-[240px] place-content-center text-center"><span className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-[#edf4ed] text-forest"><ShieldCheck size={20} /></span><p className="text-sm font-semibold">Conexión privada lista</p><p className="mt-1 text-xs text-slate-500">Escribe un mensaje para iniciar la conversación.</p></div>}
    </div>
    <div className="border-t border-line bg-white p-3 sm:px-5 sm:py-4">
      {!socket.connected && !queueId && <div className="mb-2 flex items-center justify-between text-[11px] text-slate-500"><span>{socket.connection}</span><button type="button" onClick={socket.reconnect} className="font-semibold text-forest hover:underline">Reconectar</button></div>}
      <form onSubmit={sendMessage} className="flex items-end gap-2 rounded-lg border border-line bg-[#fafbf9] p-2 focus-within:border-forest/50 focus-within:ring-2 focus-within:ring-forest/10">
        <button type="button" disabled aria-label="Adjuntos no disponibles para mensajes de texto" title="Los adjuntos no están habilitados por la API actual" className="grid size-9 shrink-0 place-items-center rounded-md text-slate-300"><Paperclip size={17} /></button>
        <textarea value={message} onChange={(event) => handleTyping(event.target.value)} onKeyDown={handleMessageKey} disabled={!socket.connected} rows={1} maxLength={4000} placeholder={socket.connected ? "Escribe tu mensaje…" : "Espera a que se conecte el agente…"} className="max-h-28 min-h-9 flex-1 resize-none bg-transparent py-2 text-sm outline-none placeholder:text-slate-400 disabled:cursor-not-allowed" />
        <Button type="submit" size="icon" disabled={!socket.connected || !message.trim()} aria-label="Enviar mensaje" title="Enviar mensaje"><Send size={16} /></Button>
      </form>
      <p className="mt-2 flex items-center justify-between px-1 text-[10px] text-slate-400"><span>Pulsa Enter para enviar · Shift + Enter para nueva línea</span><span>{message.length}/4000</span></p>
    </div>
  </div>;
}
