'use client';

import KeyRoundedIcon from '@mui/icons-material/KeyRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import { Alert, Button, CircularProgress, Stack, TextField, Typography } from '@mui/material';
import type { MeResponse } from '@turnosmart/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { AuthLayout } from '@/components/AuthLayout';
import { AuthErrorAlert } from '@/components/AuthErrorAlert';
import { useAuth } from '@/components/AuthProvider';
import { softDangerButtonSx } from '@/components/ui';
import { api, errorMessage, fieldErrors } from '@/lib/api';

const subscribeNoop = () => () => {};
const invitationHash = () => {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  try {
    return token ?? window.sessionStorage.getItem('owner-invitation-token') ?? '';
  } catch {
    return token ?? '';
  }
};

export default function OnboardingPage() {
  const { status, session, me, refreshMe, signOut } = useAuth();
  const router = useRouter();
  const [form, setForm] = useState<{ token: string | null; fullName: string | null }>({
    token: null,
    fullName: null,
  });
  const receivedToken = useSyncExternalStore(subscribeNoop, invitationHash, () => '');
  const token = form.token ?? receivedToken;
  const registeredName = session?.user.user_metadata?.full_name;
  const fullName = form.fullName ?? (typeof registeredName === 'string' ? registeredName : '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (status === 'signedOut') {
      try {
        if (token) window.sessionStorage.setItem('owner-invitation-token', token);
      } catch {
        /* El correo incluye el token para copiarlo manualmente. */
      }
      router.replace(token ? '/register' : '/login');
    }
    if (me?.platformAdmin) router.replace('/admin');
    if (me?.onboarded) router.replace('/customers');
  }, [status, me, router, token]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrors({});
    setError(null);
    try {
      await api<MeResponse>('/api/admin/owner-invitations/accept', {
        method: 'POST',
        body: { token, ...(fullName.trim() ? { fullName: fullName.trim() } : {}) },
      });
      try {
        window.sessionStorage.removeItem('owner-invitation-token');
      } catch {
        /* No impide la aceptación. */
      }
      window.history.replaceState(null, '', window.location.pathname);
      await refreshMe();
      router.replace('/customers');
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (status !== 'signedIn')
    return (
      <AuthLayout>
        <Stack spacing={2} sx={{ alignItems: 'center' }}>
          <CircularProgress aria-label="Preparando invitación" />
          <Typography>Preparando tu acceso…</Typography>
        </Stack>
      </AuthLayout>
    );

  return (
    <AuthLayout>
      {me?.accountDisabled ? (
        <Stack spacing={2.5}>
          <div>
            <Typography variant="overline" color="error">
              Cuenta desactivada
            </Typography>
            <Typography variant="h1">Acceso temporalmente bloqueado</Typography>
            <Typography color="text.secondary" sx={{ mt: 0.5 }}>
              Tu acceso al negocio {me.business.name} está desactivado. Contactá al administrador de
              la plataforma para volver a habilitarlo.
            </Typography>
          </div>
          <Alert severity="warning">
            No podés aceptar otra invitación mientras tu cuenta actual siga desactivada.
          </Alert>
          <Button
            onClick={signOut}
            variant="outlined"
            startIcon={<LogoutRoundedIcon />}
            sx={softDangerButtonSx}
          >
            Salir
          </Button>
        </Stack>
      ) : (
        <Stack component="form" spacing={2.5} onSubmit={onSubmit}>
          <div>
            <Typography variant="overline" color="primary">
              Paso 2 · Aceptar invitación
            </Typography>
            <Typography variant="h1">Unirte a un negocio</Typography>
            <Typography color="text.secondary" sx={{ mt: 0.5 }}>
              Ingresá el token que te entregó el administrador de la plataforma. El negocio y tu rol
              OWNER ya están definidos por esa invitación.
            </Typography>
          </div>
          {error && <AuthErrorAlert>{error}</AuthErrorAlert>}
          <TextField
            label="Token de invitación"
            placeholder="Pegá el token recibido"
            required
            autoFocus
            value={token}
            error={!!errors.token}
            helperText={errors.token}
            onChange={(e) => setForm({ ...form, token: e.target.value })}
            slotProps={{
              input: { startAdornment: <KeyRoundedIcon sx={{ mr: 1, color: 'text.secondary' }} /> },
            }}
          />
          <TextField
            label="Tu nombre (opcional)"
            value={fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
          />
          <Button type="submit" variant="contained" disabled={submitting}>
            {submitting ? 'Validando…' : 'Aceptar invitación'}
          </Button>
          <Button
            onClick={signOut}
            variant="outlined"
            startIcon={<LogoutRoundedIcon />}
            sx={softDangerButtonSx}
          >
            Salir y usar otra cuenta
          </Button>
        </Stack>
      )}
    </AuthLayout>
  );
}
