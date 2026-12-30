import type { Availability, AuditItem } from "../types";

export interface AvailabilitySnapshot {
  status: Availability;
  since: string;
}

const isAvailability = (value: unknown): value is Availability =>
  value === "available" || value === "busy" || value === "away" || value === "lunch" || value === "break";

export function deriveAvailabilitySnapshots(events: AuditItem[]): Map<string, AvailabilitySnapshot> {
  const snapshots = new Map<string, AvailabilitySnapshot>();
  const ordered = events
    .map((event, index) => ({ event, index }))
    .sort((left, right) => Date.parse(left.event.created_at) - Date.parse(right.event.created_at) || left.index - right.index);

  const record = (userId: string | null | undefined, status: Availability, since: string) => {
    if (userId) snapshots.set(userId, { status, since });
  };

  for (const { event } of ordered) {
    if (event.action === "user.availability_changed") {
      const nextStatus = event.details?.to;
      if (isAvailability(nextStatus)) record(event.target_id, nextStatus, event.created_at);
    } else if (event.action === "conversation.started" || event.action === "conversation.assigned") {
      record(event.actor_user_id, "busy", event.created_at);
    } else if (event.action === "conversation.closed" || event.action === "conversation.rejected") {
      record(event.actor_user_id, "available", event.created_at);
    } else if (event.action === "conversation.transferred") {
      const fromAgent = event.details?.from_agent;
      const toAgent = event.details?.to_agent;
      if (typeof fromAgent === "string") record(fromAgent, "available", event.created_at);
      if (typeof toAgent === "string") record(toAgent, "busy", event.created_at);
    }
  }

  return snapshots;
}

export function formatElapsedStatus(seconds: number, status: Availability): string {
  const elapsed = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(elapsed / 3600);
  const minutes = Math.floor((elapsed % 3600) / 60);
  const remainder = elapsed % 60;
  const parts: string[] = [];
  if (hours) parts.push(`${hours} ${hours === 1 ? "hora" : "horas"}`);
  if (minutes || hours) parts.push(`${minutes} ${minutes === 1 ? "minuto" : "minutos"}`);
  parts.push(`${remainder} ${remainder === 1 ? "segundo" : "segundos"}`);
  const duration = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}` : parts[0];
  const labels: Record<Availability, string> = {
    available: "disponible",
    busy: "ocupado",
    away: "ausente",
    lunch: "almorzando",
    break: "en descanso",
  };
  const label = labels[status];
  return `${duration} ${label}`;
}