import { useCallback, useEffect, useRef, useState } from "react";
import { websocketUrl } from "../services/api";
import type { ChatMessage } from "../types";

export interface SocketEvent {
  type: string;
  content?: string;
  sender_role?: string;
  sender_name?: string;
  client_message_id?: string;
  created_at?: string;
  messages?: ChatMessage[];
  unread_count?: number;
  peer_online?: boolean;
  role?: string;
  online?: boolean;
  is_typing?: boolean;
  queue_position?: number;
  conversation_id?: string;
  agent?: { full_name: string };
  message?: string;
  reader_role?: string;
  conversation_closed?: boolean;
}

interface Options {
  conversationId: string | null;
  queueId?: string | null;
  token: string | null;
  role: "agent" | "requester";
  onAssigned?: (event: SocketEvent) => void;
}

export function useConversationSocket({ conversationId, queueId = null, token, role, onAssigned }: Options) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [connection, setConnection] = useState("Desconectado");
  const [connected, setConnected] = useState(false);
  const [online, setOnline] = useState(false);
  const [typing, setTyping] = useState(false);
  const [unread, setUnread] = useState(0);
  const [notice, setNotice] = useState("");
  const [closed, setClosed] = useState(false);
  const [queuePosition, setQueuePosition] = useState(1);
  const [revision, setRevision] = useState(0);
  const socketRef = useRef<WebSocket | null>(null);
  const assignmentHandler = useRef(onAssigned);
  assignmentHandler.current = onAssigned;
  const retryCount = useRef(0);
  const closedRef = useRef(false);
  const processedMessageIds = useRef(new Set<string>());

  const playIncomingSound = useCallback((senderRole: string) => {
    if (!conversationId) return;
    const audio = new Audio(senderRole === "requester" ? "/audios/call.mp3" : "/audios/message.mp3");
    void audio.play().catch(() => undefined);
  }, [conversationId]);

  useEffect(() => {
    setMessages([]);
    setUnread(0);
    setClosed(false);
    closedRef.current = false;
    processedMessageIds.current.clear();
  }, [conversationId, queueId]);

  useEffect(() => {
    if (!token || (!conversationId && !queueId)) return;
    const isQueue = Boolean(queueId);
    const path = isQueue ? `/ws/queue/${encodeURIComponent(queueId ?? "")}` : `/ws/conversations/${encodeURIComponent(conversationId ?? "")}`;
    let socket: WebSocket;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      socket = new WebSocket(websocketUrl(path));
    } catch {
      setConnection("No se pudo abrir la conexión");
      return;
    }
    socketRef.current = socket;
    setConnection(isQueue ? "Conectando con la cola…" : "Conectando…");
    setConnected(false);
    socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "authenticate", token })));
    socket.addEventListener("message", (raw) => {
      let event: SocketEvent;
      try { event = JSON.parse(String(raw.data)) as SocketEvent; } catch { return; }
      if (event.type === "authenticated") {
        retryCount.current = 0;
        setConnected(!isQueue);
        setConnection(isQueue ? "En lista de espera" : "Conectado de forma segura");
        setOnline(Boolean(event.peer_online));
        if (event.messages) setMessages(event.messages);
        setUnread(event.unread_count ?? 0);
        if (event.conversation_closed) {
          closedRef.current = true;
          setClosed(true);
        }
        if (!isQueue && event.unread_count) socket.send(JSON.stringify({ type: "read" }));
      }
      if (event.type === "queued") {
        setQueuePosition(event.queue_position ?? 1);
        setConnection("En lista de espera");
      }
      if (event.type === "conversation_assigned") assignmentHandler.current?.(event);
      if (event.type === "message") {
        const message: ChatMessage = { content: event.content ?? "", sender_role: event.sender_role as ChatMessage["sender_role"], sender_name: event.sender_name, client_message_id: event.client_message_id, created_at: event.created_at };
        const duplicateKey = message.client_message_id ?? `${message.created_at}-${message.content}-${message.sender_role}`;
        if (message.client_message_id && processedMessageIds.current.has(duplicateKey)) {
          return;
        }
        if (message.client_message_id) processedMessageIds.current.add(duplicateKey);
        setMessages((current) => {
          const existing = message.client_message_id ? current.findIndex((item) => item.client_message_id === message.client_message_id) : -1;
          if (existing < 0) return [...current, message];
          return current.map((item, index) => index === existing ? { ...item, ...message } : item);
        });
        if (event.sender_role !== role) {
          setUnread((count) => count + 1);
          playIncomingSound(event.sender_role ?? "");
          if (!document.hidden) socket.send(JSON.stringify({ type: "read" }));
        }
      }
      if (event.type === "presence" && event.role !== role) setOnline(Boolean(event.online));
      if (event.type === "typing" && event.sender_role !== role) setTyping(Boolean(event.is_typing));
      if (event.type === "read_receipt" && event.reader_role !== role) setMessages((current) => current.map((message) => message.sender_role === role ? { ...message, is_read: true } : message));
      if (event.type === "system") setNotice(event.content ?? "Se actualizó el estado de la conversación.");
      if (event.type === "conversation_closed" || event.type === "queue_closed") {
        setConnected(false);
        setConnection("Conversación cerrada");
        setNotice(event.content ?? "La conversación se ha cerrado.");
        if (event.type === "conversation_closed") {
          closedRef.current = true;
          setClosed(true);
        }
      }
      if (event.type === "error") setNotice(event.message ?? "No se pudo completar la acción.");
    });
    socket.addEventListener("error", () => {
      if (socketRef.current === socket) { setConnection("Problema de conexión"); setConnected(false); }
    });
    socket.addEventListener("close", () => {
      if (socketRef.current !== socket) return;
      setConnected(false);
      if (!closedRef.current && !isQueue && conversationId && retryCount.current < 8) {
        const delay = Math.min(1000 * 2 ** retryCount.current, 30_000);
        retryCount.current += 1;
        setConnection(`Reconectando en ${Math.ceil(delay / 1000)} s…`);
        retryTimer = setTimeout(() => setRevision((value) => value + 1), delay);
      }
    });
    return () => {
      if (retryTimer) clearTimeout(retryTimer);
      if (socketRef.current === socket) socketRef.current = null;
      socket.close(1000, "Cambio de conversación");
    };
  }, [conversationId, queueId, token, role, revision, playIncomingSound]);

  const sendMessage = useCallback((content: string, senderName: string) => {
    const socket = socketRef.current;
    if (!content.trim() || socket?.readyState !== WebSocket.OPEN) return false;
    const clientMessageId = crypto.randomUUID();
    setMessages((current) => [...current, { content: content.trim(), client_message_id: clientMessageId, created_at: new Date().toISOString(), sender_role: role, sender_name: senderName }]);
    socket.send(JSON.stringify({ type: "message", content: content.trim(), client_message_id: clientMessageId }));
    socket.send(JSON.stringify({ type: "typing", is_typing: false }));
    setUnread(0);
    return true;
  }, [role]);

  const sendTyping = useCallback((isTyping: boolean) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: "typing", is_typing: isTyping }));
  }, []);

  const sendControl = useCallback((type: string) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type }));
  }, []);

  const reconnect = useCallback(() => {
    retryCount.current = 0;
    setRevision((value) => value + 1);
  }, []);

  return { messages, connection, connected, online, typing, unread, queuePosition, notice, closed, sendMessage, sendTyping, sendControl, reconnect };
}