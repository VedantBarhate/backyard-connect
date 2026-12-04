import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, posix, relative, sep } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const destination = join(root, 'dist', 'sdk-package');
const modules = {
  protocol: ['packages/protocol', { '': 'index' }],
  core: ['packages/core', { '': 'index', '/server': 'server' }],
  signaling: ['packages/signaling', { '': 'index', '/server': 'server' }],
  rooms: ['packages/rooms', { '': 'index', '/server': 'server' }],
  federation: ['packages/federation', { '': 'index', '/server': 'server' }],
  memory: ['adapters/memory', { '': 'index' }],
  redis: ['adapters/redis', { '': 'index' }],
  vercel: ['adapters/vercel', { '/rooms': 'rooms', '/federation': 'federation' }],
};

const workspaceExports = new Map();
for (const [name, [, entries]] of Object.entries(modules)) {
  for (const [subpath, entry] of Object.entries(entries)) {
    workspaceExports.set('@backyard-connect/' + name + subpath, 'internal/' + name + '/' + entry);
  }
}

const publicExports = {
  './core': ['core', false],
  './core/server': ['core/server', true],
  './rooms': ['rooms', false],
  './rooms/server': ['rooms/server', true],
  './federation': ['federation', false],
  './federation/server': ['federation/server', true],
  './adapters/memory': ['memory', true],
  './adapters/redis': ['redis', true],
  './adapters/vercel/rooms': ['vercel/rooms', true],
  './adapters/vercel/federation': ['vercel/federation', true],
};

const exports = {};
for (const [subpath, [entry, server]] of Object.entries(publicExports)) {
  const path = './' + workspaceExports.get('@backyard-connect/' + entry);
  const conditions = { types: path + '.d.ts', default: path + '.js' };
  exports[subpath] = server ? { node: conditions } : conditions;
}

// Copy only outputs corresponding to current TypeScript source. TS emits one module per file here.
const files = [];
for (const [name, [directory]] of Object.entries(modules)) {
  const sourceDir = join(root, directory);
  const sources = await readdir(join(sourceDir, 'src'), { recursive: true, withFileTypes: true });
  for (const source of sources) {
    if (!source.isFile() || !source.name.endsWith('.ts')) continue;
    const sourceRoot = join(sourceDir, 'src');
    const directoryParts = relative(sourceRoot, source.parentPath).split(sep).filter(Boolean);
    const stem = [...directoryParts, source.name.slice(0, -3)].join('/');
    for (const extension of ['.js', '.d.ts']) {
      const output = 'internal/' + name + '/' + stem + extension;
      const input = await readFile(join(sourceDir, 'dist', stem + extension), 'utf8');
      const content = input.replace(/(['"])(@backyard-connect\/[^'"]+)\1/g, (_match, quote, specifier) => {
        const target = workspaceExports.get(specifier);
        if (!target) throw new Error('Unmapped workspace import ' + specifier + ' in ' + output);
        const path = posix.relative(posix.dirname(output), target + '.js');
        return quote + (path.startsWith('.') ? path : './' + path) + quote;
      });
      const path = join(destination, output);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
      files.push(output);
    }
  }
}

const manifest = {
  name: 'backyard-connect',
  version: '0.1.0-alpha.0',
  description: 'Browser peer-to-peer sessions with optional Rooms or Federation signaling',
  license: 'MIT',
  private: true,
  type: 'module',
  engines: { node: '24.x' },
  exports,
  files: files.sort(),
  dependencies: { zod: '4.6.6', '@vercel/oidc': '5.0.1' },
};
await copyFile(join(root, 'LICENSE'), join(destination, 'LICENSE'));
await copyFile(join(root, 'packages/sdk/README.md'), join(destination, 'README.md'));
await writeFile(join(destination, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
