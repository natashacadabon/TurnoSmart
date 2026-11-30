import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaAdminRepository } from '../../src/modules/admin/repository.js';
import { ResendEmailProvider } from '../../src/modules/notifications/email-provider.js';
import { buildTestApp } from '../fakes.js';

describe('panel ADMIN global', () => {
  it('crea negocios, invita OWNER y acepta la invitación', async () => {
    const ctx = buildTestApp();
    const admin = ctx.verifier.addUser();
    ctx.identity.addMember(admin.id, 'ignored-business-id', 'ADMIN');
    const adminAuth = { Authorization: `Bearer ${admin.token}` };

    const created = await request(ctx.app)
      .post('/api/admin/businesses')
      .set(adminAuth)
      .send({ name: 'Clínica Central', timezone: 'America/Argentina/Buenos_Aires' });
    expect(created.status).toBe(201);
    const businessId = created.body.id as string;

    const owner = ctx.verifier.addUser(undefined, 'owner@example.com');
    const invitation = await request(ctx.app)
      .post(`/api/admin/businesses/${businessId}/invitations`)
      .set(adminAuth)
      .send({ email: 'owner@example.com', fullName: 'Owner Central' });
    expect(invitation.status).toBe(201);
    expect(invitation.body.token).toEqual(expect.any(String));

    const accepted = await request(ctx.app)
      .post('/api/admin/owner-invitations/accept')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ token: invitation.body.token });
    expect(accepted.status).toBe(201);
    expect(accepted.body).toMatchObject({
      onboarded: true,
      platformAdmin: false,
      profile: { role: 'OWNER' },
      business: { id: businessId, name: 'Clínica Central' },
    });

    const deactivateLastOwner = await request(ctx.app)
      .patch(`/api/admin/businesses/${businessId}/owners/${accepted.body.profile.id}`)
      .set(adminAuth)
      .send({ active: false });
    expect(deactivateLastOwner.status).toBe(409);
  });

  it('bloquea el panel global para OWNER y bloquea la operación para ADMIN', async () => {
    const ctx = buildTestApp();
    const owner = ctx.verifier.addUser();
    ctx.identity.addMember(owner.id, 'owner-business', 'OWNER');
    const admin = ctx.verifier.addUser();
    ctx.identity.addMember(admin.id, 'ignored-business', 'ADMIN');

    expect(
      (
        await request(ctx.app)
          .get('/api/admin/businesses')
          .set({ Authorization: `Bearer ${owner.token}` })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(ctx.app)
          .get('/api/customers')
          .set({ Authorization: `Bearer ${admin.token}` })
      ).status,
    ).toBe(403);
  });
});

function invitationFixture(deliveryFails = false) {
  const rows: {
    id: string;
    businessId: string;
    email: string;
    fullName: string | null;
    tokenHash: string;
    status: string;
    expiresAt: Date;
    createdAt: Date;
  }[] = [];
  const queryRaw = vi.fn(async () => []);
  const business = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Estudio <Sur>',
    active: true,
  };
  const table = {
    updateMany: vi.fn(async ({ where, data }) => {
      for (const row of rows)
        if (
          row.businessId === where.businessId &&
          row.status === where.status &&
          (!where.email || row.email === where.email) &&
          (!where.expiresAt || row.expiresAt <= where.expiresAt.lte)
        )
          Object.assign(row, data);
      return { count: 1 };
    }),
    create: vi.fn(async ({ data }) => {
      const row = {
        ...data,
        id: `invitation-${rows.length}`,
        status: 'PENDING',
        createdAt: new Date(),
      };
      rows.push(row);
      return row;
    }),
    findFirst: vi.fn(
      async ({ where }) =>
        rows.find((row) => row.id === where.id && row.businessId === where.businessId) ?? null,
    ),
    findMany: vi.fn(async ({ where, distinct }) => {
      const result = rows.filter((row) => row.businessId === where.businessId).toReversed();
      return distinct
        ? result.filter((row, i) => result.findIndex((other) => other.email === row.email) === i)
        : result;
    }),
  };
  const prisma = {
    business: { findUnique: vi.fn(async () => business) },
    profile: { findFirst: vi.fn(async () => null) },
    ownerInvitation: table,
    $transaction: vi.fn(async (run) => run({ ownerInvitation: table, $queryRaw: queryRaw })),
  };
  const fetchEmail = vi.fn(
    async (_url: string | URL | Request, _options?: RequestInit) =>
      new Response(
        JSON.stringify(
          deliveryFails
            ? { name: 'validation_error' }
            : { id: '00000000-0000-4000-8000-000000000002' },
        ),
        { status: deliveryFails ? 503 : 200 },
      ),
  );
  const provider = new ResendEmailProvider('test-secret-not-logged', fetchEmail);
  const config = {
    provider,
    from: 'TurnoSmart <mail@example.test>',
    frontendUrl: 'https://frontend.example.test/turno/gestionar',
  };
  return {
    repository: new PrismaAdminRepository(prisma as unknown as PrismaClient, config),
    prisma,
    rows,
    fetchEmail,
    business,
    queryRaw,
  };
}

