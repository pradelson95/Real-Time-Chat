import { useEffect, useState } from "react";
import { formatElapsedStatus } from "../lib/availability-time";
import type { Availability } from "../types";

export default function StatusDuration({ status, since }: { status: Availability; since?: string }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!since) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [since]);

  if (!since) return <span className="text-[10px] text-slate-400">Tiempo en estado no registrado</span>;
  const seconds = (now - Date.parse(since)) / 1000;
  return <span className="text-[10px] tabular-nums text-slate-500">{formatElapsedStatus(seconds, status)}</span>;
}