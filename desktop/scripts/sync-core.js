'use strict';

const fs = require('fs');
const path = require('path');

const WEB_DIR = path.resolve(__dirname, '..', '..', 'web');
const TARGET_DIR = path.resolve(__dirname, '..', 'app-core');
const BIN_DIR = path.resolve(__dirname, '..', 'bin');

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (entry === 'salidas' || entry === '_tmp' || entry === 'node_modules') continue;
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

if (fs.existsSync(TARGET_DIR)) {
  fs.rmSync(TARGET_DIR, { recursive: true, force: true });
}
fs.mkdirSync(TARGET_DIR, { recursive: true });
fs.mkdirSync(BIN_DIR, { recursive: true });

copyRecursive(path.join(WEB_DIR, 'server.js'), path.join(TARGET_DIR, 'server.js'));
copyRecursive(path.join(WEB_DIR, 'package.json'), path.join(TARGET_DIR, 'package.json'));
copyRecursive(path.join(WEB_DIR, 'public'), path.join(TARGET_DIR, 'public'));

console.log(`Synced web core -> ${TARGET_DIR}`);
