import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const { version } = JSON.parse(readFileSync('manifest.json'));
mkdirSync('dist/diary', { recursive: true });
await build({
  entryPoints: ['src/main.ts'], outfile: 'dist/diary/main.js', external: ['obsidian'],
  bundle: true, format: 'cjs', target: 'es2020', charset: 'utf8'
});
for (const file of ['manifest.json', 'styles.css']) copyFileSync(file, 'dist/diary/' + file);
copyFileSync('src/meld/LICENSE', 'dist/diary/LICENSE');
execFileSync('zip', ['-q', 'diary-' + version + '.zip', 'diary/main.js', 'diary/styles.css', 'diary/manifest.json', 'diary/LICENSE'], { cwd: 'dist' });
