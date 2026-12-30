import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Activity, BellRing, ChevronDown, ClipboardCheck, FileBarChart, Headset, LayoutDashboard, LogIn, LogOut, Menu, MessageCircle, MessagesSquare, ShieldCheck, UsersRound, X } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { AgentUser } from "../types";
import { routes } from "../routes/paths";
import { Avatar, cn } from "./ui";
import OverduePauseNotifications from "./OverduePauseNotifications";
import { api, websocketUrl } from "../services/api";
import { useSessionStore } from "../stores/session";

interface AppShellProps {
  user: AgentUser | null;
  onLogin: () => void;
  onLogout: () => void;
}

export default function AppShell({ user, onLogin, onLogout }: AppShellProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [directToast, setDirectToast] = useState<{ conversationId: string; sender: string; content: string } | null>(null);
  const [directUnreadOverride, setDirectUnreadOverride] = useState(0);
  const lastDirectEvent = useRef<{ key: string; at: number } | null>(null);
  const previousUnreadCounts = useRef<Record<string, number>>({});
  const unreadBaselineReady = useRef(false);
  const location = useLocation();
  const navigate = useNavigate();
  const token = useSessionStore((state) => state.token);
  const directConversations = useQuery({
    queryKey: ["direct-conversations-shell", user?.id],
    queryFn: async () => (await api.get<{ conversation_id: string; unread_count: number; latest_message: string | null; latest_sender_name: string | null }[]>("/conversations/direct")).data,
    enabled: Boolean(user),
    refetchInterval: 3_000,
  });
  const unreadDirect = (directConversations.data ?? []).reduce((sum, item) => sum + (item.unread_count ?? 0), 0);
  const unreadDirectVisible = Math.max(unreadDirect, directUnreadOverride);

  useEffect(() => {
    if (!directToast) return;
    const timer = window.setTimeout(() => setDirectToast(null), 12000);
    return () => window.clearTimeout(timer);
  }, [directToast]);

  useEffect(() => {
    const items = directConversations.data;
    if (!items) return;
    if (!unreadBaselineReady.current) {
      for (const item of items) {
        previousUnreadCounts.current[item.conversation_id] = item.unread_count;
      }
      unreadBaselineReady.current = true;
      return;
    }
    for (const item of items) {
      const previous = previousUnreadCounts.current[item.conversation_id] ?? 0;
      if (item.unread_count > previous) {
        showDirectToast(
          item.conversation_id,
          item.latest_sender_name ?? "Empleado",
          item.latest_message ?? "Nuevo mensaje",
        );
      }
      previousUnreadCounts.current[item.conversation_id] = item.unread_count;
    }
  }, [directConversations.data]);

  const showDirectToast = (conversationId: string, sender: string, content: string) => {
    const key = `${conversationId}:${sender}:${content}`;
    const now = Date.now();
    if (lastDirectEvent.current?.key === key && now - lastDirectEvent.current.at < 2000) return;
    lastDirectEvent.current = { key, at: now };
    const activeConversationId = localStorage.getItem("active-direct-conversation");
    if (location.pathname === routes.inbox && activeConversationId === conversationId) return;
    setDirectUnreadOverride((count) => count + 1);
    setDirectToast({ conversationId, sender, content });
  };

  useEffect(() => {
    const resetUnread = () => setDirectUnreadOverride(0);
    window.addEventListener("direct-chat-read", resetUnread);
    return () => window.removeEventListener("direct-chat-read", resetUnread);
  }, []);

  useEffect(() => {
    const handleDirectFallback = (rawEvent: Event) => {
      const customEvent = rawEvent as CustomEvent<{ conversationId: string; sender: string; content: string }>;
      const detail = customEvent.detail;
      if (!detail) return;
      showDirectToast(detail.conversationId, detail.sender, detail.content);
    };
    window.addEventListener("direct-internal-message", handleDirectFallback);
    return () => window.removeEventListener("direct-internal-message", handleDirectFallback);
  }, [location.pathname]);

  useEffect(() => {
    if (!token || !user) return;
    let socket: WebSocket | null = null;
    try {
      socket = new WebSocket(websocketUrl("/ws/agents"));
      socket.addEventListener("open", () => socket?.send(JSON.stringify({ type: "authenticate", token })));
      socket.addEventListener("message", (raw) => {
        let event: { type?: string; conversation_id?: string; sender_name?: string; content?: string };
        try { event = JSON.parse(String(raw.data)); } catch { return; }
        if (event.type !== "direct_message" || !event.conversation_id) return;
        showDirectToast(
          event.conversation_id,
          event.sender_name ?? "Empleado",
          event.content ?? "",
        );
        void directConversations.refetch();
      });
    } catch {
      return;
    }
    return () => socket?.close(1000, "Cambio de sesión");
  }, [location.pathname, token, user?.id]);
  const links = [
    { to: routes.home, label: "Nueva solicitud", icon: MessageCircle, visible: !user },
    { to: routes.workspace, label: "Atención al cliente", icon: MessagesSquare, visible: Boolean(user) },
    { to: routes.inbox, label: "Bandeja", icon: MessagesSquare, visible: Boolean(user) },
    { to: routes.history, label: "Historial", icon: Activity, visible: true },
    { to: routes.admin, label: "Administración", icon: LayoutDashboard, visible: user?.role === "admin" },
    { to: routes.metrics, label: "Métricas", icon: Activity, visible: user?.role === "admin" },
    { to: routes.surveys, label: "Encuestas", icon: ClipboardCheck, visible: user?.role === "admin" },
    { to: routes.audit, label: "Actividad auditada", icon: ShieldCheck, visible: user?.role === "admin" },
    { to: routes.report, label: "Reporte general", icon: FileBarChart, visible: user?.role === "admin" },
    { to: routes.settings, label: "Configuración", icon: BellRing, visible: user?.role === "admin" },
  ].filter((link) => link.visible);

  return <div className="min-h-screen bg-canvas lg:flex">
    <aside className="hidden w-[254px] shrink-0 flex-col bg-sidebar px-4 py-5 text-white lg:flex">
      <NavLink to={routes.home} className="mb-10 flex items-center gap-3 px-2">
        <span className="grid size-9 place-items-center rounded-xl bg-[#d5e9dc] text-forest"><Headset size={19} strokeWidth={2.2} /></span>
        <span><span className="block font-display text-base font-extrabold tracking-tight">conecta<span className="text-[#e6a56c]">.</span></span><span className="block text-[10px] text-white/45">CUSTOMER CARE</span></span>
      </NavLink>
      <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.15em] text-white/35">Espacio de trabajo</p>
      <nav className="grid gap-1" aria-label="Navegación principal">
        {links.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} className={({ isActive }) => cn("flex h-10 items-center gap-3 rounded-md px-3 text-[13px] font-medium text-white/65 transition hover:bg-white/[0.06] hover:text-white", isActive && "bg-white/[0.10] text-white shadow-sm")}>
          <Icon size={17} strokeWidth={1.8} /><span>{label}</span>{to === routes.inbox && unreadDirectVisible > 0 && <span className="ml-auto grid min-w-5 h-5 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{unreadDirectVisible > 99 ? "99+" : unreadDirectVisible}</span>}{to === routes.workspace && user?.availability_status === "busy" && <span className="ml-auto size-1.5 rounded-full bg-[#e6a56c]" />}
        </NavLink>)}
      </nav>
      <div className="mt-auto rounded-lg border border-white/10 bg-white/[0.04] p-3.5">
        <div className="mb-3 flex items-center gap-2.5">
          <span className={cn("size-2 rounded-full", user?.availability_status === "available" ? "bg-emerald-400" : user?.availability_status === "busy" ? "bg-amber-400" : user?.availability_status === "lunch" ? "bg-orange-300" : user?.availability_status === "break" ? "bg-sky-300" : "bg-slate-400")} />
          <span className="text-xs font-semibold">{user ? ({ available: "Disponible", busy: "En atención", away: "Ausente", lunch: "Almorzando", break: "En descanso" }[user.availability_status] || "Conectado") : "Atención privada"}</span>
        </div>
        <p className="text-[11px] leading-5 text-white/45">{user?.department_name ?? "Conecta con el equipo que puede ayudarte."}</p>
      </div>
      {user ? <DropdownMenu.Root>
        <DropdownMenu.Trigger className="mt-4 flex w-full items-center gap-3 rounded-md p-2 text-left hover:bg-white/[0.06]">
          <Avatar name={user.full_name} className="size-9 bg-[#31463c] text-white" />
          <span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold">{user.full_name}</span><span className="block text-[10px] capitalize text-white/45">{user.role === "admin" ? "Administrador" : "Agente"}</span></span><ChevronDown size={15} className="text-white/50" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal><DropdownMenu.Content side="top" align="start" className="z-50 w-[220px] rounded-md border border-line bg-white p-1.5 text-sm shadow-xl">
          <DropdownMenu.Item onSelect={onLogout} className="flex cursor-pointer items-center gap-2 rounded px-2.5 py-2 text-rose-700 outline-none hover:bg-rose-50"><LogOut size={15} />Cerrar sesión</DropdownMenu.Item>
        </DropdownMenu.Content></DropdownMenu.Portal>
      </DropdownMenu.Root> : <button type="button" onClick={onLogin} className="mt-4 flex items-center gap-3 rounded-md border border-white/10 p-3 text-xs font-semibold text-white/75 hover:bg-white/[0.06]"><LogIn size={16} />Acceso del equipo</button>}
    </aside>

    <div className="min-w-0 flex-1">
      <header className="sticky top-0 z-30 flex h-[62px] items-center justify-between border-b border-line bg-white/95 px-4 backdrop-blur sm:px-7 lg:px-9">
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={() => setMenuOpen((open) => !open)} className="grid size-9 place-items-center rounded-md text-slate-600 hover:bg-slate-100 lg:hidden" aria-label={menuOpen ? "Cerrar navegación" : "Abrir navegación"}>{menuOpen ? <X size={19} /> : <Menu size={19} />}</button>
          <span className="font-display text-sm font-bold text-ink lg:hidden">conecta<span className="text-[#dc8a52]">.</span></span>
          <div className="hidden items-center gap-2 text-xs text-slate-400 sm:flex"><span>Conecta</span><span>/</span><span className="font-semibold text-slate-700">Atención privada</span></div>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden items-center gap-1.5 text-xs text-slate-500 sm:flex"><span className="size-1.5 rounded-full bg-emerald-500" />Sistema operativo</span>
          {user && <div className="flex items-center gap-2 border-l border-line pl-3"><Avatar name={user.full_name} className="size-8" /><span className="hidden max-w-32 truncate text-xs font-semibold sm:inline">{user.full_name}</span></div>}
          {!user && <button onClick={onLogin} type="button" className="text-xs font-semibold text-forest hover:underline lg:hidden">Acceso del equipo</button>}
        </div>
      </header>
      {menuOpen && <nav className="absolute z-40 grid w-full gap-1 border-b border-line bg-white p-3 shadow-lg lg:hidden">
        {links.map(({ to, label, icon: Icon }) => <NavLink key={to} onClick={() => setMenuOpen(false)} to={to} className={({ isActive }) => cn("flex items-center gap-3 rounded-md px-3 py-2.5 text-sm", isActive ? "bg-[#e9f2eb] font-semibold text-forest" : "text-slate-600")}><Icon size={17} />{label}{to === routes.inbox && unreadDirectVisible > 0 && <span className="ml-auto grid min-w-5 h-5 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{unreadDirectVisible > 99 ? "99+" : unreadDirectVisible}</span>}</NavLink>)}
        {user ? <button onClick={onLogout} className="flex items-center gap-3 px-3 py-2.5 text-left text-sm text-rose-700"><LogOut size={17} />Cerrar sesión</button> : <button onClick={onLogin} className="flex items-center gap-3 px-3 py-2.5 text-left text-sm text-forest"><UsersRound size={17} />Acceso del equipo</button>}
      </nav>}
      <main className="mx-auto w-full max-w-[1480px] px-4 py-7 sm:px-7 lg:px-9 lg:py-9"><Outlet /></main>
    </div>
    {directToast && <div role="alert" aria-live="assertive" className="fixed right-5 top-[78px] z-[70] w-[min(380px,calc(100vw-40px))] overflow-hidden rounded-xl border border-rose-200 bg-white shadow-[0_16px_50px_rgba(15,23,42,0.22)]">
      <div className="h-1 w-full bg-rose-600" />
      <div className="flex items-start gap-3 p-4">
        <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-rose-100 text-sm font-bold text-rose-700">!</span>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { localStorage.setItem("open-direct-conversation", directToast.conversationId); navigate(routes.inbox); setDirectToast(null); }}>
          <span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-rose-600">Nuevo mensaje interno</span>
          <span className="mt-1 block text-sm font-bold text-ink">{directToast.sender}</span>
          <span className="mt-1 line-clamp-2 text-sm leading-5 text-slate-600">{directToast.content}</span>
        </button>
        <button type="button" aria-label="Cerrar notificación" onClick={() => setDirectToast(null)} className="text-slate-400 hover:text-ink">×</button>
      </div>
    </div>}
    {user?.role === "admin" && <OverduePauseNotifications />}
  </div>;
}