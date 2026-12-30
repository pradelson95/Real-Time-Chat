import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { ArrowRight, LockKeyhole, X } from "lucide-react";
import { api } from "../services/api";
import { loginSchema, registerSchema, type LoginValues, type RegisterValues } from "../schemas/forms";
import { useSessionStore } from "../stores/session";
import type { AuthResponse, Department } from "../types";
import { Button, Field } from "./ui";

export default function AuthDialog({ open, onOpenChange, onAuthenticated }: { open: boolean; onOpenChange: (open: boolean) => void; onAuthenticated: () => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const setSession = useSessionStore((state) => state.setSession);
  const departments = useQuery({ queryKey: ["departments"], queryFn: async () => (await api.get<Department[]>("/departments")).data, enabled: open });
  const login = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  const register = useForm<RegisterValues>({ resolver: zodResolver(registerSchema), defaultValues: { full_name: "", email: "", department: "", password: "" } });

  async function submitLogin(values: LoginValues) {
    setError(""); setNotice("");
    try {
      const { data } = await api.post<AuthResponse>("/auth/login", values);
      setSession(data);
      onOpenChange(false);
      onAuthenticated();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo iniciar sesión.");
    }
  }

  async function submitRegister(values: RegisterValues) {
    setError(""); setNotice("");
    try {
      const { data } = await api.post<AuthResponse | { access_token?: string }>("/auth/register", values);
      if ("access_token" in data && data.access_token && "refresh_token" in data && "user" in data) {
        setSession(data as AuthResponse);
        onOpenChange(false);
        onAuthenticated();
      } else {
        login.setValue("email", values.email);
        setMode("login");
        setNotice("Cuenta creada. Inicia sesión para abrir tu espacio de trabajo.");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo crear la cuenta.");
    }
  }

  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-[#101a16]/55 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in" />
      <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-32px)] max-w-[450px] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line bg-white p-6 shadow-2xl sm:p-8">
        <div className="mb-6 flex items-start justify-between"><div><span className="mb-4 grid size-10 place-items-center rounded-lg bg-[#e9f2eb] text-forest"><LockKeyhole size={18} /></span><Dialog.Title className="font-display text-xl font-bold">{mode === "login" ? "Acceso del equipo" : "Crear cuenta de agente"}</Dialog.Title><Dialog.Description className="mt-1 text-xs leading-5 text-slate-500">Gestiona las conversaciones de tu departamento.</Dialog.Description></div><Dialog.Close aria-label="Cerrar acceso" className="grid size-8 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X size={17} /></Dialog.Close></div>
        <div className="mb-5 grid grid-cols-2 rounded-md bg-[#f3f5f2] p-1" role="tablist" aria-label="Acceso o registro">
          <button type="button" role="tab" aria-selected={mode === "login"} onClick={() => { setMode("login"); setError(""); setNotice(""); }} className={`h-9 rounded text-xs font-semibold ${mode === "login" ? "bg-white text-ink shadow-sm" : "text-slate-500"}`}>Iniciar sesión</button>
          <button type="button" role="tab" aria-selected={mode === "register"} onClick={() => { setMode("register"); setError(""); setNotice(""); }} className={`h-9 rounded text-xs font-semibold ${mode === "register" ? "bg-white text-ink shadow-sm" : "text-slate-500"}`}>Crear cuenta</button>
        </div>
        {mode === "login" ? <form onSubmit={login.handleSubmit(submitLogin)} className="grid gap-4">
          <Field label="Correo electrónico" type="email" autoComplete="username" placeholder="nombre@empresa.com" {...login.register("email")} error={login.formState.errors.email?.message} />
          <Field label="Contraseña" type="password" autoComplete="current-password" {...login.register("password")} error={login.formState.errors.password?.message} />
          <Button type="submit" className="mt-1 w-full justify-between" disabled={login.formState.isSubmitting}><span>{login.formState.isSubmitting ? "Verificando…" : "Entrar al espacio"}</span><ArrowRight size={16} /></Button>
        </form> : <form onSubmit={register.handleSubmit(submitRegister)} className="grid gap-4">
          <Field label="Nombre completo" autoComplete="name" {...register.register("full_name")} error={register.formState.errors.full_name?.message} />
          <Field label="Correo electrónico" type="email" autoComplete="email" placeholder="nombre@empresa.com" {...register.register("email")} error={register.formState.errors.email?.message} />
          <label className="grid gap-1.5"><span className="text-xs font-semibold text-slate-700">Departamento</span><select {...register.register("department")} className="h-11 rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-forest"><option value="">Selecciona un departamento</option>{departments.data?.filter((item) => item.active !== false).map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}</select>{register.formState.errors.department && <span className="text-xs text-rose-700">{register.formState.errors.department.message}</span>}</label>
          <Field label="Contraseña" type="password" autoComplete="new-password" {...register.register("password")} error={register.formState.errors.password?.message} />
          <Button type="submit" className="mt-1 w-full justify-between" disabled={register.formState.isSubmitting}><span>{register.formState.isSubmitting ? "Creando cuenta…" : "Crear cuenta"}</span><ArrowRight size={16} /></Button>
        </form>}
        {notice && <p role="status" className="mt-4 rounded-md bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">{notice}</p>}
        {error && <p role="alert" className="mt-4 rounded-md bg-rose-50 px-3 py-2.5 text-xs text-rose-700">{error}</p>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}