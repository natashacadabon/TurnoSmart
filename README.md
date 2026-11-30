# TurnoSmart

TurnoSmart es un proyecto académico de SaaS para negocios que atienden con turnos. El personal administra clientes, servicios y disponibilidad, opera la agenda y consulta el riesgo de inasistencia de cada turno. Los clientes pueden gestionar una reserva existente desde los enlaces de correo.

## Estado del repositorio

La descripción corresponde al código actual del repositorio. La activación y las pruebas en cada entorno publicado se registran por separado en el [backlog](docs/backlog.md).

| Área                 | Funcionalidad disponible en el código                                                                                                                                                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identidad y clientes | Inicio y cierre de sesión con Supabase Auth, registro y verificación para invitados, recuperación de contraseña, ADMIN global e invitación de OWNERS; configuración del negocio y gestión de clientes.                                                            |
| Servicios y horarios | Catálogo con búsqueda, estados y paginación local; disponibilidad semanal visual con edición en modal y consulta de slots colapsable. Cada negocio tiene una agenda y una grilla de comienzos cada 15 minutos desde la apertura de cada franja.                   |
| Agenda y turnos      | Vistas de día, semana y mes, alta, edición de notas, confirmación, cancelación, reprogramación, cierre, registro de ausencias e historial. La API vuelve a validar el horario dentro de la transacción.                                                           |
| Riesgo               | Score heurístico persistido y explicación bajo demanda con Gemini cuando se configura su clave.                                                                                                                                                                   |
| Notificaciones       | Campana fija en las pantallas privadas, lecturas por perfil y actualización automática de agenda con toasts. Correos transaccionales, hasta tres recordatorios configurables y enlaces para confirmar, cancelar o solicitar un cambio con aprobación del negocio. |
| Operación            | Docker Compose local, CI en GitHub Actions, frontend en Vercel, backend en Render y PostgreSQL/Auth/Cron en Supabase, con entornos Dev y Production separados. Health, readiness y métricas protegidas en el backend.                                             |

Los resultados fechados y el alcance de las validaciones están en la [guía de pruebas](tests/README.md). CI aprobado no equivale a validar el recorrido publicado con su base migrada, Auth, Resend y Supabase Cron. El [backlog](docs/backlog.md) distingue implementación, aceptación cloud y evolución del producto.

## Decisión de infraestructura para la entrega

**Dejamos de utilizar Azure por costos y para evitar consumo adicional de crédito y riesgo de cargos en la entrega académica.** La solución vigente usa un proyecto Vercel para el frontend, dos servicios Render y dos proyectos Supabase independientes: `dev` → Preview/Dev y `main` → Production. GitHub mantiene `dev` como rama predeterminada. Resend envía correos y Gemini es opcional.

