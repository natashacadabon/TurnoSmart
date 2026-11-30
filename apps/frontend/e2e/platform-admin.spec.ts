import { expect, test, type Page, type Route } from '@playwright/test';

async function setup(page: Page, role: 'ADMIN' | 'INVITED' | 'OWNER' = 'ADMIN') {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value: string) => sessionStorage.setItem('test-clipboard', value),
      },
    }),
  );
  let accepted = false;
  let acceptanceCount = 0;
  let emailVerified = true;
  const registrations: { email: string; data: { full_name: string } }[] = [];
  let acceptedName: string | undefined;
  let failed = false;
  let invitationId = 1;
  const user = {
    id: '00000000-0000-4000-8000-000000000003',
    email: 'owner@example.test',
    app_metadata: {},
    user_metadata: { full_name: '' },
    aud: 'authenticated',
    created_at: '2026-01-01T00:00:00Z',
  };
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.fixture`;
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, apikey, x-client-info, x-supabase-api-version',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  };
  const respond = (route: Route, json: object, status = 200) =>
    route.fulfill({ json, status, headers });
  const longEmail = `${'propietario'.repeat(5)}@example.test`;
  const business = {
    id: '00000000-0000-4000-8000-000000000004',
    name: 'Consultorio Sur',
    timezone: 'UTC',
    active: true,
    createdAt: user.created_at,
    owner: null,
    owners: [{ id: user.id, email: longEmail, fullName: null, active: true }],
    pendingInvitations: 1,
  };
  const invitation = () => ({
    id: `invitation-${invitationId}`,
    businessId: business.id,
    email: 'owner@example.test',
    fullName: null,
    status: 'PENDING',
    createdAt: user.created_at,
    expiresAt: '2099-01-01T00:00:00Z',
  });
  await page.route(/\/auth\/v1\/signup(\?.*)?$/, (route) => {
    const body = route.request().postDataJSON();
    registrations.push({ email: body.email, data: body.data });
    expect(JSON.stringify(body)).not.toContain('invitation-secret');
    user.user_metadata.full_name = body.data.full_name;
    emailVerified = false;
    return respond(route, user);
  });
  await page.route(/\/auth\/v1\/(token|user)(\?.*)?$/, (route) => {
    if (route.request().url().includes('/token') && !emailVerified)
      return respond(
        route,
        { code: 400, error_code: 'email_not_confirmed', msg: 'Email not confirmed' },
        400,
      );
    return respond(
      route,
      route.request().url().includes('/token')
        ? {
            access_token: token,
            refresh_token: 'fixture',
            expires_in: 3600,
            token_type: 'bearer',
            user,
          }
        : user,
    );
  });
  await page.route(/\/api\/.*$/, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/me')
      return respond(route, {
        onboarded: role === 'OWNER' || accepted,
        platformAdmin: role === 'ADMIN',
        accountDisabled: false,
        user,
        profile: { id: user.id, fullName: 'Operadora', role: role === 'ADMIN' ? 'ADMIN' : 'OWNER' },
        business,
      });
    if (path === '/api/admin/owner-invitations/accept') {
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON().token).toBe('invitation-secret');
      acceptanceCount++;
      acceptedName = route.request().postDataJSON().fullName;
      accepted = true;
      return respond(route, {});
    }
    if (path === '/api/admin/businesses') return respond(route, [business]);
    if (
      path.endsWith('/resend') ||
      (path.endsWith('/invitations') && route.request().method() === 'POST')
    ) {
      invitationId++;
      if (failed)
        return respond(
          route,
          {
            error: {
              code: 'INTERNAL_ERROR',
              message:
                'La invitación quedó guardada, pero no se pudo confirmar el envío del correo.',
              requestId: 'fixture-error',
            },
          },
          500,
        );
      return respond(route, { ...invitation(), token: 'new-token' });
    }
    if (path.endsWith('/invitations')) return respond(route, [invitation()]);
    return respond(route, {
      data: [],
      items: [],
      unreadCount: 0,
      meta: { total: 0 },
      nextCursor: null,
    });
  });
  return {
    registrations,
    verifyEmail: () => {
      emailVerified = true;
    },
    acceptanceCount: () => acceptanceCount,
    acceptedName: () => acceptedName,
    failDelivery: () => {
      failed = true;
    },
    login: async () => {
      await page.getByRole('textbox', { name: 'Email', exact: true }).fill(user.email);
      await page.getByRole('textbox', { name: 'Contraseña', exact: true }).fill('fixture-password');
      await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
    },
  };
}

for (const width of [1366, 375]) {
  test(`panel global e invitaciones sin overflow a ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 768 });
    const ctx = await setup(page);
    await page.goto('/login');
    await ctx.login();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole('heading', { name: 'Invitaciones', exact: true })).toBeVisible();
    await expect(page.getByText('Pendiente', { exact: true })).toHaveCount(1);
    await page.getByRole('textbox', { name: 'Email del OWNER' }).fill('owner@example.test');
    await page.getByRole('button', { name: 'Enviar invitación', exact: true }).click();
    await expect(page.getByText('Invitación enviada al proveedor de correo.')).toBeVisible();
    await page.getByRole('button', { name: 'Copiar token', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('Token copiado.');
    expect(await page.evaluate(() => sessionStorage.getItem('test-clipboard'))).toBe('new-token');
    await page.getByRole('button', { name: 'Reenviar', exact: true }).click();
    await expect(
      page.getByText('Nueva invitación enviada. Los tokens anteriores ya no son válidos.'),
    ).toBeVisible();
    await expect(page.getByText('Pendiente', { exact: true })).toHaveCount(1);
    await expect(page.getByRole('status')).toContainText('Nueva invitación enviada.');
    await page.getByRole('button', { name: 'Cerrar notificación' }).click();
    await expect(page.getByRole('status')).toHaveCount(0);
    await page.getByText('Token de invitación', { exact: true }).click();
    await expect(page.getByText('new-token', { exact: true })).toBeVisible();
    ctx.failDelivery();
    await page.getByRole('button', { name: 'Reenviar', exact: true }).click();
    await expect(page.getByText(/La invitación quedó guardada, pero/)).toBeVisible();
    await expect(page.getByText('new-token', { exact: true })).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`admin-${width}.png`), fullPage: true });
  });
}

