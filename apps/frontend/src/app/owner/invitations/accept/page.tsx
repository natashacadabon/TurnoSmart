'use client';

import CheckCircleOutlineRoundedIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import LoginRoundedIcon from '@mui/icons-material/LoginRounded';
import { Alert, Button, CircularProgress, Stack, TextField, Typography } from '@mui/material';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import type { OwnerInvitationDto } from '@turnosmart/shared';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/components/AuthProvider';
import { AuthLayout } from '@/components/AuthLayout';

function AcceptInvitationContent() {
  const { status, me, refreshMe } = useAuth();
  const params = useSearchParams();
  const router = useRouter();
  const token = params.get('token') ?? '';
  const [invitation, setInvitation] = useState<OwnerInvitationDto | null>(null);
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!token) return;
    void api<OwnerInvitationDto>(
      `/api/owner-invitations/preview?token=${encodeURIComponent(token)}`,
    )
      .then(setInvitation)
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [token]);

  async function accept() {
    setSaving(true);
    try {
      await api('/api/owner-invitations/accept', {
        method: 'POST',
        body: { token, ...(fullName.trim() ? { fullName: fullName.trim() } : {}) },
      });
      await refreshMe();
      router.replace('/customers');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (!token) return <Alert severity="error">El enlace no contiene un token de invitación.</Alert>;
  if (loading) return <CircularProgress aria-label="Validando invitación" />;
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!invitation) return <Alert severity="error">No se pudo validar la invitación.</Alert>;
  if (status !== 'signedIn') {
    return (
      <Stack sx={{ gap: 2, alignItems: 'center', textAlign: 'center' }}>
        <LoginRoundedIcon color="primary" sx={{ fontSize: 42 }} />
        <Typography variant="h1">Invitación para {invitation.businessName}</Typography>
        <Typography color="text.secondary">
          Iniciá sesión con {invitation.email} para aceptar la invitación.
        </Typography>
        <Button
          variant="contained"
          onClick={() => router.push(`/login?invite=${encodeURIComponent(token)}`)}
        >
          Iniciar sesión
        </Button>
      </Stack>
    );
  }
  if (me && ('platformAdmin' in me || me.onboarded))
    return <Alert severity="info">Esta cuenta ya tiene un perfil en TurnoSmart.</Alert>;

  return (
    <Stack sx={{ gap: 2.5 }}>
      <CheckCircleOutlineRoundedIcon color="primary" sx={{ fontSize: 48 }} />
      <div>
        <Typography variant="h1">Unite a {invitation.businessName}</Typography>
        <Typography color="text.secondary">
          Vas a administrar la operación como OWNER con {invitation.email}.
        </Typography>
      </div>
      <TextField
        label="Nombre completo (opcional)"
        value={fullName}
        onChange={(event) => setFullName(event.target.value)}
        autoFocus
      />
      <Button variant="contained" onClick={() => void accept()} disabled={saving}>
        {saving ? 'Activando cuenta…' : 'Aceptar invitación'}
      </Button>
    </Stack>
  );
}

export default function AcceptInvitationPage() {
  return (
    <AuthLayout>
      <Suspense fallback={<CircularProgress aria-label="Cargando invitación" />}>
        <AcceptInvitationContent />
      </Suspense>
    </AuthLayout>
  );
}
