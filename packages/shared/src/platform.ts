import { z } from 'zod';
import { timezone } from './identity.js';

export type OwnerInvitationStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';

export interface PlatformBusinessDto {
  id: string;
  name: string;
  timezone: string;
  active: boolean;
  createdAt: string;
  ownerCount: number;
  pendingInvitationCount: number;
}

export interface PlatformOwnerDto {
  id: string;
  email: string;
  fullName: string | null;
  active: boolean;
  businessId: string;
  createdAt: string;
}

export interface OwnerInvitationDto {
  id: string;
  businessId: string;
  businessName: string;
  email: string;
  status: OwnerInvitationStatus;
  expiresAt: string;
  createdAt: string;
  inviteUrl?: string;
}

export const createPlatformBusinessSchema = z.object({
  name: z.string().trim().min(2).max(120),
  timezone,
});
export type CreatePlatformBusinessRequest = z.input<typeof createPlatformBusinessSchema>;

export const updatePlatformBusinessSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    timezone: timezone.optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'Debe informar al menos un campo',
  });
export type UpdatePlatformBusinessRequest = z.input<typeof updatePlatformBusinessSchema>;

export const inviteOwnerSchema = z.object({
  email: z.email(),
  expiresInDays: z.number().int().min(1).max(30).default(7),
});
export type InviteOwnerRequest = z.input<typeof inviteOwnerSchema>;

export const updateOwnerSchema = z
  .object({
    fullName: z.string().trim().min(1).max(120).nullable().optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'Debe informar al menos un campo',
  });
export type UpdateOwnerRequest = z.input<typeof updateOwnerSchema>;

export const acceptOwnerInvitationSchema = z.object({
  token: z.string().min(32).max(512),
  fullName: z.string().trim().min(1).max(120).optional(),
});
export type AcceptOwnerInvitationRequest = z.input<typeof acceptOwnerInvitationSchema>;
