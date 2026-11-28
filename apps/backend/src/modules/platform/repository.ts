import { createHash, randomBytes } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import type {
  InviteOwnerRequest,
  OwnerInvitationDto,
  PlatformBusinessDto,
  PlatformOwnerDto,
  UpdateOwnerRequest,
  UpdatePlatformBusinessRequest,
} from '@turnosmart/shared';
import { AppError, notFound } from '../../lib/errors.js';

const invitationUrl = (token: string) =>
  `/owner/invitations/accept?token=${encodeURIComponent(token)}`;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const normalizeEmail = (email: string) => email.trim().toLowerCase();

const businessSelect = {
  id: true,
  name: true,
  timezone: true,
  active: true,
  createdAt: true,
  _count: {
    select: {
      profiles: { where: { role: 'OWNER', active: true } },
      ownerInvitations: { where: { status: 'PENDING', expiresAt: { gt: new Date() } } },
    },
  },
} as const;

type PlatformBusiness = Prisma.BusinessGetPayload<{ select: typeof businessSelect }>;

function toBusinessDto(business: PlatformBusiness): PlatformBusinessDto {
  return {
    id: business.id,
    name: business.name,
    timezone: business.timezone,
    active: business.active,
    createdAt: business.createdAt.toISOString(),
    ownerCount: business._count.profiles,
    pendingInvitationCount: business._count.ownerInvitations,
  };
}

function toOwnerDto(owner: {
  id: string;
  email: string;
  fullName: string | null;
  active: boolean;
  businessId: string | null;
  createdAt: Date;
}): PlatformOwnerDto {
  if (!owner.businessId) throw new AppError('INTERNAL_ERROR', 'El OWNER no tiene negocio asociado');
  return {
    id: owner.id,
    email: owner.email,
    fullName: owner.fullName,
    active: owner.active,
    businessId: owner.businessId,
    createdAt: owner.createdAt.toISOString(),
  };
}

function toInvitationDto(
  invitation: {
    id: string;
    businessId: string;
    email: string;
    status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
    expiresAt: Date;
    createdAt: Date;
    business: { name: string };
  },
  token?: string,
): OwnerInvitationDto {
  return {
    id: invitation.id,
    businessId: invitation.businessId,
    businessName: invitation.business.name,
    email: invitation.email,
    status: invitation.status,
    expiresAt: invitation.expiresAt.toISOString(),
    createdAt: invitation.createdAt.toISOString(),
    ...(token ? { inviteUrl: invitationUrl(token) } : {}),
  };
}

export interface PlatformRepository {
  listBusinesses(): Promise<PlatformBusinessDto[]>;
  createBusiness(input: { name: string; timezone: string }): Promise<PlatformBusinessDto>;
  updateBusiness(id: string, input: UpdatePlatformBusinessRequest): Promise<PlatformBusinessDto>;
  listOwners(businessId: string): Promise<PlatformOwnerDto[]>;
  updateOwner(
    businessId: string,
    ownerId: string,
    input: UpdateOwnerRequest,
  ): Promise<PlatformOwnerDto>;
  listInvitations(businessId: string): Promise<OwnerInvitationDto[]>;
  createInvitation(
    adminId: string,
    businessId: string,
    input: InviteOwnerRequest,
  ): Promise<OwnerInvitationDto>;
  resendInvitation(invitationId: string): Promise<OwnerInvitationDto>;
  revokeInvitation(invitationId: string): Promise<OwnerInvitationDto>;
  previewInvitation(token: string): Promise<OwnerInvitationDto | null>;
  acceptInvitation(
    userId: string,
    email: string,
    token: string,
    fullName?: string,
  ): Promise<{ owner: PlatformOwnerDto; business: { id: string; name: string; timezone: string } }>;
}