test('el enlace conserva el token durante login y exige aceptación explícita', async ({ page }) => {
  const ctx = await setup(page, 'INVITED');
  await page.goto('/onboarding#token=invitation-secret');
  await expect(page).toHaveURL(/\/register$/);
  await page.getByRole('link', { name: 'Iniciá sesión', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await ctx.login();
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole('textbox', { name: 'Token de invitación' })).toHaveValue(
    'invitation-secret',
  );
  await page.getByRole('button', { name: 'Aceptar invitación', exact: true }).click();
  await expect(page).toHaveURL(/\/customers$/);
  expect(await page.evaluate(() => sessionStorage.getItem('owner-invitation-token'))).toBeNull();
});

test('una persona nueva se registra, verifica correo y después acepta el token', async ({
  page,
}) => {
  const ctx = await setup(page, 'INVITED');
  await page.goto('/onboarding#token=invitation-secret');
  await expect(page).toHaveURL(/\/register$/);
  await expect(page.getByRole('textbox', { name: 'Token de invitación' })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Nombre completo', exact: true }).fill('Lucía Demo');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill('owner@example.test');
  await page.getByRole('textbox', { name: 'Contraseña', exact: true }).fill('Invitada2026');
  await page
    .getByRole('textbox', { name: 'Repetí la contraseña', exact: true })
    .fill('Invitada2026');
  await page.getByRole('button', { name: 'Crear cuenta', exact: true }).click();
  await expect(page.getByTestId('register-sent')).toBeVisible();
  expect(ctx.registrations).toEqual([
    { email: 'owner@example.test', data: { full_name: 'Lucía Demo' } },
  ]);
  expect(ctx.acceptanceCount()).toBe(0);
  await page.getByRole('link', { name: 'Iniciá sesión', exact: true }).click();
  await ctx.login();
  await expect(
    page.getByText(
      'Tu correo todavía no está verificado. Abrí el enlace que te enviamos por correo.',
    ),
  ).toBeVisible();
  expect(ctx.acceptanceCount()).toBe(0);
  ctx.verifyEmail();
  await page.goto('/auth/callback?flow=verify');
  await expect(page).toHaveURL(/\/login\?verified=1$/);
  await ctx.login();
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole('textbox', { name: 'Token de invitación' })).toHaveValue(
    'invitation-secret',
  );
  await expect(page.getByRole('textbox', { name: 'Tu nombre (opcional)' })).toHaveValue(
    'Lucía Demo',
  );
  expect(ctx.acceptanceCount()).toBe(0);
  await page.getByRole('button', { name: 'Aceptar invitación', exact: true }).click();
  await expect(page).toHaveURL(/\/customers$/);
  expect(ctx.acceptanceCount()).toBe(1);
  expect(ctx.acceptedName()).toBe('Lucía Demo');
});

test('navbar conserva las secciones implementadas y oculta Predicciones y Reportes', async ({
  page,
}) => {
  const ctx = await setup(page, 'OWNER');
  await page.goto('/login');
  await ctx.login();
  await expect(page).toHaveURL(/\/customers$/);
  const nav = page.getByRole('navigation', { name: 'Secciones principales' });
  await expect(nav.getByRole('link', { name: 'Servicios', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: /Predicciones|Reportes/ })).toHaveCount(0);
});
