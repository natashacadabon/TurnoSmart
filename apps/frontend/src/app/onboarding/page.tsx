'use client';

import MailOutlineRoundedIcon from '@mui/icons-material/MailOutlineRounded';
import { Alert, Button, Stack, Typography } from '@mui/material';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { AuthLayout } from '@/components/AuthLayout';
import { useAuth } from '@/components/AuthProvider';

/** Las cuentas OWNER se habilitan desde el panel global mediante una invitación. */
export default function OnboardingPage() {
  const { status, me, signOut } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === 'signedOut') router.replace('/login');
    if (me && 'platformAdmin' in me && me.platformAdmin) router.replace('/admin');
    if (me?.onboarded) router.replace('/customers');
  }, [status, me, router]);

  return (
    <AuthLayout>
      <Stack spacing={2.5}>
        <div>
          <Typography variant="overline" color="primary">
            Cuenta pendiente
          </Typography>
          <Typography variant="h1">Necesitás una invitación</Typography>
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            Un administrador global debe crear tu negocio y enviarte un enlace para activar tu
            cuenta OWNER.
          </Typography>
        </div>
        <Alert severity="info" icon={<MailOutlineRoundedIcon />}>
          Revisá tu correo o pedile el enlace de invitación al administrador de TurnoSmart.
        </Alert>
        <Button onClick={() => void signOut()} variant="outlined" color="inherit">
          Salir y usar otra cuenta
        </Button>
      </Stack>
    </AuthLayout>
  );
}
