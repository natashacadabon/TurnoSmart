'use client';

import AddBusinessRoundedIcon from '@mui/icons-material/AddBusinessRounded';
import BlockRoundedIcon from '@mui/icons-material/BlockRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import EmailRoundedIcon from '@mui/icons-material/EmailRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CardActionArea,
  Tooltip,
  Chip,
  CircularProgress,
  Divider,
  IconButton,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { AdminBusinessDto, OwnerInvitationDto } from '@turnosmart/shared';
import { useEffect, useState } from 'react';
import { AuthLayout } from '@/components/AuthLayout';
import { useAuth } from '@/components/AuthProvider';
import { ToastViewport, useToastState } from '@/components/ToastProvider';
import { api, errorMessage } from '@/lib/api';
import { DEFAULT_TIMEZONE } from '@/lib/timezones';

const invitationStatus = {
  PENDING: { label: 'Pendiente', color: 'warning' },
  ACCEPTED: { label: 'Aceptada', color: 'success' },
  REVOKED: { label: 'Revocada', color: 'default' },
  EXPIRED: { label: 'Vencida', color: 'error' },
} as const;

export default function PlatformAdminPage() {
  const { me, status, signOut } = useAuth();
  const [businesses, setBusinesses] = useState<AdminBusinessDto[]>([]);
  const [selected, setSelected] = useState<AdminBusinessDto | null>(null);
  const [invitations, setInvitations] = useState<OwnerInvitationDto[]>([]);
  const [businessName, setBusinessName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { toast, notify, dismiss } = useToastState();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  async function loadBusinesses() {
    setLoading(true);
    try {
      const rows = await api<AdminBusinessDto[]>('/api/admin/businesses');
      setBusinesses(rows);
      setSelected((current) => rows.find((row) => row.id === current?.id) ?? rows[0] ?? null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function loadInvitations(business: AdminBusinessDto) {
    try {
      setInvitations(
        await api<OwnerInvitationDto[]>(`/api/admin/businesses/${business.id}/invitations`),
      );
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => {
    if (status !== 'signedIn' || !me?.platformAdmin) return;
    const timer = window.setTimeout(() => void loadBusinesses(), 0);
    return () => window.clearTimeout(timer);
  }, [status, me?.platformAdmin]);

  useEffect(() => {
    if (!selected) return;
    const timer = window.setTimeout(() => void loadInvitations(selected), 0);
    return () => window.clearTimeout(timer);
  }, [selected]);

  if (status !== 'signedIn' || !me?.platformAdmin) return null;

  async function createBusiness() {
    setSaving(true);
    setError(null);
    try {
      await api<AdminBusinessDto>('/api/admin/businesses', {
        method: 'POST',
        body: { name: businessName, timezone: DEFAULT_TIMEZONE },
      });
      setBusinessName('');
      notify('Negocio creado.');
      await loadBusinesses();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function inviteOwner() {
    if (!selected) return;
    setSaving(true);
    setError(null);
    setToken(null);
    dismiss();
    try {
      const invitation = await api<OwnerInvitationDto>(
        `/api/admin/businesses/${selected.id}/invitations`,
        { method: 'POST', body: { email: ownerEmail, fullName: ownerName || undefined } },
      );
      notify('Invitación enviada al proveedor de correo.', 'success', {
        action: { label: 'Copiar token', onClick: () => copyToken(invitation.token) },
      });
      setOwnerEmail('');
      setOwnerName('');
      setToken(invitation.token ?? null);
      await loadInvitations(selected);
      await loadBusinesses();
    } catch (err) {
      await loadInvitations(selected);
      await loadBusinesses();
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleBusiness() {
    if (!selected) return;
    setSaving(true);
    try {
      const updated = await api<AdminBusinessDto>(`/api/admin/businesses/${selected.id}`, {
        method: 'PATCH',
        body: { active: !selected.active },
      });
      setSelected(updated);
      await loadBusinesses();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function resendInvitation(invitation: OwnerInvitationDto) {
    if (!selected) return;
    setSaving(true);
    setError(null);
    dismiss();
    setToken(null);
    try {
      const next = await api<OwnerInvitationDto>(
        `/api/admin/businesses/${selected.id}/invitations/${invitation.id}/resend`,
        { method: 'POST' },
      );
      notify('Nueva invitación enviada. Los tokens anteriores ya no son válidos.', 'success', {
        action: { label: 'Copiar token', onClick: () => copyToken(next.token) },
      });
      setToken(next.token ?? null);
      await loadInvitations(selected);
      await loadBusinesses();
    } catch (err) {
      await loadInvitations(selected);
      await loadBusinesses();
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleOwner(ownerId: string, active: boolean) {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await api(`/api/admin/businesses/${selected.id}/owners/${ownerId}`, {
        method: 'PATCH',
        body: { active: !active },
      });
      await loadBusinesses();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function revokeInvitation(invitation: OwnerInvitationDto) {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await api<void>(`/api/admin/businesses/${selected.id}/invitations/${invitation.id}`, {
        method: 'DELETE',
      });
      setToken(null);
      dismiss();
      notify('Invitación revocada. El token ya no es válido.');
      await loadInvitations(selected);
      await loadBusinesses();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function copyToken(value = token) {
    try {
      if (value) await navigator.clipboard.writeText(value);
      notify('Token copiado. Compartilo sólo con la persona invitada.');
    } catch {
      notify('No se pudo copiar. Seleccioná y copiá el token manualmente.', 'error');
    }
  }

  return (
    <AuthLayout maxWidth={1440}>
      <Stack spacing={2} sx={{ width: '100%', minWidth: 0 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          sx={{ justifyContent: 'space-between', gap: 2 }}
        >
          <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <Typography variant="overline" color="primary">
              Administración global
            </Typography>
            <Typography variant="h1">Panel de plataforma</Typography>
            <Typography color="text.secondary" sx={{ mt: 0.5 }}>
              Gestioná negocios e invitá a sus OWNERS. Esta cuenta no accede a turnos ni datos
              operativos.
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} sx={{ alignSelf: { sm: 'flex-start' } }}>
            <Tooltip title="Actualizar negocios">
              <IconButton
                aria-label="Actualizar"
                onClick={() => {
                  setError(null);
                  void loadBusinesses();
                }}
                disabled={loading}
              >
                <RefreshRoundedIcon />
              </IconButton>
            </Tooltip>
            <Button
              startIcon={<LogoutRoundedIcon />}
              variant="outlined"
              onClick={() => void signOut()}
            >
              Salir
            </Button>
          </Stack>
        </Stack>

        {error && <Alert severity="error">{error}</Alert>}
        <ToastViewport toast={toast} dismiss={dismiss} />

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: {
              xs: 'minmax(0, 1fr)',
              lg: 'minmax(280px, 0.8fr) minmax(0, 1.4fr)',
            },
            gap: 2,
            alignItems: 'start',
          }}
        >
          <Stack spacing={2} sx={{ minWidth: 0 }}>
            <Card variant="outlined">
              <CardContent>
                <Stack spacing={2}>
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 0.5 }}
                  >
                    <AddBusinessRoundedIcon color="primary" />
                    <Typography variant="h2">Nuevo negocio</Typography>
                  </Stack>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                    <TextField
                      size="small"
                      fullWidth
                      label="Nombre del negocio"
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                    />
                    <Button
                      variant="contained"
                      onClick={() => void createBusiness()}
                      disabled={saving || !businessName.trim()}
                    >
                      Crear
                    </Button>
                  </Stack>
                </Stack>
              </CardContent>
            </Card>

            <Typography variant="h2">Negocios ({businesses.length})</Typography>
            {loading ? (
              <CircularProgress aria-label="Cargando negocios" />
            ) : businesses.length === 0 ? (
              <Alert severity="info">Todavía no hay negocios registrados.</Alert>
            ) : (
              <Stack spacing={1.5}>
                {businesses.map((business) => (
                  <Card
                    key={business.id}
                    variant={selected?.id === business.id ? 'elevation' : 'outlined'}
                    sx={{
                      border: '1px solid',
                      borderColor: selected?.id === business.id ? 'primary.main' : 'divider',
                      bgcolor: 'background.paper',
                      minWidth: 0,
                    }}
                  >
                    <CardActionArea
                      disabled={saving}
                      onClick={() => {
                        setSelected(business);
                        setToken(null);
                        dismiss();
                        setError(null);
                      }}
                    >
                      <CardContent sx={{ '&:last-child': { pb: 2 } }}>
                        <Stack
                          direction={{ xs: 'column', sm: 'row' }}
                          sx={{ justifyContent: 'space-between', gap: 1.5 }}
                        >
                          <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                            <Typography variant="h2">{business.name}</Typography>
                            <Typography variant="body2" color="text.secondary">
                              {business.owner
                                ? `${business.owner.fullName ?? 'OWNER'} · ${business.owner.email}`
                                : 'Sin OWNER asignado'}
                            </Typography>
                          </Box>
                          <Stack
                            direction="row"
                            spacing={1}
                            sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 0.5 }}
                          >
                            <Chip
                              size="small"
                              label={business.active ? 'Activo' : 'Inactivo'}
                              color={business.active ? 'success' : 'default'}
                              icon={
                                business.active ? <CheckCircleRoundedIcon /> : <BlockRoundedIcon />
                              }
                            />
                            <Chip
                              size="small"
                              label={`${business.pendingInvitations} pendientes`}
                              variant="outlined"
                            />
                          </Stack>
                        </Stack>
                      </CardContent>
                    </CardActionArea>
                  </Card>
                ))}
              </Stack>
            )}
          </Stack>
          {selected && (
            <Card variant="outlined" sx={{ minWidth: 0 }}>
              <CardContent>
                <Stack spacing={2.5}>
                  <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    sx={{ justifyContent: 'space-between', gap: 1 }}
                  >
                    <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                      <Typography variant="h2">Administrar {selected.name}</Typography>
                      <Typography color="text.secondary">
                        Zona horaria: {selected.timezone}
                      </Typography>
                    </Box>
                    <Button
                      variant="outlined"
                      onClick={() => void toggleBusiness()}
                      disabled={saving}
                    >
                      {selected.active ? 'Desactivar' : 'Activar'}
                    </Button>
                  </Stack>
                  <Divider />
                  <Stack spacing={1}>
                    <Typography variant="h2">Propietarios (OWNERS)</Typography>
                    {selected.owners.length === 0 ? (
                      <Typography color="text.secondary">Sin OWNER asignado.</Typography>
                    ) : (
                      selected.owners.map((owner) => (
                        <Stack
                          key={owner.id}
                          direction={{ xs: 'column', sm: 'row' }}
                          sx={{ justifyContent: 'space-between', alignItems: 'center', gap: 1 }}
                        >
                          <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>
                              {owner.fullName || 'Propietario/a'}
                            </Typography>
                            <Typography variant="body2" color="text.secondary">
                              {owner.email}
                            </Typography>
                          </Box>
                          <Stack
                            direction="row"
                            spacing={1}
                            sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 0.5 }}
                          >
                            <Chip
                              size="small"
                              label={owner.active ? 'Activo' : 'Inactivo'}
                              color={owner.active ? 'success' : 'default'}
                            />
                            <Button
                              size="small"
                              onClick={() => void toggleOwner(owner.id, owner.active)}
                              disabled={
                                saving ||
                                (owner.active &&
                                  selected.owners.filter((item) => item.active).length <= 1)
                              }
                            >
                              {owner.active ? 'Desactivar' : 'Activar'}
                            </Button>
                          </Stack>
                        </Stack>
                      ))
                    )}
                  </Stack>
                  <Divider />
                  <Stack spacing={1.5}>
                    <Typography variant="h2">Invitar propietario/a</Typography>
                    <Box
                      sx={{
                        display: 'grid',
                        gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '1fr 1fr' },
                        gap: 1.5,
                      }}
                    >
                      <TextField
                        size="small"
                        label="Email del OWNER"
                        type="email"
                        value={ownerEmail}
                        onChange={(e) => setOwnerEmail(e.target.value)}
                        slotProps={{
                          input: {
                            startAdornment: (
                              <EmailRoundedIcon sx={{ mr: 1, color: 'text.secondary' }} />
                            ),
                          },
                        }}
                      />
                      <TextField
                        size="small"
                        label="Nombre (opcional)"
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                      />
                    </Box>
                    <Button
                      variant="contained"
                      onClick={() => void inviteOwner()}
                      disabled={saving || !ownerEmail.trim()}
                    >
                      {saving ? 'Procesando…' : 'Enviar invitación'}
                    </Button>
                  </Stack>
                  <Divider />
                  <Stack spacing={1}>
                    <Typography variant="h2">Invitaciones</Typography>
                    {token && (
                      <Box
                        component="details"
                        sx={{
                          p: 1.5,
                          border: '1px solid',
                          borderColor: 'divider',
                          borderRadius: 1,
                        }}
                      >
                        <Box component="summary" sx={{ cursor: 'pointer', typography: 'body2' }}>
                          Token de invitación
                        </Box>
                        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mt: 1 }}>
                          <Box component="code" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                            {token}
                          </Box>
                          <Tooltip title="Copiar token de invitación">
                            <IconButton
                              aria-label="Copiar invitación"
                              onClick={() => void copyToken()}
                            >
                              <ContentCopyRoundedIcon />
                            </IconButton>
                          </Tooltip>
                        </Stack>
                      </Box>
                    )}
                    {invitations.length === 0 ? (
                      <Typography color="text.secondary">No hay invitaciones.</Typography>
                    ) : (
                      invitations.map((invitation) => (
                        <Stack
                          key={invitation.id}
                          direction="row"
                          sx={{
                            justifyContent: 'space-between',
                            gap: 1,
                            alignItems: 'center',
                            flexWrap: 'wrap',
                          }}
                        >
                          <Tooltip title={invitation.email}>
                            <Typography
                              variant="body2"
                              sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
                            >
                              {invitation.email}
                            </Typography>
                          </Tooltip>
                          <Stack
                            direction="row"
                            spacing={1}
                            sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 0.5 }}
                          >
                            <Chip size="small" {...invitationStatus[invitation.status]} />
                            <Button
                              size="small"
                              onClick={() => void resendInvitation(invitation)}
                              disabled={saving || invitation.status === 'ACCEPTED'}
                            >
                              Reenviar
                            </Button>
                            <Button
                              size="small"
                              color="error"
                              onClick={() => void revokeInvitation(invitation)}
                              disabled={saving || invitation.status !== 'PENDING'}
                            >
                              Revocar
                            </Button>
                          </Stack>
                        </Stack>
                      ))
                    )}
                  </Stack>
                </Stack>
              </CardContent>
            </Card>
          )}
        </Box>
      </Stack>
    </AuthLayout>
  );
}
