# FINAL-09 — Guion de ensayo grupal

Este documento prepara el ensayo funcional de TurnoSmart con datos sintéticos,
cuentas de prueba, responsabilidades y contingencias. No contiene contraseñas,
tokens, URLs privadas ni datos personales reales.

## Objetivo

Validar en una sesión de aproximadamente dos horas que el recorrido completo
funciona con la separación definitiva de responsabilidades:

- `ADMIN` global: crea negocios, invita y administra OWNERS.
- `OWNER`: acepta una invitación y administra la operación de un único negocio.
- El ADMIN no puede acceder a agenda, clientes, servicios, disponibilidad ni
  turnos.

El ensayo debe ejecutarse primero en local o en un entorno descartable. La
migración remota y la carga de datos cloud requieren una ventana autorizada y
no forman parte de este documento.

## Roles del ensayo

| Rol             | Responsabilidad                                                       |
| --------------- | --------------------------------------------------------------------- |
| Facilitador/a   | Comparte el guion, controla tiempos y registra evidencias.            |
| ADMIN de prueba | Crea el negocio y gestiona la invitación del OWNER.                   |
| OWNER de prueba | Acepta la invitación y realiza el recorrido operativo.                |
| Observador/a    | Verifica permisos, errores, tiempos y toma capturas sin datos reales. |
| Relator/a       | Anota resultado, incidencia, severidad y enlace a la evidencia.       |

Si no hay cinco personas, el facilitador puede cubrir observador y relator. El
ADMIN y el OWNER deben utilizar sesiones de navegador separadas.

## Preparación sintética

### Datos de negocio

- Negocio: `Clínica Aurora Demo`.
- Zona horaria: `America/Argentina/Buenos_Aires`.
- Servicios: `Consulta inicial` — 30 minutos; `Tratamiento demo` — 60 minutos.
- Disponibilidad: lunes a viernes, `09:00–13:00` y `14:00–18:00`.
- Cliente: `Ana Pérez Demo`, `ana.demo@example.test`.
- Segundo cliente: `Bruno Demo`, `bruno.demo@example.test`.
- Turno de prueba: usar una fecha futura visible durante el ensayo y una hora
  dentro de la disponibilidad.

### Cuentas

- ADMIN global: `admin@turnosmart.test` en el entorno local o una cuenta
  administrativa de prueba creada específicamente para el entorno descartable.
- OWNER invitado: una cuenta Auth de prueba con email
  `owner.ensayo@example.test`.
- OWNER alternativo: una segunda cuenta Auth de prueba para comprobar el
  aislamiento entre negocios.

Las contraseñas se crean o entregan fuera del repositorio y nunca se escriben
en capturas, tickets, commits o este documento. Para probar aceptación, la
cuenta Auth del OWNER debe existir antes de abrir el enlace de invitación.

## Preparación técnica

Desde Bash o Git Bash, en la raíz del repositorio:

```bash
npm ci
npm run docker:dev
```

El entorno local aplica migraciones y carga el seed. Abrir:

- Frontend: `http://localhost:3000/login`.
- Backend: `http://localhost:4000/health`.
- Readiness: `http://localhost:4000/ready`.
- Métricas: `http://localhost:4000/metrics`.

Antes de comenzar, comprobar:

```bash
curl -fsS http://localhost:4000/health
curl -fsS http://localhost:4000/ready
npm run lint
npm run typecheck
npm test
```

El seed existente valida relaciones, horarios, solapamientos, IDs reservados
y repetición idempotente. No ejecutar el seed contra Cloud durante el ensayo
sin confirmar previamente proyecto, backup y ventana de cambio.

## Guion minuto a minuto

### 0–10 min — Preflight

1. Confirmar rama y SHA que se van a ensayar.
2. Confirmar que `/health` responde `ok` y `/ready` responde `ready`.
3. Confirmar que no hay datos reales en el entorno.
4. Abrir una sesión de navegador para ADMIN y otra para OWNER.
5. Iniciar el registro de evidencias con fecha, entorno y participantes.

### 10–25 min — ADMIN global

1. Iniciar sesión como ADMIN.
2. Verificar redirección a `/admin`.
3. Crear `Clínica Aurora Demo`.
4. Invitar a `owner.ensayo@example.test`.
5. Confirmar que la invitación aparece como `PENDING`.
6. Copiar el enlace y comprobar que no contiene el token en logs o capturas.
7. Reenviar la invitación y comprobar que el enlace anterior deja de ser el
   enlace vigente.
8. Revocar una invitación secundaria y confirmar su estado.
9. Intentar abrir `/customers` o `/services` con ADMIN: debe volver al panel
   global o responder `PROFILE_REQUIRED`; nunca debe mostrar datos operativos.

