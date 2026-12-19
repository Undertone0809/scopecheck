import { validate } from '@forge/manifest';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const temp = await mkdtemp(join(tmpdir(), 'scopecheck-'));
try {
  const source = await readFile('manifest.yml', 'utf8');
  const file = join(temp, 'manifest.yml');
  const ari = 'ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000';
  const cleaned = source
    .replace('<registered-app-ari>', ari)
    .replace(/\n  rovo:\n(?:    .*\n)+/, '\n');
  await writeFile(file, cleaned);
  await Promise.all(['src', 'static', 'package.json'].map(path => symlink(resolve(path), join(temp, path))));
  const { success, errors = [], warnings = [] } = await validate(false, file);
  console.log(JSON.stringify({ success, errors, warnings }, null, 2));
  if (!success || errors.length || warnings.length) process.exitCode = 1;
} finally {
  await rm(temp, { recursive: true, force: true });
}