describe('invitaciones con correo real del repositorio (proveedor simulado)', () => {
  it('envía enlace y token por Resend, escapa HTML y usa idempotencia por invitación', async () => {
    const ctx = invitationFixture();
    const invitation = await ctx.repository.inviteOwner(ctx.business.id, {
      email: ' OWNER@example.com ',
      fullName: 'Owner',
    });
    const options = ctx.fetchEmail.mock.calls[0]![1] as RequestInit;
    const message = JSON.parse(options.body as string);
    expect(message.to).toBe('owner@example.com');
    expect(message.html).toContain('Estudio &lt;Sur&gt;');
    expect(message.text).toContain(
      `https://frontend.example.test/onboarding#token=${invitation.token}`,
    );
    expect(message.text).toContain(invitation.token);
    expect(options.headers).toMatchObject({
      'Idempotency-Key': `owner-invitation:${invitation.id}`,
    });
    expect(ctx.rows[0]!.tokenHash).toBe(
      createHash('sha256').update(invitation.token!).digest('hex'),
    );
    expect(ctx.rows[0]!).not.toHaveProperty('token');
    expect(ctx.queryRaw).toHaveBeenCalledOnce();
  });

  it('reenvía, revoca el token anterior y lista sólo la última sin borrar el historial', async () => {
    const ctx = invitationFixture();
    const old = await ctx.repository.inviteOwner(ctx.business.id, {
      email: 'owner@example.com',
      fullName: null,
    });
    const next = await ctx.repository.resendInvitation(ctx.business.id, old.id);
    expect(next.token).not.toBe(old.token);
    expect(ctx.rows).toHaveLength(2);
    expect(ctx.rows[0]!.status).toBe('REVOKED');
    expect(ctx.rows[1]!.status).toBe('PENDING');
    expect(await ctx.repository.listInvitations(ctx.business.id)).toHaveLength(1);
    expect(ctx.prisma.ownerInvitation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { businessId: ctx.business.id } }),
    );
    expect(ctx.fetchEmail).toHaveBeenCalledTimes(2);
  });

  it('informa el fallo del proveedor y conserva una invitación que puede reenviarse', async () => {
    const ctx = invitationFixture(true);
    await expect(
      ctx.repository.inviteOwner(ctx.business.id, { email: 'owner@example.com', fullName: null }),
    ).rejects.toThrow('La invitación quedó guardada');
    expect(ctx.rows).toHaveLength(1);
    expect(ctx.rows[0]!.status).toBe('PENDING');
  });

  it('sin proveedor no crea ni revoca invitaciones', async () => {
    const ctx = invitationFixture();
    const repository = new PrismaAdminRepository(ctx.prisma as unknown as PrismaClient);
    await expect(
      repository.inviteOwner(ctx.business.id, { email: 'owner@example.com', fullName: null }),
    ).rejects.toThrow('no está configurado');
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('no reenvía invitaciones aceptadas ni de otro negocio', async () => {
    const ctx = invitationFixture();
    const old = await ctx.repository.inviteOwner(ctx.business.id, {
      email: 'owner@example.com',
      fullName: null,
    });
    ctx.rows[0]!.status = 'ACCEPTED';
    await expect(ctx.repository.resendInvitation(ctx.business.id, old.id)).rejects.toThrow(
      'ya fue aceptada',
    );
    await expect(ctx.repository.resendInvitation('other-business', old.id)).rejects.toThrow(
      'no encontrada',
    );
    expect(ctx.fetchEmail).toHaveBeenCalledOnce();
  });

  it('prioriza la invitación vigente frente a una revocada con fecha posterior', async () => {
    const ctx = invitationFixture();
    const first = await ctx.repository.inviteOwner(ctx.business.id, {
      email: 'owner@example.com',
      fullName: null,
    });
    await ctx.repository.resendInvitation(ctx.business.id, first.id);
    ctx.prisma.ownerInvitation.findMany.mockResolvedValueOnce([ctx.rows[0]!, ctx.rows[1]!]);
    const listed = await ctx.repository.listInvitations(ctx.business.id);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.id).toBe(ctx.rows[1]!.id);
  });

  it('no permite enviar invitaciones desde una cuenta OWNER', async () => {
    const fixture = invitationFixture();
    const ctx = buildTestApp({ admin: fixture.repository });
    const owner = ctx.verifier.addUser();
    ctx.identity.addMember(owner.id, fixture.business.id, 'OWNER');
    const result = await request(ctx.app)
      .post(`/api/admin/businesses/${fixture.business.id}/invitations`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ email: 'owner@example.com' });
    expect(result.status).toBe(403);
    expect(fixture.fetchEmail).not.toHaveBeenCalled();
  });
});
