import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repositoryDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const catalog = JSON.parse(await readFile(path.join(repositoryDir, 'catalog.json'), 'utf8'));

if (
  catalog.schemaVersion !== 1 ||
  typeof catalog.assetVersion !== 'string' ||
  !/^v[1-9][0-9]*$/.test(catalog.assetVersion) ||
  !Array.isArray(catalog.quizzes) ||
  catalog.quizCount !== catalog.quizzes.length
) {
  throw new Error('Invalid satellite asset catalog.');
}

let repositoryBytes = 0;
for (const catalogEntry of catalog.quizzes) {
  const quizDir = path.join(repositoryDir, catalogEntry.quiz);
  const manifest = JSON.parse(await readFile(path.join(quizDir, 'manifest.json'), 'utf8'));
  if (
    manifest.schemaVersion !== 1 ||
    manifest.quiz !== catalogEntry.quiz ||
    typeof manifest.source !== 'string' ||
    manifest.source.length === 0 ||
    typeof manifest.sourceUrl !== 'string' ||
    !manifest.sourceUrl.startsWith('https://')
  ) {
    throw new Error(`${catalogEntry.quiz}: invalid manifest identity or schema`);
  }
  if (
    manifest.tiles.length !== catalogEntry.tileCount ||
    manifest.totalBytes !== catalogEntry.totalBytes
  ) {
    throw new Error(`${catalogEntry.quiz}: catalog and manifest differ`);
  }

  const expectedFiles = new Set(manifest.tiles.map((tile) => tile.file));
  if (expectedFiles.size !== manifest.tiles.length) {
    throw new Error(`${catalogEntry.quiz}: duplicate tile filenames`);
  }
  const actualFiles = (await readdir(quizDir)).filter((name) => name.endsWith('.webp'));
  if (
    actualFiles.length !== expectedFiles.size ||
    actualFiles.some((name) => !expectedFiles.has(name))
  ) {
    throw new Error(`${catalogEntry.quiz}: tile file set does not match manifest`);
  }

  let quizBytes = 0;
  for (const tile of manifest.tiles) {
    const tilePath = path.join(quizDir, tile.file);
    const tileStat = await stat(tilePath);
    if (tileStat.size !== tile.bytes) {
      throw new Error(`${catalogEntry.quiz}/${tile.file}: byte length mismatch`);
    }
    const digest = createHash('sha256')
      .update(await readFile(tilePath))
      .digest('hex')
      .toUpperCase();
    if (digest !== tile.sha256) {
      throw new Error(`${catalogEntry.quiz}/${tile.file}: SHA-256 mismatch`);
    }
    quizBytes += tileStat.size;
  }
  if (quizBytes !== manifest.totalBytes) {
    throw new Error(`${catalogEntry.quiz}: total byte length mismatch`);
  }
  repositoryBytes += quizBytes;
  console.log(`Verified ${catalogEntry.quiz}: ${manifest.tiles.length} tiles`);
}

if (repositoryBytes !== catalog.totalBytes) {
  throw new Error(`Catalog total is ${catalog.totalBytes}, actual total is ${repositoryBytes}`);
}
console.log(`Verified ${catalog.quizCount} quizzes and ${repositoryBytes} bytes.`);
