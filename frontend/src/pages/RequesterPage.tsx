import { useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { ArrowRight, Check, Headphones, LockKeyhole, ShieldCheck, UsersRound } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api, publicApi } from "../services/api";
import { requestSchema, type RequestValues } from "../schemas/forms";
import { routes } from "../routes/paths";
import type { AvailabilityResponse, ConversationRequestResponse, Department } from "../types";
import { Button, Card, Field } from "../components/ui";

export default function RequesterPage({ onLogin }: { onLogin: () => void }) {
  const navigate = useNavigate();
  const form = useForm<RequestValues>({ resolver: zodResolver(requestSchema), defaultValues: { department: "", full_name: "", reason: "" } });
  const departmentSlug = form.watch("department");
  const reason = form.watch("reason");
  const departments = useQuery({
    queryKey: ["departments"],
    queryFn: async () => (await api.get<Department[]>("/departments")).data,
  });
  const availability = useQuery({
    queryKey: ["availability", departmentSlug],
    queryFn: async () => (await api.get<AvailabilityResponse>(`/departments/${encodeURIComponent(departmentSlug)}/availability`)).data,
    enabled: Boolean(departmentSlug),
    refetchInterval: departmentSlug ? 30_000 : false,
  });
  const createRequest = useMutation({
    mutationFn: async (values: RequestValues) => (await publicApi.post<ConversationRequestResponse>("/conversations", values)).data,
    onSuccess: (result, values) => {
      sessionStorage.setItem("conecta.requester_name", values.full_name);
      sessionStorage.setItem("conecta.requester_department", values.department);
      sessionStorage.setItem("conecta.requester_reason", values.reason);
      const tokens = JSON.parse(sessionStorage.getItem("conecta.requester_tokens") ?? "[]") as string[];
      sessionStorage.setItem("conecta.requester_tokens", JSON.stringify([...new Set([...tokens, result.participant_token])].slice(-20)));
      navigate(routes.conversation, { state: { ...result, ...values, agentName: result.agent?.full_name ?? "Agente" } });
    },
  });

  useEffect(() => {
    if (createRequest.error) createRequest.reset();
  }, [departmentSlug]);

  const activeDepartments = departments.data?.filter((department) => department.active !== false) ?? [];
  const selectedDepartment = activeDepartments.find((department) => department.slug === departmentSlug);

  return <div className="mx-auto max-w-[1210px]">
    <section className="relative isolate mb-8 overflow-hidden rounded-xl bg-[#17241f] px-6 py-9 text-white sm:px-10 lg:px-12 lg:py-12">
      <div className="absolute -right-10 -top-24 -z-10 size-[360px] rounded-full border border-white/[0.08]" />
      <div className="absolute -right-1 -top-14 -z-10 size-[250px] rounded-full border border-white/[0.08]" />
      <div className="absolute bottom-0 right-[20%] -z-10 h-24 w-64 -skew-x-12 bg-[#2f5946]/60" />
      <p className="mb-4 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-[#b5d6bd]"><span className="size-1.5 rounded-full bg-[#e6a56c]" /> Atención personal, en tiempo real</p>
      <h1 className="max-w-[580px] font-display text-3xl font-extrabold leading-[1.12] tracking-tight sm:text-[42px]">Una persona real,<br /><span className="text-[#b5d6bd]">lista para ayudarte.</span></h1>
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-white/60"><span className="inline-flex items-center gap-2"><LockKeyhole size={14} />Conversación privada</span><span className="inline-flex items-center gap-2"><ShieldCheck size={14} />Atención por especialistas</span></div>
    </section>

    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Card className="enter-up overflow-hidden">
        <div className="border-b border-line px-5 py-5 sm:px-7">
          <div className="flex items-start justify-between gap-4"><div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-forest">Nueva conversación</p><h2 className="mt-1 font-display text-xl font-bold">Cuéntanos en qué podemos ayudarte</h2><p className="mt-1 text-xs text-slate-500">Te conectaremos con el equipo adecuado.</p></div><span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[#eef5ef] text-forest"><Headphones size={19} /></span></div>
        </div>
        <form onSubmit={form.handleSubmit((values) => createRequest.mutate(values))} className="grid gap-5 px-5 py-6 sm:px-7 sm:py-7">
          <label className="grid gap-1.5">
            <span className="text-xs font-semibold text-slate-700">Departamento <span className="text-rose-600">*</span></span>
            <select {...form.register("department")} className="h-11 rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-forest focus:ring-2 focus:ring-forest/10" defaultValue="">
              <option value="">Selecciona el equipo</option>
              {activeDepartments.map((department) => <option key={department.slug} value={department.slug}>{department.name}</option>)}
            </select>
            {form.formState.errors.department && <span className="text-xs text-rose-700">{form.formState.errors.department.message}</span>}
            {departments.isError && <span className="text-xs text-rose-700">No se pudieron cargar los departamentos.</span>}
            {departmentSlug && <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-[#f6f8f5] px-3 py-2 text-xs text-slate-500">
              <span className="mr-auto">{selectedDepartment?.name ?? "Equipo seleccionado"}</span>
              {availability.isFetching ? <span>Actualizando disponibilidad…</span> : availability.data && <><span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-emerald-500" />{availability.data.available_count} disponibles</span><span>{availability.data.busy_count} ocupados</span></>}
            </div>}
          </label>
          <Field label="Nombre completo" autoComplete="name" placeholder="Tu nombre y apellidos" maxLength={120} {...form.register("full_name")} error={form.formState.errors.full_name?.message} />
          <label className="grid gap-1.5">
            <span className="text-xs font-semibold text-slate-700">Motivo del contacto <span className="text-rose-600">*</span></span>
            <textarea {...form.register("reason")} rows={4} maxLength={1000} placeholder="Describe brevemente tu consulta…" className="resize-y rounded-md border border-line bg-white px-3 py-3 text-sm leading-6 outline-none focus:border-forest focus:ring-2 focus:ring-forest/10" />
            <span className="flex items-center justify-between text-[11px] text-slate-400"><span>{form.formState.errors.reason?.message ?? "Incluye los detalles importantes para orientarte."}</span><span>{reason?.length ?? 0}/1000</span></span>
          </label>
          {createRequest.error && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2.5 text-xs text-rose-700">{createRequest.error.message}</p>}
          <Button type="submit" disabled={createRequest.isPending || availability.data?.available_count === 0} className="h-11 w-full justify-between px-4">
            <span>{createRequest.isPending ? "Buscando un agente…" : "Iniciar conversación"}</span><ArrowRight size={16} />
          </Button>
          <p className="text-center text-[11px] text-slate-400">Tus datos se usan únicamente para atender esta solicitud.</p>
        </form>
      </Card>

      <aside className="grid gap-4">
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-3"><span className="grid size-9 place-items-center rounded-md bg-[#eef5ef] text-forest"><UsersRound size={17} /></span><div><p className="text-sm font-bold">Equipos de atención</p><p className="text-[11px] text-slate-500">Especialistas por área</p></div></div>
          <div className="grid divide-y divide-line">{activeDepartments.map((department) => <div key={department.slug} className="flex items-center justify-between py-3 text-xs"><span className="text-slate-600">{department.name}</span><span className="flex items-center gap-1.5 text-slate-400"><Check size={13} className="text-forest" />{department.slug === departmentSlug ? availability.data?.available_count ?? "—" : "Atención"}</span></div>)}{!activeDepartments.length && <p className="py-3 text-xs text-slate-400">{departments.isLoading ? "Cargando equipos…" : "No hay departamentos disponibles."}</p>}</div>
        </Card>
        <div className="rounded-lg border border-[#dce8dd] bg-[#edf4ed] p-5"><p className="text-sm font-bold text-[#244836]">¿Formas parte del equipo?</p><p className="mt-1 text-xs leading-5 text-[#60776a]">Accede a tu bandeja para atender a las personas que esperan.</p><button type="button" onClick={onLogin} className="mt-3 text-xs font-bold text-forest hover:underline">Entrar al espacio de trabajo <ArrowRight size={13} className="ml-1 inline" /></button></div>
      </aside>
    </div>
  </div>;
}