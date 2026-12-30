import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, Send } from "lucide-react";
import { api, websocketUrl } from "../services/api";
import { useSessionStore } from "../stores/session";
import { Avatar, Badge, Button, Card, CardHeading, PageHeading } from "../components/ui";

interface Employee {
  id: string;
  full_name: string;
  email: string;
  department: string;
  role: "agent" | "admin";
  availability_status: string;
}

interface DirectMessage {
  id?: string;
  sender_id: string;
  sender_name: string;
  content: string;
  created_at: string;
  client_message_id?: string | null;
}

interface DirectConversation {
  conversation_id: string;
  peer: Employee;
  latest_message: string | null;
  updated_at: string;
  unread_count: number;
}

export default function InboxPage() {
  const user = useSessionStore((state) => state.user);
  const token = useSessionStore((state) => state.token);
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [draft, setDraft] = useState("");
  const socketRef = useRef<WebSocket | null>(null);
  const processedDirectIds = useRef(new Set<string>());

  const directory = useQuery({
    queryKey: ["employee-directory"],
    queryFn: async () => (await api.get<Employee[]>("/users/directory")).data,
  });
  const recent = useQuery({
    queryKey: ["direct-conversations"],
    queryFn: async () => (await api.get<DirectConversation[]>("/conversations/direct")).data,
  });

  const startConversation = useMutation({
    mutationFn: async (targetId: string) => (await api.post<{ conversation_id: string; peer: Employee }>(`/conversations/direct/${targetId}`)).data,
    onSuccess: (data) => {
      setConversationId(data.conversation_id);
      setSelectedId(data.peer.id);
      void recent.refetch();
    },
  });

  useEffect(() => {
    if (!conversationId || !token) return;
    processedDirectIds.current.clear();
    const socket = new WebSocket(websocketUrl(`/ws/direct/${conversationId}`));
    socketRef.current = socket;
    socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "authenticate", token })));
    socket.addEventListener("message", (raw) => {
      let event: { type: string; messages?: DirectMessage[]; content?: string; sender_id?: string; sender_name?: string; created_at?: string; client_message_id?: string };
      try { event = JSON.parse(String(raw.data)); } catch { return; }
      if (event.type === "authenticated" && event.messages) setMessages(event.messages);
      if (event.type === "message") {
        const key = event.client_message_id ?? `${event.created_at}-${event.sender_id}-${event.content}`;
        if (processedDirectIds.current.has(key)) return;
        processedDirectIds.current.add(key);
        setMessages((current) => {
          if (event.client_message_id && current.some((item) => item.client_message_id === event.client_message_id)) return current;
          return [...current, {
            sender_id: event.sender_id ?? "",
            sender_name: event.sender_name ?? "Empleado",
            content: event.content ?? "",
            created_at: event.created_at ?? new Date().toISOString(),
            client_message_id: event.client_message_id,
          }];
        });
        if (event.sender_id && event.sender_id !== user?.id) {
          const audio = new Audio("/audios/message.mp3");
          void audio.play().catch(() => undefined);
          window.dispatchEvent(new CustomEvent("direct-internal-message", {
            detail: {
              conversationId,
              sender: event.sender_name ?? "Empleado",
              content: event.content ?? "",
            },
          }));
          void api.post(`/conversations/direct/${conversationId}/read`);
          void recent.refetch();
        }
        void recent.refetch();
      }
    });
    return () => {
      socket.close(1000, "Cambio de conversación");
      socketRef.current = null;
    };
  }, [conversationId, queryClient, token]);

  useEffect(() => {
    if (!conversationId) return;
    localStorage.setItem("active-direct-conversation", conversationId);
    void api.post(`/conversations/direct/${conversationId}/read`).finally(() => window.dispatchEvent(new Event("direct-chat-read")));
    void api.get<DirectMessage[]>(`/conversations/direct/${conversationId}/messages`).then(({ data }) => setMessages(data));
    void recent.refetch();
    return () => localStorage.removeItem("active-direct-conversation");
  }, [conversationId]);

  useEffect(() => {
    const requestedConversationId = localStorage.getItem("open-direct-conversation");
    if (!requestedConversationId || !recent.data) return;
    const match = recent.data.find((item) => item.conversation_id === requestedConversationId);
    if (match) {
      setConversationId(match.conversation_id);
      setSelectedId(match.peer.id);
      localStorage.removeItem("open-direct-conversation");
    }
  }, [recent.data]);

  function openRecent(item: DirectConversation) {
    setConversationId(item.conversation_id);
    setSelectedId(item.peer.id);
  }

  function sendMessage(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || socketRef.current?.readyState !== WebSocket.OPEN) return;
    const clientMessageId = crypto.randomUUID();
    socketRef.current.send(JSON.stringify({ type: "message", content: draft.trim(), client_message_id: clientMessageId }));
    setMessages((current) => [...current, {
      sender_id: user?.id ?? "",
      sender_name: user?.full_name ?? "Empleado",
      content: draft.trim(),
      created_at: new Date().toISOString(),
      client_message_id: clientMessageId,
    }]);
    setDraft("");
  }

  const normalizedSearch = search.trim().toLowerCase();
  const employees = (directory.data ?? []).filter((employee) =>
    `${employee.full_name} ${employee.email} ${employee.department}`.toLowerCase().includes(normalizedSearch)
  );
  const selectedEmployee = employees.find((employee) => employee.id === selectedId) ?? recent.data?.find((item) => item.peer.id === selectedId)?.peer;

  return <div className="mx-auto max-w-[1480px]">
    <PageHeading eyebrow="Comunicación interna" title="Bandeja" description="Busca a cualquier empleado de la empresa y conversa con él en tiempo real." />
    <div className="grid min-h-[680px] overflow-hidden rounded-lg border border-line bg-white shadow-panel lg:grid-cols-[330px_minmax(0,1fr)]">
      <aside className="border-b border-line lg:border-b-0 lg:border-r">
        <div className="border-b border-line p-4">
          <label className="flex h-10 items-center gap-2 rounded-md border border-line bg-[#fafbf9] px-3">
            <Search size={15} className="text-slate-400" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar empleado…" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
          </label>
        </div>
        <div className="max-h-[610px] overflow-y-auto">
          {normalizedSearch && <div className="border-b border-line px-4 py-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">{employees.length} empleados encontrados</div>}
          {(normalizedSearch ? employees : directory.data ?? []).map((employee) => {
            const recentItem = recent.data?.find((item) => item.peer.id === employee.id);
            return <button key={employee.id} type="button" onClick={() => recentItem ? openRecent(recentItem) : startConversation.mutate(employee.id)} className={`flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-[#fafbf9] ${selectedId === employee.id ? "bg-[#edf4ed]" : ""}`}>
              <Avatar name={employee.full_name} className="size-10" />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{employee.full_name}</span><span className="mt-1 block truncate text-[11px] text-slate-500">{employee.department} · {employee.role === "admin" ? "Administrador" : "Agente"}</span>{recentItem?.latest_message && <span className="mt-1 block truncate text-[11px] text-slate-400">{recentItem.latest_message}</span>}</span>
              {!!recentItem?.unread_count && <span className="grid size-5 shrink-0 place-items-center rounded-full bg-rose-600 text-[10px] font-bold text-white">{recentItem.unread_count > 99 ? "99+" : recentItem.unread_count}</span>}
              <span className={`size-2 rounded-full ${employee.availability_status === "available" ? "bg-emerald-500" : "bg-slate-300"}`} />
            </button>;
          })}
          {!normalizedSearch && recent.isLoading && <p className="px-4 py-8 text-center text-xs text-slate-400">Cargando conversaciones…</p>}
          {normalizedSearch && !employees.length && <p className="px-4 py-8 text-center text-xs text-slate-400">No se encontraron empleados.</p>}
        </div>
      </aside>
      <section className="flex min-h-[540px] flex-col">
        {conversationId && selectedEmployee ? <>
          <CardHeading><div className="flex items-center gap-3"><Avatar name={selectedEmployee.full_name} className="size-9" /><div><h2 className="text-sm font-bold">{selectedEmployee.full_name}</h2><p className="mt-0.5 text-[11px] text-slate-500">{selectedEmployee.department}</p></div></div><Badge tone="green">Chat interno</Badge></CardHeading>
          <div className="flex-1 space-y-3 overflow-y-auto bg-[#fafbf9] p-5">
            {messages.map((message, index) => {
              const mine = message.sender_id === user?.id;
              return <div key={message.id ?? message.client_message_id ?? index} className={`flex ${mine ? "justify-end" : "justify-start"}`}><div className={`max-w-[75%] rounded-lg px-4 py-3 ${mine ? "bg-forest text-white" : "border border-line bg-white text-ink"}`}><p className="text-sm leading-6">{message.content}</p><time className="mt-1 block text-right text-[10px] opacity-60">{new Date(message.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></div></div>;
            })}
            {!messages.length && <p className="py-16 text-center text-xs text-slate-400">Inicia la conversación enviando un mensaje.</p>}
          </div>
          <form onSubmit={sendMessage} className="flex gap-2 border-t border-line p-4"><input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Escribe un mensaje…" className="h-10 flex-1 rounded-md border border-line px-3 text-sm outline-none focus:border-forest" /><Button type="submit" size="icon" disabled={!draft.trim()} aria-label="Enviar"><Send size={16} /></Button></form>
        </> : <Card className="m-6 grid min-h-[500px] place-items-center border-0 shadow-none"><div className="text-center"><Search size={24} className="mx-auto text-slate-300" /><h2 className="mt-3 font-display text-base font-bold">Selecciona un empleado</h2><p className="mt-2 text-xs text-slate-500">Usa la búsqueda para encontrar a cualquier persona de la empresa.</p></div></Card>}
      </section>
    </div>
  </div>;
}
