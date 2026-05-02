const esbuild = require('esbuild');

esbuild.build({
    entryPoints:['src/extension.ts'],
    bundle: true,
    outfile: 'out/extension.js',
    external: ['vscode'],
    format: 'cjs',
    sourcemap: true,
    platform: 'node',
    minify: process.argv.includes('--production')
}).catch(()=>process.exit(1));