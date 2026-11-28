export type AppointmentStatus = 'SCHEDULED' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export * from './services.js';
export * from './availability.js';
export * from './slots.js';
// Contratos compartidos entre frontend y backend (A01). Cada módulo edita su propio archivo.
export * from './errors.js';
export * from './identity.js';
export * from './platform.js';
export * from './customers.js';
export * from './appointments.js';
export * from './notifications.js';
export * from './email-templates.js';
