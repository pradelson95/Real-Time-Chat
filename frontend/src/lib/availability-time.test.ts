import { describe, expect, it } from "vitest";
import { deriveAvailabilitySnapshots, formatElapsedStatus } from "./availability-time";

describe("availability time", () => {
  it("uses audit events to reconstruct manual and automatic state changes", () => {
    const snapshots = deriveAvailabilitySnapshots([
      { action: "conversation.started", actor_user_id: "agent-1", target_type: "conversation", created_at: "2026-10-02T10:00:00Z" },
      { action: "conversation.transferred", actor_user_id: "agent-1", target_type: "conversation", details: { from_agent: "agent-1", to_agent: "agent-2" }, created_at: "2026-10-02T10:10:00Z" },
      { action: "user.availability_changed", target_type: "user", target_id: "agent-1", details: { from: "available", to: "away" }, created_at: "2026-10-02T10:12:00Z" },
      { action: "user.availability_changed", target_type: "user", target_id: "agent-2", details: { from: "available", to: "lunch" }, created_at: "2026-10-02T10:15:00Z" },
    ]);

    expect(snapshots.get("agent-1")).toEqual({ status: "away", since: "2026-10-02T10:12:00Z" });
    expect(snapshots.get("agent-2")).toEqual({ status: "lunch", since: "2026-10-02T10:15:00Z" });
  });

  it("formats elapsed time in Spanish", () => {
    expect(formatElapsedStatus(690, "available")).toBe("11 minutos y 30 segundos disponible");
    expect(formatElapsedStatus(1207, "busy")).toBe("20 minutos y 7 segundos ocupado");
    expect(formatElapsedStatus(300, "lunch")).toBe("5 minutos y 0 segundos almorzando");
    expect(formatElapsedStatus(65, "break")).toBe("1 minuto y 5 segundos en descanso");
  });
});