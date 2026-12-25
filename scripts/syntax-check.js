// Syntax-checks every project JS file (node --check), used by `npm test`.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const skipDirs = new Set(['node_modules', '.git', 'logs', 'sessions', 'macros', 'backup', 'test']);

function walk(dir) {
    const files = [];

    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (!skipDirs.has(entry.name)) files.push(...walk(path.join(dir, entry.name)));
        } else if (entry.name.endsWith('.js')) {
            files.push(path.join(dir, entry.name));
        }
    }

    return files;
}

let failed = 0;

for (const file of walk(root)) {
    try {
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (error) {
        failed++;
        console.error(`${path.relative(root, file)}: syntax check failed`);
        console.error(error.stderr?.toString().trim() || error.message);
    }
}

if (failed > 0) {
    console.error(`${failed} file(s) failed syntax check`);
    process.exit(1);
}

console.log('All files passed syntax check');
