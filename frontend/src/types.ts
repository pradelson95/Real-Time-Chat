export type Role = "agent" | "admin";
export type Availability = "available" | "busy" | "away" | "lunch" | "break";

export interface AgentUser {
  id?: string;
  full_name: string;
  email: string;
  role: Role;
  department: string;
  department_name?: string;
  availability_status: Availability;
  lunch_limit_minutes?: number;
  break_limit_minutes?: number;
  pause_started_at?: string | null;
}

export interface AuthResponse {
  access_token: string;
  refresh_token: string;
  user: AgentUser;
}

export interface Department {
  id?: string;
  slug: string;
  name: string;
  active?: boolean;
}

export interface AvailabilityResponse {
  available_count: number;
  busy_count: number;
  away_count?: number;
  lunch_count?: number;
  break_count?: number;
}

export interface Conversation {
  conversation_id?: string;
  id?: string;
  requester_name: string;
  reason: string;
  department_name?: string;
  department?: string;
  agent_name?: string;
  status?: string;
  created_at?: string;
  unread_count?: number;
}

export interface ConversationRequestResponse {
  conversation_id?: string;
  queue_request_id?: string;
  participant_token: string;
  waiting?: boolean;
  queue_position?: number;
  agent?: { full_name: string };
}

export interface ChatMessage {
  id?: string;
  client_message_id?: string;
  sender_role?: Role | "requester";
  sender_name?: string;
  content: string;
  created_at?: string;
  is_read?: boolean;
}

export interface DepartmentStats {
  slug: string;
  name: string;
  online: number;
  disponibles: number;
  ocupados: number;
  ausentes: number;
  almorzando: number;
  en_descanso: number;
  desconectados: number;
  chats_activos: number;
  solicitudes_pendientes: number;
}

export interface AdminOverview {
  online_users: AgentUser[];
  active_chats: number;
  pending_requests: number;
  departments: DepartmentStats[];
}

export interface AdminUser extends AgentUser {
  id: string;
  is_active: boolean;
  is_online: boolean;
}

export interface QueueItem {
  id: string;
  requester_name: string;
  department: string;
  reason: string;
  created_at: string;
}

export interface AuditItem {
  id?: string;
  actor_user_id?: string | null;
  actor_name?: string;
  action: string;
  target_type: string;
  target_id?: string | null;
  details?: Record<string, unknown>;
  created_at: string;
}