### 25–40 min — Aceptación del OWNER

1. Abrir el enlace vigente en la sesión del OWNER.
2. Iniciar sesión con el email invitado.
3. Aceptar la invitación y completar el nombre opcional.
4. Confirmar que el OWNER entra al dashboard del negocio.
5. Abrir nuevamente el enlace: la invitación debe quedar inutilizable.
6. Intentar aceptar el mismo enlace con otra cuenta: debe rechazarse por email
   o por estado ya aceptado.

### 40–75 min — Configuración operativa

1. Crear los dos servicios sintéticos.
2. Guardar la disponibilidad semanal.
3. Crear los dos clientes sintéticos.
4. Confirmar que el OWNER puede editar negocio, servicios, disponibilidad y
   clientes.
5. Confirmar que los datos no contienen `businessId` editable desde el body.
6. Desde la segunda cuenta OWNER de otro negocio, verificar que no puede ver
   ni modificar estos registros.

### 75–105 min — Recorrido de turnos

1. Crear un turno futuro para `Ana Pérez Demo`.
2. Confirmarlo y revisar el historial de eventos.
3. Editar notas y reprogramar dentro de la disponibilidad.
4. Crear un segundo intento concurrente sobre la misma franja: una operación
   debe confirmarse y la otra debe recibir conflicto de horario.
5. Cancelar el turno y verificar evento, disponibilidad y estado final.
6. Crear o conservar un historial sintético de no-show y comprobar el score de
   riesgo persistido.
7. Solicitar explicación IA sólo si `GEMINI_API_KEY` está configurada; de lo
   contrario, registrar el `503` como comportamiento esperado.

### 105–120 min — Cierre

1. Revisar campana, toasts y eventos del turno.
2. Revisar `/health`, `/ready` y `/metrics`.
3. Registrar cada resultado como `PASS`, `FAIL` o `BLOCKED`.
4. Guardar capturas únicamente con datos `.test` y sin tokens.
5. Detener el entorno local con `npm run docker:down` cuando finalice el
   ensayo.

## Evidencia mínima

Guardar una carpeta local no versionada con:

- `01-admin-panel.png`: ADMIN en `/admin`.
- `02-business-created.png`: negocio y estado activo.
- `03-invitation-pending.png`: invitación pendiente y enlace oculto o
  parcialmente enmascarado.
- `04-owner-accepted.png`: OWNER dentro de su negocio.
- `05-operational-flow.png`: cliente, servicio y turno sintéticos.
- `06-isolation.png`: rechazo del ADMIN o del OWNER de otro negocio.
- `07-concurrency.png`: una reserva exitosa y un conflicto.
- `results.md`: fecha, SHA, entorno, participantes, resultado y fallos.

No guardar respuestas completas que incluyan tokens, headers Authorization,
contraseñas, variables de entorno ni datos de personas reales.

## Contingencias

| Incidente                                  | Acción inmediata                                                                       | Resultado aceptable                                               |
| ------------------------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Migración remota bloqueada                 | No reintentar a ciegas; usar Docker local y registrar el mensaje exacto.               | Ensayo local ejecutado; migración queda pendiente de revisión.    |
| `/ready` devuelve 503                      | Revisar logs y conexión; no cargar seed.                                               | Recuperar el servicio o marcar BLOCKED sin alterar datos.         |
| Supabase Auth no responde                  | Usar las cuentas Auth precreadas del entorno local.                                    | Se prueba la lógica con Auth local y se agenda validación cloud.  |
| No llega correo                            | Usar el enlace copiado por ADMIN y registrar que la entrega real pertenece a FINAL-06. | Aceptación funcional validada sin declarar entrega de email.      |
| Gemini no está disponible                  | Continuar con score heurístico persistido.                                             | Explicación IA marcada como opcional/503 esperado.                |
| Conflicto de concurrencia no aparece       | Repetir con dos sesiones y misma franja; revisar logs y estado final.                  | Ningún turno duplicado; si no se puede demostrar, marcar BLOCKED. |
| Frontend no compila por variables públicas | Usar `.env.local` de ensayo con valores públicos no secretos.                          | Build/typecheck documentados; nunca copiar secretos al frontend.  |
| Proveedor cloud caído                      | Detener el ensayo cloud y volver al fixture local.                                     | No inventar PASS; conservar evidencia y causa.                    |

## Criterio de cierre

FINAL-09 queda listo para revisión cuando el runbook, las cuentas sintéticas,
los datos de prueba y las contingencias están preparados. Queda cerrado sólo
después de ejecutar el ensayo grupal, registrar resultados y resolver o aceptar
explícitamente los bloqueos.
