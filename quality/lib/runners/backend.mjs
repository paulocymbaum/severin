import { run } from '../util.mjs';
import { PROFILE } from '../profile.mjs';
import { which } from '../tools.mjs';
import { result } from '../report.mjs';
import { step, tail } from './common.mjs';
import { workerFlags } from '../limits.mjs';
import { backendTestEnvironment } from './backend-env.mjs';

// ================================================================ backend .NET (perfil, R4-total)
const DOTNET = PROFILE.runnerDotnet || {};

/** Saída de `dotnet list package --vulnerable` menciona pacote vulnerável? (puro, testável) */
export function dotnetHasVulnerabilities(stdout) {
  return /has the following vulnerable packages|is vulnerable to/i.test(stdout);
}

/** Há arquivo do backend .NET no lote? (extensão do perfil: código, projeto, props e configs) */
function temArquivoBackend(entries) {
  const rootPrefix = DOTNET.root || 'backend/';
  return entries.some((e) => e.path.startsWith(rootPrefix) && /\.(cs|csproj|props|json)$/.test(e.path));
}

/**
 * Roda um passo do backend e registra pass/fail pelo veredito (código de saída, ou outro quando o passo
 * define). Devolve a execução, ou null quando o passo não rodou (orçamento esgotado, ferramenta ausente,
 * timeout) — nesses casos o próprio step já registrou o aviso.
 */
function passoDotnet(out, budget, nome, args, opts) {
  const r = step(out, budget, nome, 'dotnet', args, { capMs: opts.capMs, env: opts.env });
  if (!r) return null;
  const aprovado = opts.veredito ? opts.veredito(r) : r.code === 0;
  out.push(aprovado
    ? result(opts.gate, 'pass', opts.pass, opts.info)
    : result(opts.gate, 'fail', opts.fail, { ...opts.info, tail: tail(r.stdout + r.stderr) }));
  return r;
}

/** F6 — formato (opt-in pelo perfil). */
function backendFormato(out, budget, sln) {
  if (!DOTNET.format) return;
  passoDotnet(out, budget, 'dotnet format', ['format', sln, '--verify-no-changes', '--nologo'], {
    capMs: 300_000, gate: 'formato', pass: 'formato.toolPass', fail: 'formato.toolFail', info: { tool: 'dotnet format', scope: 'backend' },
  });
}

/** F6 — supply chain nativo: a saída da ferramenta é que diz se há pacote vulnerável. */
function backendVulnerabilidades(out, budget, sln) {
  if (!DOTNET.vulnCheck) return;
  const ferramenta = 'dotnet list package --vulnerable';
  passoDotnet(out, budget, ferramenta, ['list', sln, 'package', '--vulnerable', '--include-transitive', '--nologo'], {
    capMs: 180_000, gate: 'supply-chain', pass: 'osv.pass', fail: 'osv.fail', info: { tool: ferramenta, scope: 'backend' },
    veredito: (r) => !dotnetHasVulnerabilities(r.stdout),
  });
}

/** Testes do backend, só com filtro declarado no perfil. */
function backendTestes(out, budget, sln) {
  const filter = DOTNET.testFilter;
  if (!filter) return;
  passoDotnet(out, budget, 'dotnet test', ['test', sln, '-c', 'Release', '--no-build', '--filter', filter, '-nologo'], {
    capMs: 600_000, env: backendTestEnvironment(), gate: 'testes', pass: 'tests.pass', fail: 'tests.fail', info: { scope: 'backend', detail: filter },
  });
}