export class PrismaPlatformRepository implements PlatformRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listBusinesses(): Promise<PlatformBusinessDto[]> {
    const businesses = await this.prisma.business.findMany({
      orderBy: { createdAt: 'asc' },
      select: businessSelect,
    });
    return businesses.map(toBusinessDto);
  }

  async createBusiness(input: { name: string; timezone: string }): Promise<PlatformBusinessDto> {
    const business = await this.prisma.business.create({
      data: { name: input.name, timezone: input.timezone },
      select: { id: true },
    });
    return toBusinessDto(await this.getBusiness(business.id));
  }

  async updateBusiness(
    id: string,
    input: UpdatePlatformBusinessRequest,
  ): Promise<PlatformBusinessDto> {
    try {
      const business = await this.prisma.business.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        },
        select: { id: true },
      });
      return toBusinessDto(await this.getBusiness(business.id));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw notFound('Negocio');
      }
      throw error;
    }
  }

  private async getBusiness(id: string): Promise<PlatformBusiness> {
    const business = await this.prisma.business.findUnique({
      where: { id },
      select: businessSelect,
    });
    if (!business) throw notFound('Negocio');
    return business;
  }

  async listOwners(businessId: string): Promise<PlatformOwnerDto[]> {
    const owners = await this.prisma.profile.findMany({
      where: { businessId, role: 'OWNER' },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        email: true,
        fullName: true,
        active: true,
        businessId: true,
        createdAt: true,
      },
    });
    return owners.map(toOwnerDto);
  }

  async updateOwner(
    businessId: string,
    ownerId: string,
    input: UpdateOwnerRequest,
  ): Promise<PlatformOwnerDto> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM businesses WHERE id = ${businessId}::uuid FOR UPDATE`;
      const owner = await tx.profile.findFirst({
        where: { id: ownerId, businessId, role: 'OWNER' },
        select: {
          id: true,
          email: true,
          fullName: true,
          active: true,
          businessId: true,
          createdAt: true,
        },
      });
      if (!owner) throw notFound('OWNER');

      if (input.active === false && owner.active) {
        const activeOwners = await tx.profile.count({
          where: { businessId, role: 'OWNER', active: true },
        });
        if (activeOwners <= 1)
          throw new AppError('CONFLICT', 'No se puede desactivar el último OWNER del negocio');
      }

      const updated = await tx.profile.update({
        where: { id: ownerId },
        data: {
          ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          active: true,
          businessId: true,
          createdAt: true,
        },
      });
      return toOwnerDto(updated);
    });
  }

  async listInvitations(businessId: string): Promise<OwnerInvitationDto[]> {
    const now = new Date();
    await this.prisma.ownerInvitation.updateMany({
      where: { businessId, status: 'PENDING', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
    const invitations = await this.prisma.ownerInvitation.findMany({
      where: { businessId },
      orderBy: { createdAt: 'desc' },
      include: { business: { select: { name: true } } },
    });
    return invitations.map((invitation) => toInvitationDto(invitation));
  }

  async createInvitation(
    adminId: string,
    businessId: string,
    input: InviteOwnerRequest,
  ): Promise<OwnerInvitationDto> {
    const email = normalizeEmail(input.email);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + (input.expiresInDays ?? 7) * 86_400_000);

    return this.prisma.$transaction(async (tx) => {
      const business = await tx.business.findUnique({
        where: { id: businessId },
        select: { id: true, name: true, active: true },
      });
      if (!business) throw notFound('Negocio');
      if (!business.active)
        throw new AppError('CONFLICT', 'No se puede invitar un OWNER a un negocio inactivo');

      const existingOwner = await tx.profile.findFirst({
        where: { businessId, role: 'OWNER', email: { equals: email, mode: 'insensitive' } },
        select: { id: true },
      });
      if (existingOwner)
        throw new AppError('CONFLICT', 'El email ya pertenece a un OWNER del negocio');

      await tx.ownerInvitation.updateMany({
        where: { businessId, email: { equals: email, mode: 'insensitive' }, status: 'PENDING' },
        data: { status: 'REVOKED', revokedAt: new Date() },
      });
      const invitation = await tx.ownerInvitation.create({
        data: {
          businessId,
          email,
          tokenHash: hashToken(token),
          expiresAt,
          createdById: adminId,
        },
        include: { business: { select: { name: true } } },
      });
      return toInvitationDto(invitation, token);
    });
  }

  private async getInvitation(invitationId: string) {
    const invitation = await this.prisma.ownerInvitation.findUnique({
      where: { id: invitationId },
      include: { business: { select: { name: true } } },
    });
    if (!invitation) throw notFound('Invitación');
    return invitation;
  }

  async resendInvitation(invitationId: string): Promise<OwnerInvitationDto> {
    const token = randomBytes(32).toString('base64url');
    const invitation = await this.getInvitation(invitationId);
    if (invitation.status === 'ACCEPTED')
      throw new AppError('CONFLICT', 'No se puede reenviar una invitación aceptada');
    const updated = await this.prisma.ownerInvitation.update({
      where: { id: invitationId },
      data: {
        status: 'PENDING',
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
        revokedAt: null,
      },
      include: { business: { select: { name: true } } },
    });
    return toInvitationDto(updated, token);
  }

  async revokeInvitation(invitationId: string): Promise<OwnerInvitationDto> {
    const invitation = await this.getInvitation(invitationId);
    if (invitation.status !== 'PENDING') return toInvitationDto(invitation);
    const updated = await this.prisma.ownerInvitation.update({
      where: { id: invitationId },
      data: { status: 'REVOKED', revokedAt: new Date() },
      include: { business: { select: { name: true } } },
    });
    return toInvitationDto(updated);
  }

  async previewInvitation(token: string): Promise<OwnerInvitationDto | null> {
    const invitation = await this.prisma.ownerInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { business: { select: { name: true, active: true } } },
    });
    if (!invitation) return null;
    if (invitation.status === 'PENDING' && invitation.expiresAt <= new Date()) {
      const expired = await this.prisma.ownerInvitation.update({
        where: { id: invitation.id },
        data: { status: 'EXPIRED' },
        include: { business: { select: { name: true } } },
      });
      return toInvitationDto(expired);
    }
    return toInvitationDto(invitation);
  }

  async acceptInvitation(userId: string, email: string, token: string, fullName?: string) {
    const normalizedEmail = normalizeEmail(email);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM owner_invitations WHERE token_hash = ${hashToken(token)} FOR UPDATE`;
      const invitation = await tx.ownerInvitation.findUnique({
        where: { tokenHash: hashToken(token) },
        include: { business: { select: { id: true, name: true, timezone: true, active: true } } },
      });
      if (!invitation) throw new AppError('NOT_FOUND', 'Invitación inválida o inexistente');
      if (invitation.status !== 'PENDING' || invitation.expiresAt <= new Date())
        throw new AppError('CONFLICT', 'La invitación está vencida o ya no está disponible');
      if (!invitation.business.active)
        throw new AppError('CONFLICT', 'El negocio asociado a la invitación está inactivo');
      if (invitation.email.toLowerCase() !== normalizedEmail)
        throw new AppError('FORBIDDEN', 'La invitación no corresponde al email autenticado');

      const existingProfile = await tx.profile.findUnique({
        where: { id: userId },
        select: { id: true },
      });
      if (existingProfile) throw new AppError('CONFLICT', 'La cuenta ya pertenece a la plataforma');

      const owner = await tx.profile.create({
        data: {
          id: userId,
          email: normalizedEmail,
          fullName: fullName ?? null,
          role: 'OWNER',
          active: true,
          businessId: invitation.businessId,
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          active: true,
          businessId: true,
          createdAt: true,
        },
      });
      await tx.ownerInvitation.update({
        where: { id: invitation.id },
        data: { status: 'ACCEPTED', acceptedAt: new Date() },
      });
      return {
        owner: toOwnerDto(owner),
        business: {
          id: invitation.business.id,
          name: invitation.business.name,
          timezone: invitation.business.timezone,
        },
      };
    });
  }
}
