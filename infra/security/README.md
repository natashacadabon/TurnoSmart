# Gate de seguridad de imágenes Docker

Política vigente acordada por el equipo el 2026-11-30. Se conservan Node 22
bookworm-slim fijado por digest, los Dockerfiles multi-stage, usuario no root,
dependencias mínimas y smokes existentes. No requiere reconstruir las imágenes
para evaluar un cambio de política. No se activa ningún despliegue.

| Hallazgo                                            | Resultado                                               |
| --------------------------------------------------- | ------------------------------------------------------- |
| UNKNOWN, LOW, MEDIUM                                | Informativo, incluso si existe parche                   |
| HIGH sin parche disponible                          | Advertencia, no bloquea                                 |
| HIGH o CRITICAL con parche disponible               | Bloquea, sin excepción                                  |
| CRITICAL sin parche disponible                      | Bloquea salvo excepción individual vigente y verificada |
| Secreto de cualquier severidad                      | Bloquea siempre                                         |
| Escaneo fallido, JSON inválido o reporte incompleto | Bloquea siempre                                         |

No se usan filtros `--severity` ni `--ignore-unfixed`. Trivy genera JSON completo
con `vuln,secret` y `--list-all-pkgs`. Su `--exit-code 0` permite entregar ese
reporte al gate; un fallo de ejecución de Trivy sigue devolviendo un error y
detiene el helper. El gate devuelve 1 si hay bloqueantes. CI conserva ese resultado.

Los reportes sanitizados conservan **todos** los hallazgos, sus versiones,
severidades, parches y clasificación. Los secretos se contabilizan sin publicar
coincidencias ni fragmentos de código. El JSON crudo y la lista de archivos
permanecen temporales; sólo `*.sanitized.json` se publica como artefacto.

## Excepción específica: CVE-2023-45853

[Debian Security Tracker](https://security-tracker.debian.org/tracker/CVE-2023-45853)
indica que el código afectado es contrib/minizip y que zlib de Bookworm no lo compila.
La excepción en `exceptions.json` se limita a:

- CVE-2023-45853, paquete `zlib1g`, versión `1:1.2.13.dfsg-1+deb12u1`.
- Debian 12.15, arquitectura amd64, usuario predeterminado `node`/UID 1000.
- Revisión: 2026-11-30. Vencimiento: **2026-12-14 a las 00:00 UTC**.
- Ausencia de MiniZip/libminizip/pyminizip en paquetes y nombres de archivos.

Cada escaneo carga la imagen exportada, crea un contenedor **sin iniciarlo** y
lista su filesystem. No ejecuta entrypoint, healthcheck ni código de la imagen.
Se valida el ID Trivy y se exige que la referencia cargada tenga exactamente las
mismas capas de filesystem del reporte, también en Docker Desktop/containerd.
Si aparece MiniZip, cambia el contexto, aparece un parche o vence la revisión,
el crítico vuelve a bloquear. Sin inventario de archivos no se aplica la excepción.
La revisión temporal no significa que todos los CVE estén corregidos.

Para otros críticos no hay exclusión genérica. Una nueva excepción necesita
evidencia primaria, alcance exacto y una condición verificable implementada y probada
en el gate. Fechas futuras, inválidas o plazos superiores a 30 días se rechazan.

## Evaluar imágenes existentes

Desde la raíz, con Docker Linux, Node 22, Bash y tar disponibles:

```bash
node --test infra/security/docker-gate.smoke.mjs
docker save -o /ruta/temporal/frontend.tar <imagen-frontend-existente>
bash infra/security/trivy-scan.sh /ruta/temporal/frontend.tar frontend /ruta/reportes
docker save -o /ruta/temporal/backend.tar <imagen-backend-existente>
bash infra/security/trivy-scan.sh /ruta/temporal/backend.tar backend /ruta/reportes
```

`TRIVY_CACHE_DIR` permite reutilizar una caché local; por defecto se utiliza el
directorio temporal del runner. No contiene ni necesita credenciales de proveedores.
`.local/` continúa ignorado por Git y por los contextos de las imágenes.
No eliminar esa carpeta para obtener un resultado diferente del gate.

## Resultado local — 2026-11-30

**GO para este gate con la política acordada**, no certificación de ausencia de CVE
ni autorización de despliegue. Se reutilizaron las imágenes Bookworm existentes:

| Imagen                                  | Bloqueantes | HIGH sin parche (advertencias) | CRITICAL con excepción | Secretos | Salida |
| --------------------------------------- | ----------: | -----------------------------: | ---------------------: | -------: | -----: |
| `turnosmart-frontend:bookworm-security` |           0 |                             32 |                      1 |        0 |      0 |
| `turnosmart-backend:production-check`   |           0 |                             32 |                      1 |        0 |      0 |

En cada reporte permanecen las **255 detecciones**: 15 UNKNOWN, 97 LOW, 110 MEDIUM,
32 HIGH y 1 CRITICAL. La ausencia de MiniZip en archivos y paquetes se verificó
para ambas imágenes. No se borró ningún hallazgo para obtener el resultado.

IDs de configuración registrados por Trivy:

- Frontend: `sha256:e565d0f8a93762b61cb4e7e2d9f2eb3f56d4c79d78c91432f651afaf528726de`.
- Backend: `sha256:dd454dac92539c841ca2a4fbe045691b51c59776da5eb8ed9a7f4bfac0c34f74`.

Trivy 0.76.2 fijado por digest, DB actualizada el 2026-11-30. Los 17 tests del gate
pasaron, incluidos reportes incompletos, inventarios OS malformados, aparición de
MiniZip/parches, secretos y fechas inválidas/futuras/vencidas. Los errores iniciales
de acceso a caché en Git Bash y resolución de digest de Docker Desktop bloquearon
la ejecución; se corrigió la compatibilidad del helper y los dos escaneos finales
aprobaron. No se ejecutaron builds, suites funcionales ni despliegues con este ajuste.

Los HIGH sin parche siguen abiertos como advertencias y deben revisarse al actualizar
las imágenes. La excepción crítica vence el 2026-12-14: si sigue presente el hallazgo,
el gate bloqueará hasta una nueva evaluación. Los resultados locales no actualizan
el CI de la PR: estos cambios aún requieren publicación y ejecución remota autorizadas.
