import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate } from './docker-gate.mjs';

const now = new Date('2026-11-30T12:00:00Z');
const empty = { schemaVersion: 1, exceptions: [] };
const vuln = {
  VulnerabilityID: 'CVE-2026-78410',
  PkgName: 'mount',
  InstalledVersion: '2.41.5-0+deb13u1',
  Severity: 'HIGH',
};
const reviewed = {
  schemaVersion: 1,
  exceptions: [
    {
      id: vuln.VulnerabilityID,
      os: 'debian:13.2',
      architecture: 'amd64',
      reviewedOn: '2026-11-30',
      expiresOn: '2026-12-14',
      reason: 'El componente afectado no está disponible en el runtime verificado.',
      evidence: 'https://security-tracker.debian.org/tracker/CVE-2026-78410',
      packages: [{ name: vuln.PkgName, version: vuln.InstalledVersion }],
    },
  ],
};
function report(vulnerabilities = [], secrets = []) {
  return {
    SchemaVersion: 2,
    ArtifactType: 'container_image',
    Metadata: {
      ImageID: `sha256:${'a'.repeat(64)}`,
      OS: { Family: 'debian', Name: '13.2' },
      ImageConfig: { architecture: 'amd64', config: { User: 'node' } },
    },
    Results: [
      { Class: 'os-pkgs', Type: 'debian', Vulnerabilities: vulnerabilities, Secrets: secrets },
    ],
  };
}
test('imagen sin hallazgos pasa y reporte incompleto falla cerrado', () => {
  assert(evaluate(report(), empty, now).passed);
  assert.throws(() => evaluate({}, empty, now));
  assert.throws(() => evaluate({ ...report(), Results: [] }, empty, now));
});
for (const severity of ['HIGH', 'CRITICAL'])
  test(`${severity} con parche bloquea incluso con revisión`, () => {
    const result = evaluate(
      report([{ ...vuln, Severity: severity, FixedVersion: '2.42.4-1' }]),
      reviewed,
      now,
    );
    assert(!result.passed);
    assert.equal(result.findings[0].disposition, 'blocked-fixable');
  });
for (const severity of ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'UNKNOWN', undefined])
  test(`secreto ${severity} bloquea sin filtrar ni publicar contenido`, () => {
    const result = evaluate(
      report(
        [],
        [
          {
            RuleID: 'fixture',
            Severity: severity,
            Match: 'private-fixture-value',
            Code: { Lines: [{ Content: 'private-fixture-value' }] },
          },
        ],
      ),
      empty,
      now,
    );
    assert(!result.passed);
    assert(!JSON.stringify(result).includes('private-fixture-value'));
  });
test('sin parche exige revisión exacta y vigente; cambios de contexto bloquean', () => {
  assert(!evaluate(report([vuln]), empty, now).passed);
  assert(evaluate(report([vuln]), reviewed, now).passed);
  for (const altered of [
    { ...vuln, VulnerabilityID: 'CVE-2026-99999' },
    { ...vuln, InstalledVersion: '2.41.6' },
    { ...vuln, PkgName: 'otro' },
  ])
    assert(!evaluate(report([altered]), reviewed, now).passed);
  for (const change of [
    (r) => {
      r.Metadata.OS.Name = '12.15';
    },
    (r) => {
      r.Metadata.ImageConfig.architecture = 'arm64';
    },
    (r) => {
      r.Metadata.ImageConfig.config.User = 'root';
    },
    (r) => {
      // Conserva el análisis del sistema (sin hallazgos) y mueve el CVE a otra clase:
      // la excepción Debian no debe aplicarse fuera de os-pkgs.
      r.Results.push({ ...r.Results[0], Class: 'lang-pkgs' });
      r.Results[0] = { ...r.Results[0], Vulnerabilities: [] };
    },
  ]) {
    const r = report([vuln]);
    change(r);
    assert(!evaluate(r, reviewed, now).passed);
  }
  // Sin ningún resultado os-pkgs el reporte está incompleto: falla cerrado antes de evaluar.
  const withoutOs = report([vuln]);
  withoutOs.Results[0].Class = 'lang-pkgs';
  assert.throws(() => evaluate(withoutOs, reviewed, now), /Falta el análisis del sistema/);
  assert.throws(() => evaluate(report([vuln]), reviewed, new Date('2026-12-14T00:00:00Z')));
  const long = structuredClone(reviewed);
  long.exceptions[0].expiresOn = '2027-01-01';
  assert.throws(() => evaluate(report([vuln]), long, now));
});
test('MEDIUM se informa; severidades desconocidas no pasan inadvertidas', () => {
  assert.equal(
    evaluate(report([{ ...vuln, Severity: 'MEDIUM' }]), empty, now).findings[0].disposition,
    'informational',
  );
  assert(!evaluate(report([{ ...vuln, Severity: 'UNKNOWN' }]), empty, now).passed);
  assert.throws(() => evaluate(report([{ ...vuln, Severity: undefined }]), empty, now));
});
