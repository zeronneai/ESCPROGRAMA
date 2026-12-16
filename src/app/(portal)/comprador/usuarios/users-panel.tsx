"use client";
import { useState, useTransition } from "react";
import {
  createUserAction,
  resetAllPasswordsAction,
  resetPasswordAction,
  setApoyoAction,
  setPortalSencilloAction,
  setUserActiveAction,
  updateUserNameAction,
  type UserActionResult,
} from "@/actions/users";
import { Alert, Button, Card, Field, Input, Select } from "@/components/ui";
import { generateTempPassword } from "@/lib/auth/password";
import type { Rol } from "@/lib/auth/route-guard";
import { ROL_LABEL } from "@/lib/ops/roles";

export interface UserRow {
  id: string;
  nombre: string;
  correo: string;
  rol: Rol;
  activo: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
  portal_sencillo?: boolean;
}

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" }) : "Nunca";

type RolNuevo = Rol;

export function UsersPanel({ users, meId, apoyos = {} }: { users: UserRow[]; meId: string; /** vendedor -> quien lleva su bitacora */ apoyos?: Record<string, string> }) {
  const [pending, start] = useTransition();
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [secret, setSecret] = useState<{ para: string; password: string } | null>(null);
  const [form, setForm] = useState({ nombre: "", correo: "", password: "", rol: "vendedor" as RolNuevo });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ id: string; nombre: string } | null>(null);
  const [primera, setPrimera] = useState<{ id: string | null; nombre: string; password: string } | null>(null);

  function run(fn: () => Promise<UserActionResult>, para?: string, onOk?: () => void) {
    setNotice(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        setErrors(r.fieldErrors ?? {});
        setNotice({ tone: "error", text: r.error });
        return;
      }
      setErrors({});
      onOk?.();
      if (r.tempPassword && para) setSecret({ para, password: r.tempPassword });
      else setNotice({ tone: "success", text: "Listo" });
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight">Usuarios</h1>
        <Button variant="secondary" disabled={pending} onClick={() => setPrimera({ id: null, nombre: "", password: generateTempPassword(10) })}>
          Todos a primera vez
        </Button>
      </div>

      {primera && (
        <Card className="space-y-3 border-2 border-brand-200 p-4">
          <p className="font-semibold text-slate-900">
            {primera.id ? `Modo primera vez: ${primera.nombre}` : "Modo primera vez: TODOS los usuarios activos (menos tú)"}
          </p>
          <p className="text-sm text-slate-600">
            Escribe la contraseña temporal (o deja la que se generó). Con ella entra{primera.id ? "" : "n"} y el sistema le{primera.id ? "" : "s"} pide cambiarla por una propia. Las contraseñas no se pueden ver: se guardan cifradas.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Contraseña temporal (mínimo 8, con letras y números)">
              <Input value={primera.password} onChange={(e) => setPrimera({ ...primera, password: e.target.value })} className="font-mono" />
            </Field>
            <Button
              disabled={pending || primera.password.length < 8}
              onClick={() => {
                const p = primera;
                if (!p.id && !confirm("Se cambia la contraseña de TODOS los usuarios activos menos la tuya. ¿Seguro?")) return;
                run(() => (p.id ? resetPasswordAction(p.id, p.password) : resetAllPasswordsAction(p.password)), p.id ? p.nombre : "todos los usuarios", () => setPrimera(null));
              }}
            >
              Guardar y pedir cambio al entrar
            </Button>
            <Button variant="ghost" onClick={() => setPrimera(null)}>Cancelar</Button>
          </div>
        </Card>
      )}

      {secret && (
        <Alert tone="info">
          <p className="font-medium">Contraseña temporal para {secret.para}</p>
          <p className="mt-1">
            Cópiala ahora: no se vuelve a mostrar. Al entrar, el usuario deberá cambiarla.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <code className="rounded bg-white px-2 py-1 text-base">{secret.password}</code>
            <Button variant="secondary" onClick={() => navigator.clipboard.writeText(secret.password)}>
              Copiar
            </Button>
            <Button variant="ghost" onClick={() => setSecret(null)}>
              Ya la copié
            </Button>
          </div>
        </Alert>
      )}
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Card>
        <h2 className="mb-3 font-medium">Crear usuario</h2>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => createUserAction(form), form.nombre, () =>
              setForm({ nombre: "", correo: "", password: "", rol: "vendedor" as RolNuevo }),
            );
          }}
        >
          <Field label="Nombre" error={errors.nombre}>
            <Input value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} required />
          </Field>
          <Field label="Correo" error={errors.correo}>
            <Input
              type="email"
              value={form.correo}
              onChange={(e) => setForm({ ...form, correo: e.target.value })}
              required
            />
          </Field>
          <Field label="Contraseña temporal" error={errors.password}>
            <div className="flex gap-2">
              <Input
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                autoComplete="off"
                required
              />
              <Button
                type="button"
                variant="secondary"
                className="shrink-0"
                onClick={() => setForm({ ...form, password: generateTempPassword() })}
              >
                Generar contraseña
              </Button>
            </div>
          </Field>
          <Field label="Rol">
            <Select value={form.rol} onChange={(e) => setForm({ ...form, rol: e.target.value as RolNuevo })}>
              <option value="vendedor">Vendedor</option>
              <option value="jefe_ventas">Jefa de ventas (resumen de vendedores, aprueba consumo interno)</option>
              <option value="gerente">Gerente (ve casi todo, sin editar)</option>
              <option value="coordinador_iso">Coordinador ISO (quejas y acciones correctivas)</option>
              <option value="marketplaces">Marketplaces (genera las guías de paquetería)</option>
              <option value="almacen">Almacén (evalúa lo que recibe de los proveedores)</option>
              <option value="supervisor_almacen">Supervisor de almacén (evalúa proveedores y hace minutas)</option>
              <option value="supervisor_finanzas">Supervisor de finanzas (hace minutas y recibe facturas)</option>
              <option value="aux_finanzas">Auxiliar de administración y finanzas (recibe las facturas pagadas)</option>
              <option value="ceo">CEO (paga a proveedores extranjeros)</option>
              <option value="comprador">Comprador (administrador del sistema)</option>
            </Select>
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" loading={pending}>
              Crear {ROL_LABEL[form.rol].toLowerCase()}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-100 text-slate-600">
            <tr>
              <th className="px-3 py-2">Nombre</th>
              <th className="px-3 py-2">Correo</th>
              <th className="px-3 py-2">Rol</th>
              <th className="px-3 py-2">Estado</th>
              <th className="px-3 py-2">Ultimo acceso</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-t border-slate-200">
                <td className="px-3 py-2">
                  {editing?.id === u.id ? (
                    <form
                      className="flex gap-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        run(() => updateUserNameAction(u.id, editing.nombre), undefined, () => setEditing(null));
                      }}
                    >
                      <Input value={editing.nombre} onChange={(e) => setEditing({ id: u.id, nombre: e.target.value })} />
                      <Button type="submit" loading={pending}>
                        Guardar
                      </Button>
                    </form>
                  ) : (
                    u.nombre
                  )}
                </td>
                <td className="px-3 py-2">{u.correo}</td>
                <td className="px-3 py-2">
                  {ROL_LABEL[u.rol]}
                  {u.rol === "vendedor" && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => run(() => setPortalSencilloAction(u.id, !u.portal_sencillo))}
                      title="Portal sencillo: solo ve los pagos que la jefa de ventas le avisa, pone el folio o sube el PDF de la factura y guarda."
                      className={`ml-2 rounded-full border px-2 py-0.5 text-xs font-semibold ${u.portal_sencillo ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 text-slate-500 hover:bg-slate-50"}`}
                    >
                      {u.portal_sencillo ? "Portal sencillo ✓" : "Portal sencillo"}
                    </button>
                  )}
                  {u.rol === "vendedor" && (
                    <label className="mt-1 flex items-center gap-1 text-xs text-slate-600" title="Esa persona puede subir sus facturas, identificar sus pagos y entregarlas a finanzas a su nombre (le sale «Bitácora ...» en su menú).">
                      Su bitácora la lleva:
                      <select
                        value={apoyos[u.id] ?? ""}
                        disabled={pending}
                        onChange={(e) => run(() => setApoyoAction(u.id, e.target.value || null))}
                        className="rounded border border-slate-300 px-1 py-0.5 text-xs"
                      >
                        <option value="">Él mismo</option>
                        {users.filter((x) => x.activo && x.id !== u.id && (x.rol === "vendedor" || x.rol === "jefe_ventas")).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                      </select>
                    </label>
                  )}
                </td>
                <td className="px-3 py-2">
                  {u.activo ? (
                    <span className="text-green-700">Activo</span>
                  ) : (
                    <span className="text-slate-500">Desactivado</span>
                  )}
                  {u.activo && u.must_change_password && (
                    <span className="ml-2 text-xs text-amber-700">(debe cambiar contraseña)</span>
                  )}
                </td>
                <td className="px-3 py-2">{fmt(u.last_login_at)}</td>
                <td className="space-x-1 px-3 py-2 text-right whitespace-nowrap">
                  <Button variant="ghost" onClick={() => setEditing({ id: u.id, nombre: u.nombre })}>
                    Editar
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={pending || !u.activo}
                    onClick={() => {
                      setPrimera({ id: u.id, nombre: u.nombre, password: generateTempPassword(10) });
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  >
                    Modo primera vez
                  </Button>
                  {u.id !== meId && (
                    <Button
                      variant={u.activo ? "danger" : "secondary"}
                      disabled={pending}
                      onClick={() => {
                        const verb = u.activo ? "desactivar" : "reactivar";
                        if (confirm(`Seguro que quieres ${verb} a ${u.nombre}?`))
                          run(() => setUserActiveAction(u.id, !u.activo));
                      }}
                    >
                      {u.activo ? "Desactivar" : "Reactivar"}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