export function backendRoutine(entries, out, budget, full) {
  if (!temArquivoBackend(entries)) return;
  if (!DOTNET.solution) return; // projeto sem solution .NET declarada no perfil: nada a rodar
  if (!which('dotnet')) {
    out.push(result('ferramentas', 'warn', 'tool.delegated', { what: 'Build e testes do backend .NET', reason: 'dotnet SDK ausente', workflow: DOTNET.workflow || 'CI do projeto' }));
    return;
  }
  const sln = DOTNET.solution;
  const b = step(out, budget, 'dotnet build', 'dotnet', ['build', sln, '-c', 'Release', '-warnaserror', '-nologo', '-v', 'q', ...workerFlags().dotnetBuild], { capMs: 400_000 });
  if (!b) return;
  if (b.code !== 0) { out.push(result('tipos', 'fail', 'build.fail', { tool: 'dotnet build', scope: 'backend', tail: tail(b.stdout + b.stderr) })); return; }
  out.push(result('tipos', 'pass', 'build.pass', { tool: 'dotnet build -warnaserror', scope: 'backend' }));
  backendFormato(out, budget, sln);
  backendVulnerabilidades(out, budget, sln);
  backendTestes(out, budget, sln);
  if (full) out.push(result('ferramentas', 'warn', 'tool.delegated', { what: 'Integração PostgreSQL e migrator', reason: 'exigem PostgreSQL dedicado', workflow: DOTNET.workflow || 'CI do projeto' }));
}

export function infraRoutine(entries, out) {
  if (!entries.some((e) => /^infra\/.*\.tf$/.test(e.path))) return;
  if (!which('terraform')) {
    out.push(result('ferramentas', 'warn', 'tool.missing', { tool: 'terraform', impact: 'terraform fmt/validate não executados.' }));
    return;
  }
  const r = run('terraform', ['-chdir=infra/gcp/terraform', 'fmt', '-check', '-recursive'], { timeoutMs: 60_000 });
  out.push(r.code === 0
    ? result('formato', 'pass', 'formato.toolPass', { tool: 'terraform fmt', scope: 'infra/gcp/terraform' })
    : result('formato', 'fail', 'formato.toolFail', { tool: 'terraform fmt', scope: 'infra/gcp/terraform', tail: tail(r.stdout) }));
}

/**
 * Supply chain (G2): lockfiles alterados passam pelo osv-scanner quando o binário existe
 * (exit 0 = sem vulnerabilidade conhecida; exit 1 = achou → fail; outro erro = unmeasured).
 * Sem o binário, segue com o aviso de ferramenta ausente (IGNORADO não é aprovação).
 */
export function supplyChain(entries, out) {
  const lockfiles = entries.filter((e) => e.status !== 'D' && /(?:package-lock\.json|pnpm-lock\.yaml|pubspec\.lock|uv\.lock|go\.sum|Cargo\.lock|packages\.lock\.json|gradle\.lockfile|paket\.lock)$/.test(e.path));
  const fonte = entries.some((e) => /(package\.json|pubspec\.yaml|\.csproj|pyproject\.toml|go\.mod|Cargo\.toml|pom\.xml|build\.gradle)$/.test(e.path));
  if (!lockfiles.length && !fonte) return;
  if (!which('osv-scanner')) {
    out.push(result('ferramentas', 'warn', 'tool.missing', { tool: 'osv-scanner', impact: 'Vulnerabilidades de dependências não verificadas.' }));
    return;
  }
  if (!lockfiles.length) return;
  // 1 spawn para todos os lockfiles (flag --lockfile repetida); exit 1 = vulnerabilidade achada.
  const caminhos = lockfiles.map((e) => e.path).join(', ');
  const r = run('osv-scanner', lockfiles.map((e) => `--lockfile=${e.path}`), { timeoutMs: 120_000 });
  const alvo = { tool: 'osv-scanner', scope: caminhos };
  if (r.code === 0) out.push(result('supply-chain', 'pass', 'osv.pass', alvo));
  else if (r.code === 1) out.push(result('supply-chain', 'fail', 'osv.fail', { ...alvo, tail: tail(`${r.stdout ?? ''}${r.stderr ?? ''}`) }));
  else out.push(result('supply-chain', 'warn', 'osv.unmeasured', { ...alvo, code: r.code }));
}
