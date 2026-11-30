import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate } from './docker-gate.mjs';

const now = new Date('2026-11-30T12:00:00Z');
const empty = { schemaVersion: 1, exceptions: [] };
const files = ['usr/bin/node', 'usr/lib/x86_64-linux-gnu/libz.so.1'];
const vuln = {
  VulnerabilityID: 'CVE-2023-45853',
  PkgName: 'zlib1g',
  InstalledVersion: '1:1.2.13.dfsg-1+deb12u1',
  Severity: 'CRITICAL',
};
const reviewed = {
  schemaVersion: 1,
  exceptions: [
    {
      id: vuln.VulnerabilityID,
      os: 'debian:12.15',
      architecture: 'amd64',
      reviewedOn: '2026-11-30',
      expiresOn: '2026-12-14',
      condition: 'minizip-absent',
      reason:
        'Debian no compila contrib/minizip en Bookworm; paquetes y archivos de la imagen no incluyen MiniZip.',
      evidence: 'https://security-tracker.debian.org/tracker/CVE-2023-45853',
      packages: [{ name: vuln.PkgName, version: vuln.InstalledVersion }],
    },
  ],
};
function report(vulnerabilities = [], secrets = []) {
  return {
    SchemaVersion: 2,
    ArtifactType: 'container_image',
    Metadata: {
      ImageID: 'sha256:' + 'a'.repeat(64),
      OS: { Family: 'debian', Name: '12.15' },
      ImageConfig: { architecture: 'amd64', config: { User: 'node' } },
    },
    Results: [
      {
        Class: 'os-pkgs',
        Type: 'debian',
        Packages: [{ Name: 'zlib1g', Version: vuln.InstalledVersion }],
        Vulnerabilities: vulnerabilities,
        Secrets: secrets,
      },
    ],
  };
}
const run = (r, policy = empty, paths = files) => evaluate(r, policy, now, paths);
for (const severity of ['UNKNOWN', 'LOW', 'MEDIUM'])
  test(severity + ' se conserva como informativo, también con parche', () => {
    for (const fixed of ['', '2.0']) {
      const result = run(report([{ ...vuln, Severity: severity, FixedVersion: fixed }]));
      assert(result.passed);
      assert.equal(result.findings.length, 1);
      assert.equal(result.findings[0].severity, severity);
      assert.equal(result.findings[0].disposition, 'informational');
    }
  });
test('HIGH sin parche es advertencia visible, sin requerir excepción', () => {
  const r = run(report([{ ...vuln, Severity: 'HIGH' }]));
  assert(r.passed);
  assert.equal(r.findings[0].disposition, 'warning-unfixed');
});
for (const severity of ['HIGH', 'CRITICAL'])
  test(severity + ' corregible siempre bloquea incluso con excepción', () => {
    const r = run(report([{ ...vuln, Severity: severity, FixedVersion: '2.0' }]), reviewed);
    assert(!r.passed);
    assert.equal(r.findings[0].disposition, 'blocked-fixable');
  });
test('CRITICAL sin parche bloquea sin revisión exacta y MiniZip ausente', () => {
  assert(!run(report([vuln])).passed);
  const r = run(report([vuln]), reviewed);
  assert(r.passed);
  assert.equal(r.findings[0].disposition, 'reviewed-critical-unfixed');
  assert(r.findings[0].reason);
  assert(r.findings[0].expiresOn);
  assert(!evaluate(report([vuln]), reviewed, now).passed);
  assert(!run(report([vuln]), reviewed, []).passed);
  for (const path of [
    'usr/lib/libminizip.so.1',
    'usr/bin/miniunz',
    'app/node_modules/minizip/index.js',
    'usr/lib/pyminizip.so',
  ])
    assert(!run(report([vuln]), reviewed, [...files, path]).passed);
  const present = report([vuln]);
  present.Results[0].Packages.push({ Name: 'libminizip1', Version: '1.1' });
  assert(!run(present, reviewed).passed);
});
test('nuevos críticos y cambios de contexto no heredan la excepción', () => {
  for (const changed of [
    { ...vuln, VulnerabilityID: 'CVE-2026-99999' },
    { ...vuln, PkgName: 'otro' },
    { ...vuln, InstalledVersion: 'otra' },
  ])
    assert(!run(report([changed]), reviewed).passed);
  for (const change of [
    (r) => {
      r.Metadata.OS.Name = '12.16';
    },
    (r) => {
      r.Metadata.ImageConfig.architecture = 'arm64';
    },
    (r) => {
      r.Metadata.ImageConfig.config.User = 'root';
    },
    (r) => {
      r.Results.push({ ...r.Results[0], Class: 'lang-pkgs' });
      r.Results[0].Vulnerabilities = [];
    },
  ]) {
    const r = report([vuln]);
    change(r);
    assert(!run(r, reviewed).passed);
  }
});
for (const severity of ['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL', undefined])
  test('secreto ' + severity + ' bloquea sin publicar Match ni Code', () => {
    const r = run(
      report(
        [vuln],
        [
          {
            RuleID: 'fixture',
            Severity: severity,
            Match: 'private-fixture-value',
            Code: { Lines: [{ Content: 'private-fixture-value' }] },
          },
        ],
      ),
      reviewed,
    );
    assert(!r.passed);
    assert.equal(r.secrets.length, 1);
    assert(!JSON.stringify(r).includes('private-fixture-value'));
  });
test('reportes incompletos o inválidos fallan cerrado', () => {
  assert(run(report()).passed);
  assert.throws(() => run({}));
  for (const change of [
    (r) => {
      r.Results = [];
    },
    (r) => {
      delete r.Metadata.OS;
    },
    (r) => {
      delete r.Metadata.ImageID;
    },
    (r) => {
      delete r.Results[0].Packages;
    },
    (r) => {
      r.Results[0].Secrets = {};
    },
    (r) => {
      r.Results[0].Vulnerabilities = {};
    },
  ]) {
    const r = report();
    change(r);
    assert.throws(() => run(r));
  }
  assert.throws(() => run(report([{ ...vuln, Severity: undefined }])));
  assert.throws(() => run(report([{ ...vuln, FixedVersion: 12 }])));
  assert.throws(() => run(report([{ ...vuln, PkgName: '' }])));
});
test('un inventario OS vacío o con paquetes incompletos nunca acredita ausencia de MiniZip', () => {
  for (const packages of [[], [{}], [{ Name: 'zlib1g' }], [{ Name: '', Version: '1' }]]) {
    const r = report([vuln]);
    r.Results[0].Packages = packages;
    assert.throws(() => run(r, reviewed));
  }
});

test('excepciones vencidas, futuras, fechas inválidas o plazos largos no pasan', () => {
  assert.throws(() => evaluate(report([vuln]), reviewed, new Date('2026-12-14T00:00:00Z'), files));
  for (const dates of [
    { reviewedOn: '2027-01-01', expiresOn: '2027-01-15' },
    { reviewedOn: '2026-02-30' },
    { expiresOn: '2026-13-01' },
    { expiresOn: '2027-01-01' },
  ]) {
    const p = structuredClone(reviewed);
    Object.assign(p.exceptions[0], dates);
    assert.throws(() => run(report([vuln]), p));
  }
});
