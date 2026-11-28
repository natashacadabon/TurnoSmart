import { Router } from 'express';
import {
  acceptOwnerInvitationSchema,
  createPlatformBusinessSchema,
  inviteOwnerSchema,
  updateOwnerSchema,
  updatePlatformBusinessSchema,
} from '@turnosmart/shared';
import { authenticate, requirePlatformAdmin, type TokenVerifier } from '../../middleware/auth.js';
import { AppError } from '../../lib/errors.js';
import { omitUndefined, parse, parseId } from '../../lib/http.js';
import type { IdentityRepository } from '../identity/repository.js';
import type { PlatformRepository } from './repository.js';

export function platformRouter(deps: {
  verifier: TokenVerifier;
  identity: IdentityRepository;
  platform: PlatformRepository;
}): Router {
  const router = Router();
  const admin = [authenticate(deps.verifier), requirePlatformAdmin(deps.identity)];

  router.get('/businesses', ...admin, async (_req, res) => {
    res.json(await deps.platform.listBusinesses());
  });

  router.post('/businesses', ...admin, async (req, res) => {
    const input = parse(createPlatformBusinessSchema, req.body);
    res.status(201).json(await deps.platform.createBusiness(input));
  });

  router.patch('/businesses/:businessId', ...admin, async (req, res) => {
    const input = parse(updatePlatformBusinessSchema, req.body);
    res.json(await deps.platform.updateBusiness(parseId(req.params.businessId, 'Negocio'), input));
  });

  router.get('/businesses/:businessId/owners', ...admin, async (req, res) => {
    res.json(await deps.platform.listOwners(parseId(req.params.businessId, 'Negocio')));
  });

  router.patch('/businesses/:businessId/owners/:ownerId', ...admin, async (req, res) => {
    const input = parse(updateOwnerSchema, req.body);
    res.json(
      await deps.platform.updateOwner(
        parseId(req.params.businessId, 'Negocio'),
        parseId(req.params.ownerId, 'OWNER'),
        omitUndefined(input),
      ),
    );
  });

  router.get('/businesses/:businessId/invitations', ...admin, async (req, res) => {
    res.json(await deps.platform.listInvitations(parseId(req.params.businessId, 'Negocio')));
  });

  router.post('/businesses/:businessId/invitations', ...admin, async (req, res) => {
    const input = parse(inviteOwnerSchema, req.body);
    res
      .status(201)
      .json(
        await deps.platform.createInvitation(
          req.platformAdmin!.userId,
          parseId(req.params.businessId, 'Negocio'),
          input,
        ),
      );
  });

  router.post('/invitations/:invitationId/resend', ...admin, async (req, res) => {
    res.json(await deps.platform.resendInvitation(parseId(req.params.invitationId, 'Invitación')));
  });

  router.post('/invitations/:invitationId/revoke', ...admin, async (req, res) => {
    res.json(await deps.platform.revokeInvitation(parseId(req.params.invitationId, 'Invitación')));
  });

  return router;
}

export function ownerInvitationRouter(deps: {
  verifier: TokenVerifier;
  platform: PlatformRepository;
}): Router {
  const router = Router();
  const auth = authenticate(deps.verifier);

  router.get('/preview', async (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    if (!token) throw new AppError('VALIDATION_ERROR', 'Falta el token de invitación');
    const invitation = await deps.platform.previewInvitation(token);
    if (!invitation) throw new AppError('NOT_FOUND', 'Invitación inválida o inexistente');
    res.set('Cache-Control', 'no-store').json(invitation);
  });

  router.post('/accept', auth, async (req, res) => {
    const input = parse(acceptOwnerInvitationSchema, req.body);
    if (!req.user!.email)
      throw new AppError('VALIDATION_ERROR', 'La cuenta de Auth no tiene email');
    res
      .status(201)
      .json(
        await deps.platform.acceptInvitation(
          req.user!.id,
          req.user!.email,
          input.token,
          input.fullName,
        ),
      );
  });

  return router;
}
