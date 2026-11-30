import { mkdirSync } from 'node:fs';

// /tmp es un tmpfs vacío con readonly: preparar sólo la caché, sin procesos hijos.
mkdirSync('/tmp/turnosmart-next-cache', { recursive: true, mode: 0o700 });
await import('./apps/frontend/server.js');
