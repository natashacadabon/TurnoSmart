import { AppError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { EmailDeliveryError, type EmailProvider } from '../notifications/email-provider.js';
import type { OwnerInvitationRecord } from './repository.js';

export interface InvitationEmail {
  provider: EmailProvider;
  from: string;
  frontendUrl: string;
}

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );

export async function sendInvitationEmail(
  config: InvitationEmail,
  invitation: OwnerInvitationRecord,
  business: string,
) {
  const url = new URL('/onboarding', config.frontendUrl);
  // El fragmento no se transmite al servidor ni en el Referer.
  url.hash = new URLSearchParams({ token: invitation.token! }).toString();
  const subject = 'Tu invitación a TurnoSmart';
  const instructions =
    'Creá tu cuenta o iniciá sesión con este mismo email. Después abrí el enlace y confirmá la invitación. Si necesitás registrarte, verificá primero tu correo. El enlace no acepta la invitación automáticamente.';
  const text = `${subject}\nTe invitaron como propietario/a de ${business}.\n${instructions}\nAceptar invitación: ${url.href}\nToken: ${invitation.token}\nVence: ${invitation.expiresAt.toISOString()}\nUsá únicamente la invitación más reciente.\nTurnoSmart`;
  try {
    await config.provider.send(
      {
        from: config.from,
        to: invitation.email,
        subject,
        text,
        html: `<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:#f3f4f6;font-family:Arial,sans-serif;color:#172554"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px"><tr><td style="padding:24px;border-top:5px solid #2563eb"><h1 style="font-size:24px;margin:0 0 16px">${subject}</h1><p>Te invitaron como propietario/a de <strong>${escape(business)}</strong>.</p><p style="line-height:1.6">${instructions}</p><p style="margin:24px 0"><a href="${escape(url.href)}" style="display:block;background:#2563eb;color:#ffffff;text-align:center;padding:14px 12px;border-radius:8px;text-decoration:none">Aceptar invitación</a></p><p style="font-size:13px">También podés copiar este token en la pantalla de aceptación:</p><p style="padding:12px;background:#f3f4f6;word-break:break-all;font-family:monospace">${escape(invitation.token!)}</p><p style="font-size:13px;color:#475569">Vence: ${invitation.expiresAt.toISOString().slice(0, 10)} (UTC). Usá únicamente la invitación más reciente.</p><p style="font-size:12px;color:#64748b">TurnoSmart · Gestión de turnos</p></td></tr></table></td></tr></table></body></html>`,
      },
      `owner-invitation:${invitation.id}`,
    );
  } catch (error) {
    logger.warn('owner_invitation_email_failed', {
      invitationId: invitation.id,
      code: error instanceof EmailDeliveryError ? error.code : 'EMAIL_DELIVERY_FAILED',
    });
    throw new AppError(
      'INTERNAL_ERROR',
      'La invitación quedó guardada, pero no se pudo confirmar el envío del correo. Usá Reenviar para generar una nueva invitación e intentar nuevamente.',
    );
  }
}
