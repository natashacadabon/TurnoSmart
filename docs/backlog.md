# Backlog de entrega final de TurnoSmart

Actualizado el **29 de noviembre de 2026**. Dev `cd26f71` y Main `43be346` ya incorporan las PR #57, #58, #59 y la integración #60. Esto acredita integración de código, no publicación ni migración de Production. Las comprobaciones fechadas están en [pruebas](../tests/README.md) y [operaciones](operations.md). Esta actualización no ejecuta despliegues ni modifica bases remotas.

**Infraestructura acordada:** dejamos Azure por costos. La entrega usa Vercel, dos servicios Render y dos proyectos Supabase separados. Los artefactos Azure son históricos, no tareas pendientes de despliegue. Registrar por separado cualquier validación docente que exija la consigna; no asumirla aprobada. Ver [costos](costs.md).

## Cerrado con evidencia local

- [x] **P0-05 — Seguridad de Next.js:** Next.js 16.4.5 y tooling corregido; instalación limpia, builds en Node 22 y auditorías completa/producción sin alertas en la ejecución registrada. Repetir la auditoría del candidato final y verificar publicación. [Resultados históricos](operations.md#seguridad-de-nextjs-p0-05).
- [x] **P0-06 — Backup y recuperación PostgreSQL local:** cifrado, checksums, claves privadas, destino nuevo y aislado, errores comprobados y rollback documentado sin modificar migraciones históricas. Catorce pruebas de scripts y ocho de integración aprobadas. Backup de 3,649 s y recuperación total de 6,707 s para el fixture sintético; no es un RTO de producción ni recuperación integral de Supabase. [Evidencia](../tests/README.md#p0-06--backups-postgresql-26-de-noviembre-de-2026).
- [x] **Validación local registrada:** 248 pruebas de `npm test`, 52 de configuración frontend, lint y typecheck aprobados en Node 22. La ejecución del 25 de noviembre registra además 110 pruebas de integración PostgreSQL y 56 E2E aprobadas con una omitida. Estas E2E usan simulaciones de Auth/API y no certifican el recorrido publicado. [Alcance y fechas](../tests/README.md).

## P0 · Requisitos para cerrar la entrega

Orden sugerido: verificar CI y esquema del candidato, ensayar recuperación, publicar backend/frontend del mismo SHA y ejecutar la demo. Seguir el [runbook Production](production-release.md). Registrar fecha, entorno y evidencia sin secretos ni datos personales. Los IDs FINAL identifican tareas de cierre y no reemplazan los IDs históricos de auditoría.

### FINAL-01 · Completar el gate de calidad

- [x] El bloqueo histórico de formato ya no se reproduce en la evidencia posterior: [CI #144](https://github.com/natashacadabon/TurnoSmart/actions/runs/46190471194) aprobó formato, lint, tipos, unitarias/configuración y builds sobre `50f3ac9`. Revalidar el SHA final; no reutilizar los conteos históricos como resultados actuales.
- [ ] Sobre el candidato final y con Node 22, ejecutar `npm ci`, build shared, build frontend independiente de Prisma, generación de Prisma/build backend, lint, typecheck, `format:check`, `npm test`, tests de configuración frontend, integración PostgreSQL y E2E relevantes.
- [ ] Repetir `npm audit` y `npm audit --omit=dev` sobre el lockfile final, revisar nuevos avisos aplicables y registrar el CI del mismo SHA.

**Cierre:** comandos y CI aprobados sobre el mismo candidato, con resultados reales y omisiones justificadas. Repetir lo afectado si cambia ese candidato.

### FINAL-02 · Verificar permisos del entorno de entrega

- [x] Implementar el cierre Data API/RLS de tablas, permisos por columna y objetos futuros: migración `20261126000300_close_data_api_access` y pruebas `data-api-access.test.ts` integradas. Esto no acredita su ejecución en Production.
- [ ] Comprobar el estado migrado y los permisos efectivos del proyecto Supabase de entrega.
- [ ] Probar aislamiento entre dos negocios, accesos `anon`/`authenticated`, roles OWNER/ADMIN global y rechazo de acciones públicas deshabilitadas.

**Cierre:** evidencia de denegación de lecturas entre negocios y escrituras no autorizadas. P0-06 verificó ACL/RLS del fixture, no los permisos de todas las tablas del proyecto Supabase real.

### FINAL-03 · Ensayar la actualización desde una versión anterior

- [ ] En un destino descartable, migrar datos de una versión anterior y comprobar horarios, confirmaciones, historial, preferencias, ocupación y cola de correo. La instalación limpia local ya está comprobada.
- [ ] Verificar el emparejamiento código/esquema: `20261112000200_appointment_notification_actions` elimina `CONFIRMED` del enum anterior, por lo que no permite rollback directo al backend antiguo.
- [ ] Preparar backup previo verificado y procedimiento de corrección hacia adelante o recuperación en un destino nuevo antes de migrar el entorno de entrega.

**Cierre:** actualización ensayada sin pérdida de datos ni preferencias, recuperación documentada y migraciones históricas intactas. [Rollback](operations.md#backup).

### FINAL-04 · Preparar recuperación integral del entorno

- [ ] Definir responsable, retención y segunda copia cifrada de backups; custodiar las claves por separado y probar la recuperación desde esa copia.
- [ ] Ensayar un destino compatible con extensiones y permisos reales, registrando integridad y tiempo. La conexión directa/session con cliente nativo real no está acreditada por el ensayo Docker local.
- [ ] Inventariar y preparar recuperación de Supabase Auth, Storage, secretos, configuración, funciones y Cron. Acordar el cambio de destino y la posible pérdida de escrituras posteriores al backup.

**Cierre:** procedimiento reproducible y límites explícitos para el entorno de entrega. P0-06 está cerrado para PostgreSQL local; un dump no recupera por sí solo todos los servicios de Supabase. [Runbook](operations.md#backup).

### FINAL-05 · Publicar y probar el candidato de entrega

- [x] Definir frontend Vercel, backend Render y Supabase separados para Dev/Production; Azure retirado por costos. El [procedimiento Azure](../infra/azure/README.md) queda archivado.
- [ ] Publicar el candidato con los parches de seguridad, variables y migraciones verificadas; revisar CORS y ausencia de secretos en frontend, artefactos y logs.
- [ ] Probar login/logout, aceptación de invitación OWNER, clientes, crear/editar/activar/desactivar servicios, guardar/copiar disponibilidad, consultar slots, reservar, confirmar, cancelar, reprogramar, historial y explicación Gemini.
- [ ] Verificar `/health`, `/ready` y `/metrics` según su configuración de acceso. Probar campana, CTA de toasts, solicitud pendiente/resuelta/obsoleta, sincronización de agenda y regreso por breadcrumbs en escritorio y móvil.

**Cierre:** URLs y SHA documentados, recorrido real aprobado con cuentas de prueba y límites observados. Un deploy exitoso no basta para cerrar esta tarea.

### FINAL-06 · Validar correo real y recuperación de la cola

- [ ] Configurar Resend y remitente verificado; comprobar recepción de reserva inmediata, confirmación, cancelación y reprogramación respetando preferencias y acciones públicas vigentes.
- [ ] Validar recordatorios, cambio de anticipaciones, desactivación y reconciliación sin reenviar los procesados. Probar fallo/reintento del proveedor sin perder el turno ni duplicar el envío.
- [ ] Comprobar que Supabase Cron despierta al backend de Render y recupera trabajos vencidos tras la suspensión. Registrar Cron, intentos del procesador y aceptación del proveedor.
- [ ] Revisar correos recibidos en Gmail/Outlook y móvil, con zona horaria, enlaces y acciones. `SENT` acredita aceptación del proveedor; comprobar también entrega y rebotes.

**Cierre:** recorrido real documentado; no basta el proveedor simulado ni la vista previa HTML. [Guía](operations.md#notificaciones-de-turnos).

### FINAL-07 · Cerrar documentación y evidencia académica

- [ ] Actualizar instalación/demo con URLs, SHA, variables requeridas sin valores sensibles, pruebas finales y limitaciones conocidas.
- [ ] Reconciliar requisitos de la consigna con la evidencia y registrar respuestas pendientes en [AI-DECISIONS](../AI-DECISIONS.md#pendientes-con-docentes-a10): despliegue manual, contingencia local y cierre del entorno. Actualizar las fechas históricas para esta entrega.
- [ ] Actualizar [costos](costs.md): saldo/cuotas, presupuesto y alertas si corresponde, ledger real y fecha de apagado de recursos temporales sin afectar la evaluación.
- [ ] Preparar guion con datos sintéticos, cuentas por rol, resultados esperados y contingencia ante caída de proveedores; entregar enlaces y artefactos exigidos por la consigna.

**Cierre:** documentación coherente con el candidato publicado y evidencia revisable. No dar por aceptadas decisiones docentes ni costos actuales basándose en relevamientos de octubre.

### FINAL-08 · Observabilidad y resiliencia

- [x] Logs con correlación y redacción, métricas protegidas y degradación de IA implementados. Ver [identidad y seguridad](identity-security.md#observabilidad-y-resiliencia-final-08).
- [ ] Validar `/health`, `/ready`, `/metrics` y los ensayos de caída de DB/API/IA sobre el candidato elegido; registrar evidencias reales.

### FINAL-09 · Coordinación del ensayo

- [x] Guion reproducible con roles ADMIN/OWNER, datos y cuentas sintéticas,
      resultados esperados, evidencias y contingencias: [guion FINAL-09](final-09-ensayo.md).
- [ ] Coordinar y ejecutar el ensayo grupal sobre un entorno descartable,
      registrar SHA, participantes, resultados y bloqueos.

**Cierre:** el ensayo grupal debe ejecutarse y quedar respaldado por resultados
revisables; la preparación documental por sí sola no acredita la ejecución.

### FINAL-10 / FINAL-11 · Identidad y acceso

- [x] ADMIN global, invitación/aceptación OWNER, registro para invitados, verificación y recuperación de contraseña implementados.
- [ ] Verificar Site URL, redirects, SMTP y plantillas Auth en cada proyecto Supabase, y ejecutar invitación, recuperación y enlaces vencidos con cuentas sintéticas.
- [ ] Acreditar el E2E real. Requiere credenciales explícitas; revisar los fallbacks de onboarding de `critical-flow.spec.ts` y `final-05e-real-flow.spec.ts`, que todavía describen creación de negocio en lugar de aceptación de token OWNER.

## P1 · Robustez y cobertura posterior

- Incorporar a CI una base efímera para integración y un recorrido Playwright contra API/Auth reales; incluir backup/restauración en un job con Docker y PowerShell. Los permisos del destino se verifican antes de entregar mediante FINAL-02.
- Completar el monitoreo de la API y de la cola de correo con métricas persistentes y alertas para fallos y demoras.
- Acordar y documentar cómo ofrecer horarios en fechas con transiciones horarias. Hoy los slots rechazan franjas ambiguas, inexistentes o que atraviesan un cambio de offset.
- Ampliar el historial de cliente, los filtros por riesgo, los reportes de ocupación e inasistencias y la calibración de umbrales. La agenda ya incluye indicadores diarios y un ranking con los turnos analizados durante la sesión.

## P2 · Evolución del producto

Fuera del alcance actual, salvo exigencia explícita de la consigna:

- Alta pública de negocios y gestión extendida de miembros/roles del negocio. El registro de cuentas para invitados y la recuperación ya forman parte del código actual.
- Reserva pública de turnos nuevos. Los enlaces actuales operan sobre una reserva existente.
- Lista de espera y sugerencias para cubrir huecos, WhatsApp, pagos o señas y analítica avanzada.

## Funcionalidades implementadas

Identidad, registro/verificación para invitados, recuperación de contraseña e invitaciones de OWNER; clientes, servicios, disponibilidad semanal, consulta de slots, agenda, gestión de turnos, historial, score heurístico y explicación con Gemini. El centro interno de notificaciones ya está integrado. El código incluye enlaces públicos, solicitudes de cambio, correo transaccional asíncrono y recordatorios configurables. Configuración y Servicios tienen una composición compacta responsive; la disponibilidad se edita en modal. La campana global y los toasts sincronizan la agenda sin recarga manual. Sus preferencias y validaciones están en [notificaciones](notifications-plan.md).

## Condición de entrega final

Cerrar los bloques FINAL aplicables con evidencia y registrar cualquier excepción acordada. No declarar el proyecto listo mientras fallen controles obligatorios o falte validar el entorno publicado. Los backlogs históricos se conservan como referencia; este archivo reúne el trabajo vigente.
