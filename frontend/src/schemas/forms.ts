import { z } from "zod";

export const requestSchema = z.object({
  department: z.string().min(1, "Selecciona un departamento."),
  full_name: z.string().trim().min(3, "Escribe tu nombre completo.").max(120),
  reason: z.string().trim().min(10, "Describe brevemente el motivo.").max(1000),
});
export type RequestValues = z.infer<typeof requestSchema>;

export const loginSchema = z.object({ email: z.email("Introduce un correo válido."), password: z.string().min(8, "Mínimo 8 caracteres.") });
export type LoginValues = z.infer<typeof loginSchema>;

export const registerSchema = z.object({ full_name: z.string().trim().min(3, "Escribe tu nombre completo."), email: z.email("Introduce un correo válido."), department: z.string().min(1, "Selecciona un departamento."), password: z.string().min(8, "Mínimo 8 caracteres.") });
export type RegisterValues = z.infer<typeof registerSchema>;

export const departmentSchema = z.object({
  name: z.string().trim().min(2, "El nombre debe tener al menos 2 caracteres.").max(120),
  slug: z.string().min(2).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Usa minúsculas, números y guiones."),
});
export type DepartmentValues = z.infer<typeof departmentSchema>;