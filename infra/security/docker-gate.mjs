import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Trivy entrega el reporte completo. Nunca filtrar secretos por severidad ni imprimir Match/Code.
export function evaluate(report, policy, now = new Date()) {
  assert.equal(report.SchemaVersion, 2, 'Reporte Trivy inválido');
  assert.equal(report.ArtifactType, 'container_image', 'Se requiere una imagen Docker');
  assert(Array.isArray(report.Results), 'Faltan resultados Trivy');
  assert(
    report.Results.some((r) => r.Class === 'os-pkgs'),
    'Falta el análisis del sistema',
  );
  assert.match(report.Metadata?.ImageID ?? '', /^sha256:[a-f0-9]{64}$/);
  assert.equal(policy.schemaVersion, 1, 'Política inválida');
  assert(Array.isArray(policy.exceptions));
  const today = now.toISOString().slice(0, 10);
  for (const entry of policy.exceptions) {
    assert.match(entry.id, /^CVE-\d{4}-\d+$/);
    assert.match(entry.expiresOn, /^\d{4}-\d{2}-\d{2}$/);
    assert(entry.expiresOn > today, `Revisión vencida: ${entry.id}`);
    const duration = Date.parse(entry.expiresOn) - Date.parse(entry.reviewedOn);
    assert(duration > 0 && duration <= 30 * 86400000, 'Excepción mayor a 30 días');
    assert(entry.reason?.length >= 40 && entry.evidence?.startsWith('https://'));
    assert(entry.packages?.length && entry.packages.every((p) => p.name && p.version));
  }
  const findings = [];
  const secrets = [];
  for (const result of report.Results) {
    for (const secret of result.Secrets ?? []) {
      // No conservar el contenido detectado, snippets ni líneas de código en el artefacto público.
      secrets.push({ rule: secret.RuleID, severity: secret.Severity ?? 'UNKNOWN' });
    }
    for (const vuln of result.Vulnerabilities ?? []) {
      assert(
        ['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(vuln.Severity),
        'Severidad inválida',
      );
      assert(
        vuln.FixedVersion == null || typeof vuln.FixedVersion === 'string',
        'FixedVersion inválido',
      );
      const high = ['HIGH', 'CRITICAL'].includes(vuln.Severity);
      const fixable = typeof vuln.FixedVersion === 'string' && vuln.FixedVersion.trim() !== '';
      const exception =
        high &&
        !fixable &&
        policy.exceptions.find(
          (entry) =>
            entry.id === vuln.VulnerabilityID &&
            result.Class === 'os-pkgs' &&
            result.Type === 'debian' &&
            entry.os === `${report.Metadata.OS?.Family}:${report.Metadata.OS?.Name}` &&
            entry.architecture === report.Metadata.ImageConfig?.architecture &&
            ['node', '1000', '1000:1000'].includes(report.Metadata.ImageConfig?.config?.User) &&
            entry.packages.some(
              (p) => p.name === vuln.PkgName && p.version === vuln.InstalledVersion,
            ),
        );
      findings.push({
        id: vuln.VulnerabilityID,
        package: vuln.PkgName,
        version: vuln.InstalledVersion,
        severity: vuln.Severity,
        fixedVersion: vuln.FixedVersion ?? '',
        disposition:
          vuln.Severity === 'UNKNOWN'
            ? 'blocked-unknown'
            : !high
              ? 'informational'
              : fixable
                ? 'blocked-fixable'
                : exception
                  ? 'reviewed-unfixed'
                  : 'blocked-unreviewed',
        ...(exception ? { expiresOn: exception.expiresOn, evidence: exception.evidence } : {}),
      });
    }
  }
  return {
    imageID: report.Metadata.ImageID,
    os: report.Metadata.OS,
    passed: secrets.length === 0 && !findings.some((v) => v.disposition.startsWith('blocked-')),
    findings,
    secrets,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [input, output] = process.argv.slice(2);
    assert(input && output, 'Uso: docker-gate.mjs reporte-trivy.json reporte-sanitizado.json');
    const policy = JSON.parse(
      readFileSync(fileURLToPath(new URL('exceptions.json', import.meta.url)), 'utf8'),
    );
    const result = evaluate(JSON.parse(readFileSync(input, 'utf8')), policy);
    writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
    const blocked = result.findings.filter((v) => v.disposition.startsWith('blocked-'));
    console.log(
      JSON.stringify({
        passed: result.passed,
        blocked: blocked.length,
        reviewedUnfixed: result.findings.filter((v) => v.disposition === 'reviewed-unfixed').length,
        secrets: result.secrets.length,
      }),
    );
    for (const finding of blocked) console.error(JSON.stringify(finding));
    process.exitCode = result.passed ? 0 : 1;
  } catch (error) {
    // No volcar el reporte ni un SyntaxError con fragmentos potencialmente sensibles.
    console.error(
      `Gate Docker inválido: ${error instanceof SyntaxError ? 'JSON inválido' : error.message}`,
    );
    process.exitCode = 1;
  }
}
