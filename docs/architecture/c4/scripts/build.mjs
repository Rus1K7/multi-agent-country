import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = resolve(fileURLToPath(new URL('../', import.meta.url)));
const cli = join(project, 'node_modules', 'likec4', 'bin', 'likec4.mjs');
const buildDirectory = join(project, '.build');
const result = join(project, 'nordgard-c4.html');

function runLikeC4(args) {
  const run = spawnSync(process.execPath, [cli, ...args], {
    cwd: project,
    stdio: 'inherit',
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`LikeC4 завершился с кодом ${run.status ?? run.signal}.`);
}

runLikeC4(['validate', '.']);

mkdirSync(buildDirectory, { recursive: true });
const resolvedBuildDirectory = realpathSync(buildDirectory);
if (resolvedBuildDirectory !== join(realpathSync(project), '.build')) {
  throw new Error('Путь сборки находится за пределами проекта C4.');
}
const temporary = mkdtempSync(join(resolvedBuildDirectory, 'html-'));

try {
  runLikeC4([
    'build', '--output-single-file', '--use-hash-history', '--theme', 'light',
    '--title', 'Нордгард — архитектура C4', '-o', temporary, '.',
  ]);
  const html = join(temporary, 'index.html');
  if (statSync(html).size === 0) throw new Error('LikeC4 создал пустой HTML.');
  renameSync(html, result);
  console.log('Готово: nordgard-c4.html');
} finally {
  if (dirname(realpathSync(temporary)) === resolvedBuildDirectory) {
    rmSync(temporary, { recursive: true, force: true });
  }
}