Los artefactos de `infra/azure` y las opciones de compatibilidad permanecen como antecedentes; Azure no es requisito de instalación, publicación ni demo. No se crearon, apagaron ni eliminaron recursos remotos mediante esta actualización documental. La decisión no certifica saldo o facturación de ninguna cuenta. Ver [costos](docs/costs.md) y [AI-DECISIONS](AI-DECISIONS.md#2026-11-29---retiro-de-azure-del-alcance-operativo-por-costos).

## Stack y estructura

| Directorio         | Responsabilidad                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------- |
| `apps/frontend/`   | Next.js 16, React 19, Material UI, FullCalendar y pruebas Playwright.                                         |
| `apps/backend/`    | Node.js 22, Express 5, Prisma 6.12, PostgreSQL, Supabase Auth, Gemini, correo y pruebas con Vitest/Supertest. |
| `packages/shared/` | Tipos, esquemas Zod y códigos de error compartidos.                                                           |
| `infra/`           | Docker Compose, guías de Vercel y Render, SQL de Supabase Cron y artefactos históricos de Azure.              |
| `docs/`            | Arquitectura, contratos, operación, costos y backlog.                                                         |

## Desarrollo local con Docker

Requiere Node.js 22.x (única versión soportada), npm y Docker Desktop con contenedores Linux. Las pruebas de backup incluidas en `npm test` requieren `pwsh` 7.4+ en PATH. Ver [validación de backups](docs/operations.md#backup). Ejecutar desde la raíz Git:

```sh
npm ci
npm run docker:dev
```

Abrir `http://localhost:3000/login`. La cuenta de prueba es `admin@turnosmart.test`, con la contraseña local indicada en la [guía de infraestructura](infra/README.md) o la configurada con `TS_SEED_PASSWORD` al crear la cuenta. Docker levanta PostgreSQL y Supabase Auth locales, aplica las migraciones y carga los datos de prueba. Ambas apps corren en el host con recarga en desarrollo.

## Desarrollo con un proyecto de Supabase

1. Ejecutar `npm ci` con Node.js 22 desde la raíz Git.
2. Copiar [la plantilla raíz](.env.example) a `apps/backend/.env` y [la plantilla del frontend](apps/frontend/.env.example) a `apps/frontend/.env.local`. Usar el mismo proyecto Supabase en ambas apps.
3. En el backend, completar `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `DATABASE_URL`, `DIRECT_URL` y `CORS_ORIGIN=http://localhost:3000`. Para Supabase Cloud, usar el pooler transaccional (6543, con `?pgbouncer=true`) para la API y conexión directa o pooler de sesión (5432) para migraciones. Codificar los caracteres especiales de la contraseña en las URLs.
4. En el frontend, completar `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` con la URL y la clave pública del mismo proyecto. `next dev` usa la API en `http://localhost:4000`. Los builds requieren además los dos orígenes HTTPS públicos de la plantilla, incluso si uno está inactivo.
5. Generar el cliente desde la raíz. Para consultar o aplicar migraciones **remotas**, usar el [workflow manual por entorno](docs/database-migrations.md); no ejecutar el seed ni comandos de desarrollo contra Production.

```sh
npm run prisma:generate --workspace=apps/backend
```

6. Iniciar sesión con ADMIN para crear un negocio e invitar a su OWNER desde el panel global. El OWNER acepta el token desde `/onboarding`. También se puede usar el [seed de desarrollo](apps/backend/prisma/README.md) con una base autorizada.
7. En terminales separadas, ejecutar `npm run dev:backend` y `npm run dev:frontend`. Ambos comandos compilan `packages/shared`.

Configurar `GEMINI_API_KEY` para habilitar las explicaciones. La [guía de operación](docs/operations.md#notificaciones-de-turnos) cubre los modos de correo, los enlaces firmados y el cron. Las claves privadas se configuran en el backend o en los almacenes de secretos del entorno.

| Ruta                                                     | Uso                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `/login`, `/onboarding`                                  | Acceso y aceptación de invitaciones de OWNER.                                   |
| `/register`, `/forgot-password`, `/reset-password`       | Cuenta para el invitado, verificación de correo y recuperación de contraseña.   |
| `/auth/callback`                                         | Destino de los enlaces de correo de Supabase Auth (vencidos o inválidos).       |
| `/`, `/appointments/[id]`                                | Agenda y detalle de turno.                                                      |
| `/customers`, `/services`, `/settings`, `/notifications` | Clientes, servicios y disponibilidad, configuración y centro de notificaciones. |
| `/turno/gestionar`                                       | Página pública que requiere un enlace válido para operar sobre un turno.        |
| API `/health`, `/ready`, `/metrics`                      | Estado del proceso, conectividad a PostgreSQL y métricas de la instancia.       |

Si `/ready` devuelve 503, revisar la conexión de la API a PostgreSQL. Si el backend registra `P2021`, comprobar las migraciones. Si el navegador bloquea la API por CORS, comprobar el origen exacto en `CORS_ORIGIN`.

## Pruebas y despliegue

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npm run test:config --workspace=apps/frontend
```

GitHub Actions valida pushes a `dev` y `main` y PRs hacia ambas ramas. También valida el schema Prisma y compila las dos apps. Las pruebas de integración con PostgreSQL y las pruebas de navegador tienen comandos y requisitos propios. [Guía de pruebas](tests/README.md)

Para configurar Preview o Production, consultar [Vercel](infra/vercel/README.md) y [Render](infra/render/README.md). La [publicación de Production](docs/production-release.md) ordena CI, backup, migraciones y backend/frontend del mismo SHA. Azure queda [archivado como antecedente](infra/azure/README.md).

## Documentación

- [Arquitectura](docs/architecture.md)
- [Contratos generales de la API](docs/contracts.md) y [servicios, disponibilidad y slots](docs/api-services-availability.md)
- [Operación y recorrido de demo](docs/operations.md)
- [Notificaciones de turnos](docs/notifications-plan.md)
- [Backlog](docs/backlog.md) y [costos](docs/costs.md)
- [Backend](apps/backend/README.md), [frontend](apps/frontend/README.md) y [contratos compartidos](packages/shared/README.md)
- [Registro de decisiones asistidas por IA](AI-DECISIONS.md) y [auditoría histórica](docs/repository-audit.md)

## Contribución

Usar ramas de trabajo desde `dev` y abrir PR hacia `dev`. Integrar `dev` a `main` mediante PR y **Create a merge commit**, sin squash/rebase ni borrar Dev. El candidato de publicación es el SHA del merge real. Usar Conventional Commits. Husky ejecuta lint-staged en pre-commit, Commitlint en commit-msg y typecheck en pre-push.
