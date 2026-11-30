import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Trivy entrega el reporte completo. Nunca filtrar secretos por severidad ni imprimir Match/Code.
export function evaluate(report, policy, now = new Date(), imageFiles) {
  assert.equal(report.SchemaVersion, 2, 'Reporte Trivy inválido');
  assert.equal(report.ArtifactType, 'container_image', 'Se requiere una imagen Docker');
  assert(Array.isArray(report.Results), 'Faltan resultados Trivy');
  assert(
    report.Results.some((r) => r.Class === 'os-pkgs'),
    'Falta el análisis del sistema',
  );
  assert.match(report.Metadata?.ImageID ?? '', /^sha256:[a-f0-9]{64}$/);
  assert(
    typeof report.Metadata?.OS?.Family === 'string' &&
      typeof report.Metadata.OS.Name === 'string' &&
      report.Metadata.OS.Name,
    'Falta la identidad del sistema',
  );
  assert(
    typeof report.Metadata.ImageConfig?.architecture === 'string' &&
      report.Metadata.ImageConfig?.config,
    'Falta configuración de la imagen',
  );
  assert.equal(policy.schemaVersion, 1, 'Política inválida');
  assert(Array.isArray(policy.exceptions));
  const today = now.toISOString().slice(0, 10);
  const date = (value) => {
    assert.match(value, /^\d{4}-\d{2}-\d{2}$/);
    const parsed = new Date(`${value}T00:00:00Z`);
    assert(
      !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value,
      'Fecha inválida',
    );
    return parsed.getTime();
  };
  for (const entry of policy.exceptions) {
    assert.match(entry.id, /^CVE-\d{4}-\d+$/);
    assert(date(entry.reviewedOn) <= date(today), 'La revisión no puede ser futura');
    assert(entry.expiresOn > today, `Revisión vencida: ${entry.id}`);
    const duration = date(entry.expiresOn) - date(entry.reviewedOn);
    assert(duration > 0 && duration <= 30 * 86400000, 'Excepción mayor a 30 días');
    assert(
      date(entry.expiresOn) - date(today) <= 30 * 86400000,
      'Vencimiento mayor a 30 días desde hoy',
    );
    assert(entry.reason?.length >= 40 && entry.evidence?.startsWith('https://'));
    assert(entry.packages?.length && entry.packages.every((p) => p.name && p.version));
    assert(
      entry.id === 'CVE-2023-45853' && entry.condition === 'minizip-absent',
      'Excepción no implementada',
    );
  }
  for (const result of report.Results) {
    for (const field of ['Packages', 'Vulnerabilities', 'Secrets'])
      assert(
        result[field] === undefined || Array.isArray(result[field]),
        `Campo ${field} inválido`,
      );
    if (result.Class === 'os-pkgs') {
      assert(result.Packages?.length > 0, 'Falta inventario de paquetes: usar --list-all-pkgs');
      assert(
        result.Packages.every(
          (p) =>
            p && typeof p.Name === 'string' && p.Name && typeof p.Version === 'string' && p.Version,
        ),
        'Inventario de paquetes incompleto',
      );
    }
  }
  const miniZip = /(?:^|\/)(?:libminizip[^/]*|minizip[^/]*|miniunz[^/]*|pyminizip[^/]*)(?:\/|$)/i;
  const minizipAbsent =
    Array.isArray(imageFiles) &&
    imageFiles.length > 0 &&
    !imageFiles.some((path) => miniZip.test(path)) &&
    !report.Results.some((r) => (r.Packages ?? []).some((p) => miniZip.test(p.Name ?? '')));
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
      assert(
        ['VulnerabilityID', 'PkgName', 'InstalledVersion'].every(
          (key) => typeof vuln[key] === 'string' && vuln[key],
        ),
        'Hallazgo incompleto',
      );
      const high = vuln.Severity === 'HIGH';
      const critical = vuln.Severity === 'CRITICAL';
      const fixable = typeof vuln.FixedVersion === 'string' && vuln.FixedVersion.trim() !== '';
      const exception =
        critical &&
        !fixable &&
        minizipAbsent &&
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
          (high || critical) && fixable
            ? 'blocked-fixable'
            : high
              ? 'warning-unfixed'
              : !critical
                ? 'informational'
                : exception
                  ? 'reviewed-critical-unfixed'
                  : 'blocked-critical-unfixed',
        ...(exception
          ? {
              expiresOn: exception.expiresOn,
              evidence: exception.evidence,
              reason: exception.reason,
            }
          : {}),
      });
    }
  }
  return {
    imageID: report.Metadata.ImageID,
    os: report.Metadata.OS,
    minizipAbsent,
    passed: secrets.length === 0 && !findings.some((v) => v.disposition.startsWith('blocked-')),
    findings,
    secrets,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [input, output, files] = process.argv.slice(2);
    assert(
      input && output && files,
      'Uso: docker-gate.mjs reporte-trivy.json reporte-sanitizado.json archivos-imagen.txt',
    );
    const policy = JSON.parse(
      readFileSync(fileURLToPath(new URL('exceptions.json', import.meta.url)), 'utf8'),
    );
    const imageFiles = readFileSync(files, 'utf8').split(/\r?\n/).filter(Boolean);
    const result = evaluate(
      JSON.parse(readFileSync(input, 'utf8')),
      policy,
      new Date(),
      imageFiles,
    );
    writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
    const blocked = result.findings.filter((v) => v.disposition.startsWith('blocked-'));
    console.log(
      JSON.stringify({
        passed: result.passed,
        blocked: blocked.length,
        warnings: result.findings.filter((v) => v.disposition === 'warning-unfixed').length,
        reviewedCritical: result.findings.filter(
          (v) => v.disposition === 'reviewed-critical-unfixed',
        ).length,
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
