'use client';

import AddBusinessRoundedIcon from '@mui/icons-material/AddBusinessRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DomainRoundedIcon from '@mui/icons-material/DomainRounded';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import MailOutlineRoundedIcon from '@mui/icons-material/MailOutlineRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import ToggleOnRoundedIcon from '@mui/icons-material/ToggleOnRounded';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Snackbar,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useMemo, useState } from 'react';
import type { OwnerInvitationDto, PlatformBusinessDto, PlatformOwnerDto } from '@turnosmart/shared';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/components/AuthProvider';
import { Brand, NameAvatar } from '@/components/ui';
import { softDangerButtonSx } from '@/components/ui';

type DialogKind = 'business' | 'invitation' | null;

export default function AdminPage() {
  const { status, me, signOut } = useAuth();
  const [businesses, setBusinesses] = useState<PlatformBusinessDto[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [owners, setOwners] = useState<PlatformOwnerDto[]>([]);
  const [invitations, setInvitations] = useState<OwnerInvitationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [businessName, setBusinessName] = useState('');
  const [businessTimezone, setBusinessTimezone] = useState('America/Argentina/Buenos_Aires');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [expiresInDays, setExpiresInDays] = useState('7');
  const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const selectedBusiness = useMemo(
    () => businesses.find((business) => business.id === selectedId) ?? null,
    [businesses, selectedId],
  );
  const isAdmin = Boolean(me && 'platformAdmin' in me && me.platformAdmin);

  async function loadBusinesses(selectFirst = false) {
    setLoading(true);
    try {
      const rows = await api<PlatformBusinessDto[]>('/api/platform/businesses');
      setBusinesses(rows);
      setSelectedId((current) =>
        selectFirst || !current || !rows.some((business) => business.id === current)
          ? (rows[0]?.id ?? '')
          : current,
      );
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function loadDetails(businessId: string) {
    if (!businessId) {
      setOwners([]);
      setInvitations([]);
      return;
    }
    setDetailLoading(true);
    try {
      const [ownerRows, invitationRows] = await Promise.all([
        api<PlatformOwnerDto[]>(`/api/platform/businesses/${businessId}/owners`),
        api<OwnerInvitationDto[]>(`/api/platform/businesses/${businessId}/invitations`),
      ]);
      setOwners(ownerRows);
      setInvitations(invitationRows);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDetailLoading(false);
    }
  }

  useEffect(() => {
    if (status === 'signedIn' && isAdmin) void Promise.resolve().then(() => loadBusinesses(true));
  }, [status, isAdmin]);

  useEffect(() => {
    if (status === 'signedIn' && isAdmin)
      void Promise.resolve().then(() => loadDetails(selectedId));
  }, [status, isAdmin, selectedId]);

  async function createBusiness() {
    setSaving(true);
    try {
      const created = await api<PlatformBusinessDto>('/api/platform/businesses', {
        method: 'POST',
        body: { name: businessName, timezone: businessTimezone },
      });
      setBusinesses((rows) => [...rows, created]);
      setSelectedId(created.id);
      setBusinessName('');
      setDialog(null);
      setNotice('Negocio creado. Ahora podés invitar a su OWNER.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleBusiness() {
    if (!selectedBusiness) return;
    setSaving(true);
    try {
      const updated = await api<PlatformBusinessDto>(
        `/api/platform/businesses/${selectedBusiness.id}`,
        {
          method: 'PATCH',
          body: { active: !selectedBusiness.active },
        },
      );
      setBusinesses((rows) => rows.map((row) => (row.id === updated.id ? updated : row)));
      setNotice(updated.active ? 'Negocio activado.' : 'Negocio desactivado.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function inviteOwner() {
    if (!selectedBusiness) return;
    setSaving(true);
    try {
      const invitation = await api<OwnerInvitationDto>(
        `/api/platform/businesses/${selectedBusiness.id}/invitations`,
        {
          method: 'POST',
          body: { email: ownerEmail, expiresInDays: Number(expiresInDays) },
        },
      );
      setInvitations((rows) => [invitation, ...rows]);
      setLastInviteUrl(invitation.inviteUrl ?? null);
      setOwnerEmail('');
      setDialog(null);
      setNotice('Invitación creada. Copiá el enlace para enviárselo al OWNER.');
      await loadBusinesses();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function invitationAction(id: string, action: 'resend' | 'revoke') {
    try {
      const invitation = await api<OwnerInvitationDto>(
        `/api/platform/invitations/${id}/${action}`,
        {
          method: 'POST',
        },
      );
      setInvitations((rows) => rows.map((row) => (row.id === id ? invitation : row)));
      if (invitation.inviteUrl) setLastInviteUrl(invitation.inviteUrl);
      setNotice(action === 'resend' ? 'Invitación reenviada.' : 'Invitación revocada.');
      await loadBusinesses();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function toggleOwner(owner: PlatformOwnerDto) {
    try {
      const updated = await api<PlatformOwnerDto>(
        `/api/platform/businesses/${owner.businessId}/owners/${owner.id}`,
        { method: 'PATCH', body: { active: !owner.active } },
      );
      setOwners((rows) => rows.map((row) => (row.id === updated.id ? updated : row)));
      setNotice(updated.active ? 'OWNER activado.' : 'OWNER desactivado.');
      await loadBusinesses();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (status !== 'signedIn' || !me) {
    return <AdminLoading />;
  }
  if (!isAdmin) {
    return (
      <AdminMessage
        title="Acceso restringido"
        detail="Esta sección es exclusiva del administrador global."
      />
    );
  }

  return (
    <Box
      sx={{ minHeight: '100vh', bgcolor: '#f8fafc', px: { xs: 2, md: 5 }, py: { xs: 2.5, md: 4 } }}
    >
      <Stack sx={{ maxWidth: 1440, mx: 'auto', gap: 3 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          sx={{ justifyContent: 'space-between', gap: 2, alignItems: { sm: 'center' } }}
        >
          <Brand />
          <Stack direction="row" sx={{ gap: 1, alignItems: 'center' }}>
            <Chip
              icon={<DomainRoundedIcon />}
              label="Administración de plataforma"
              variant="outlined"
            />
            <Button
              onClick={() => void signOut()}
              variant="outlined"
              size="small"
              startIcon={<LogoutRoundedIcon />}
              sx={softDangerButtonSx}
            >
              Cerrar sesión
            </Button>
          </Stack>
        </Stack>

        <Stack
          direction={{ xs: 'column', md: 'row' }}
          sx={{ justifyContent: 'space-between', gap: 2, alignItems: { md: 'flex-end' } }}
        >
          <Box>
            <Typography variant="overline">Panel global</Typography>
            <Typography variant="h1">Negocios y OWNERS</Typography>
            <Typography color="text.secondary">
              Alta y administración de los negocios de TurnoSmart.
            </Typography>
          </Box>
          <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap' }}>
            <Button
              variant="outlined"
              startIcon={<RefreshRoundedIcon />}
              onClick={() => void loadBusinesses()}
              disabled={loading}
            >
              Actualizar
            </Button>
            <Button
              variant="contained"
              startIcon={<AddBusinessRoundedIcon />}
              onClick={() => setDialog('business')}
            >
              Nuevo negocio
            </Button>
          </Stack>
        </Stack>

        {error && (
          <Alert severity="error" onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {loading ? (
          <CircularProgress aria-label="Cargando negocios" />
        ) : businesses.length === 0 ? (
          <Card>
            <CardContent>
              <Typography color="text.secondary">Todavía no hay negocios registrados.</Typography>
            </CardContent>
          </Card>
        ) : (
          <Stack direction={{ xs: 'column', lg: 'row' }} sx={{ gap: 2.5, alignItems: 'stretch' }}>
            <Card sx={{ flex: '0 0 390px', minWidth: 0 }}>
              <CardContent>
                <Typography variant="h2" sx={{ mb: 2 }}>
                  Negocios
                </Typography>
                <FormControl fullWidth>
                  <InputLabel id="business-label">Negocio seleccionado</InputLabel>
                  <Select
                    labelId="business-label"
                    label="Negocio seleccionado"
                    value={selectedId}
                    onChange={(event) => setSelectedId(event.target.value)}
                  >
                    {businesses.map((business) => (
                      <MenuItem key={business.id} value={business.id}>
                        {business.name}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
                {selectedBusiness && (
                  <Stack sx={{ gap: 1.5, mt: 2.5 }}>
                    <Stack
                      direction="row"
                      sx={{ justifyContent: 'space-between', alignItems: 'center' }}
                    >
                      <Typography color="text.secondary">Estado</Typography>
                      <Chip
                        size="small"
                        label={selectedBusiness.active ? 'Activo' : 'Inactivo'}
                        color={selectedBusiness.active ? 'success' : 'default'}
                      />
                    </Stack>
                    <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
                      <Typography color="text.secondary">Zona horaria</Typography>
                      <Typography>{selectedBusiness.timezone}</Typography>
                    </Stack>
                    <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
                      <Typography color="text.secondary">OWNERS activos</Typography>
                      <Typography>{selectedBusiness.ownerCount}</Typography>
                    </Stack>
                    <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
                      <Typography color="text.secondary">Invitaciones pendientes</Typography>
                      <Typography>{selectedBusiness.pendingInvitationCount}</Typography>
                    </Stack>
                    <Divider sx={{ my: 1 }} />
                    <Button
                      variant="outlined"
                      color={selectedBusiness.active ? 'error' : 'primary'}
                      startIcon={<ToggleOnRoundedIcon />}
                      onClick={() => void toggleBusiness()}
                      disabled={saving}
                    >
                      {selectedBusiness.active ? 'Desactivar negocio' : 'Activar negocio'}
                    </Button>
                  </Stack>
                )}
              </CardContent>
            </Card>

            <Stack sx={{ flex: 1, minWidth: 0, gap: 2.5 }}>
              <Card>
                <CardContent>
                  <Stack
                    direction="row"
                    sx={{ justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}
                  >
                    <Box>
                      <Typography variant="h2">OWNERS</Typography>
                      <Typography variant="body2" color="text.secondary">
                        Personas que administran la operación del negocio.
                      </Typography>
                    </Box>
                    <Button
                      variant="contained"
                      size="small"
                      startIcon={<SendRoundedIcon />}
                      onClick={() => setDialog('invitation')}
                      disabled={!selectedBusiness?.active}
                    >
                      Invitar OWNER
                    </Button>
                  </Stack>
                  {detailLoading ? (
                    <CircularProgress size={24} />
                  ) : (
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell>Persona</TableCell>
                          <TableCell>Estado</TableCell>
                          <TableCell align="right">Acción</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {owners.map((owner) => (
                          <TableRow key={owner.id}>
                            <TableCell>
                              <Stack direction="row" sx={{ gap: 1, alignItems: 'center' }}>
                                <NameAvatar name={owner.fullName ?? owner.email} size={32} />
                                <Box>
                                  <Typography variant="body2" sx={{ fontWeight: 650 }}>
                                    {owner.fullName ?? 'Sin nombre'}
                                  </Typography>
                                  <Typography variant="caption" color="text.secondary">
                                    {owner.email}
                                  </Typography>
                                </Box>
                              </Stack>
                            </TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                label={owner.active ? 'Activo' : 'Desactivado'}
                                color={owner.active ? 'success' : 'default'}
                              />
                            </TableCell>
                            <TableCell align="right">
                              <Button size="small" onClick={() => void toggleOwner(owner)}>
                                {owner.active ? 'Desactivar' : 'Activar'}
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardContent>
                  <Typography variant="h2" sx={{ mb: 0.5 }}>
                    Invitaciones
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                    Los enlaces vencidos dejan de ser válidos automáticamente.
                  </Typography>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Email</TableCell>
                        <TableCell>Estado</TableCell>
                        <TableCell>Vence</TableCell>
                        <TableCell align="right">Acciones</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {invitations.map((invitation) => (
                        <TableRow key={invitation.id}>
                          <TableCell>{invitation.email}</TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              label={invitation.status}
                              color={
                                invitation.status === 'PENDING'
                                  ? 'warning'
                                  : invitation.status === 'ACCEPTED'
                                    ? 'success'
                                    : 'default'
                              }
                            />
                          </TableCell>
                          <TableCell>
                            {new Date(invitation.expiresAt).toLocaleDateString('es-AR')}
                          </TableCell>
                          <TableCell align="right">
                            <Stack direction="row" sx={{ justifyContent: 'flex-end', gap: 0.5 }}>
                              {invitation.status !== 'ACCEPTED' && (
                                <Button
                                  size="small"
                                  onClick={() => void invitationAction(invitation.id, 'resend')}
                                >
                                  Reenviar
                                </Button>
                              )}
                              {invitation.status === 'PENDING' && (
                                <Button
                                  size="small"
                                  color="error"
                                  onClick={() => void invitationAction(invitation.id, 'revoke')}
                                >
                                  Revocar
                                </Button>
                              )}
                            </Stack>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </Stack>
          </Stack>
        )}
      </Stack>

      {lastInviteUrl && (
        <Snackbar
          open
          autoHideDuration={null}
          onClose={() => setLastInviteUrl(null)}
          message={
            <Stack direction="row" sx={{ gap: 1, alignItems: 'center' }}>
              <Typography variant="body2">Enlace: {lastInviteUrl}</Typography>
              <Button
                color="inherit"
                size="small"
                startIcon={<ContentCopyRoundedIcon />}
                onClick={() => void navigator.clipboard?.writeText(lastInviteUrl)}
              >
                Copiar
              </Button>
            </Stack>
          }
        />
      )}
      <Snackbar
        open={Boolean(notice)}
        autoHideDuration={4000}
        onClose={() => setNotice(null)}
        message={notice}
      />
      <BusinessDialog
        open={dialog === 'business'}
        name={businessName}
        timezone={businessTimezone}
        saving={saving}
        onName={setBusinessName}
        onTimezone={setBusinessTimezone}
        onClose={() => setDialog(null)}
        onSave={() => void createBusiness()}
      />
      <InvitationDialog
        open={dialog === 'invitation'}
        email={ownerEmail}
        expiresInDays={expiresInDays}
        saving={saving}
        onEmail={setOwnerEmail}
        onExpires={setExpiresInDays}
        onClose={() => setDialog(null)}
        onSave={() => void inviteOwner()}
      />
    </Box>
  );
}

function BusinessDialog(props: {
  open: boolean;
  name: string;
  timezone: string;
  saving: boolean;
  onName: (value: string) => void;
  onTimezone: (value: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  return (
    <Dialog open={props.open} onClose={props.onClose} fullWidth maxWidth="xs">
      <DialogTitle>Nuevo negocio</DialogTitle>
      <DialogContent>
        <Stack sx={{ gap: 2, pt: 1 }}>
          <TextField
            label="Nombre"
            value={props.name}
            onChange={(event) => props.onName(event.target.value)}
            autoFocus
          />
          <TextField
            label="Zona horaria IANA"
            value={props.timezone}
            onChange={(event) => props.onTimezone(event.target.value)}
            helperText="Ejemplo: America/Argentina/Buenos_Aires"
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Cancelar</Button>
        <Button
          variant="contained"
          onClick={props.onSave}
          disabled={props.saving || !props.name.trim()}
        >
          {props.saving ? 'Creando…' : 'Crear negocio'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function InvitationDialog(props: {
  open: boolean;
  email: string;
  expiresInDays: string;
  saving: boolean;
  onEmail: (value: string) => void;
  onExpires: (value: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  return (
    <Dialog open={props.open} onClose={props.onClose} fullWidth maxWidth="xs">
      <DialogTitle>Invitar OWNER</DialogTitle>
      <DialogContent>
        <Stack sx={{ gap: 2, pt: 1 }}>
          <TextField
            label="Email del OWNER"
            type="email"
            value={props.email}
            onChange={(event) => props.onEmail(event.target.value)}
            autoFocus
            slotProps={{
              input: {
                startAdornment: <MailOutlineRoundedIcon sx={{ mr: 1, color: 'text.secondary' }} />,
              },
            }}
          />
          <TextField
            label="Vigencia (días)"
            type="number"
            value={props.expiresInDays}
            onChange={(event) => props.onExpires(event.target.value)}
            slotProps={{ htmlInput: { min: 1, max: 30 } }}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Cancelar</Button>
        <Button
          variant="contained"
          onClick={props.onSave}
          disabled={props.saving || !props.email.trim()}
        >
          {props.saving ? 'Enviando…' : 'Crear invitación'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function AdminLoading() {
  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
      <CircularProgress aria-label="Cargando" />
    </Box>
  );
}
function AdminMessage({ title, detail }: { title: string; detail: string }) {
  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 3 }}>
      <Alert severity="error">
        <Typography sx={{ fontWeight: 700 }}>{title}</Typography>
        {detail}
      </Alert>
    </Box>
  );
}
