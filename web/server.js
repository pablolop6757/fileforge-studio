'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const crypto = require('crypto');
const { URL } = require('url');
const { spawn, execFile } = require('child_process');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 3060;
const APP_DIR = __dirname;
const PUBLIC_DIR = path.resolve(APP_DIR, 'public');
const DATA_DIR = process.env.FILEFORGE_DATA_DIR
  ? path.resolve(process.env.FILEFORGE_DATA_DIR)
  : APP_DIR;
const LOCAL_BIN_DIR = process.env.FILEFORGE_BIN_DIR
  ? path.resolve(process.env.FILEFORGE_BIN_DIR)
  : path.join(APP_DIR, 'bin');

const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const DEFAULT_OUTPUT_DIR = path.join(os.homedir(), 'Downloads', 'FileForge-Studio');
const MAX_STREAM_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8'
};

// ============================================================================
// Output Folder & Config Management
// ============================================================================

function ensureDefaultDir() {
  try {
    fs.mkdirSync(DEFAULT_OUTPUT_DIR, { recursive: true });
    return DEFAULT_OUTPUT_DIR;
  } catch {
    const fallback = path.join(APP_DIR, 'salidas');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

let currentOutputDir = (function loadOutputDir() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      if (cfg && typeof cfg.outputDir === 'string' && cfg.outputDir.trim()) {
        const resolved = path.resolve(cfg.outputDir.trim());
        fs.mkdirSync(resolved, { recursive: true });
        return resolved;
      }
    }
  } catch {
    // ignore
  }
  return ensureDefaultDir();
})();

function getOutputDir() {
  try {
    fs.mkdirSync(currentOutputDir, { recursive: true });
    return currentOutputDir;
  } catch {
    currentOutputDir = ensureDefaultDir();
    return currentOutputDir;
  }
}

function saveConfig(dir) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify({ outputDir: dir }, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

function sanitizeFileName(rawName, fallback = 'archivo.bin') {
  const cleaned = String(rawName || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return cleaned || fallback;
}

function uniqueOutputPath(dir, desiredFileName) {
  const safe = sanitizeFileName(desiredFileName);
  const ext = path.extname(safe);
  const base = path.basename(safe, ext) || 'archivo';
  let candidate = path.join(dir, `${base}${ext}`);
  let n = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base}_${n}${ext}`);
    n += 1;
  }
  return candidate;
}

function resolveBinary(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const local = path.join(LOCAL_BIN_DIR, exe);
  if (fs.existsSync(local)) return local;
  return name;
}

function checkFfmpeg() {
  const bin = resolveBinary('ffmpeg');
  return new Promise((resolve) => {
    execFile(bin, ['-version'], { timeout: 6000, windowsHide: true, encoding: 'utf8' }, (err, stdout) => {
      if (err) return resolve({ available: false, version: null, path: bin });
      const line = String(stdout || '').split(/\r?\n/)[0] || 'ffmpeg';
      resolve({ available: true, version: line, path: bin });
    });
  });
}

function pickFolderNative() {
  if (process.platform !== 'win32') {
    return Promise.reject(new Error('El selector nativo de carpetas solo está disponible en Windows.'));
  }
  const initial = getOutputDir().replace(/'/g, "''");
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$f = New-Object System.Windows.Forms.Form',
    '$f.TopMost = $true',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$d.Description = "Elige la carpeta donde FileForge Studio guardará tus archivos"',
    `$d.SelectedPath = '${initial}'`,
    '$d.ShowNewFolderButton = $true',
    '$r = $d.ShowDialog($f)',
    '$f.Dispose()',
    'if ($r -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Write-Output $d.SelectedPath }'
  ].join('; ');

  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', ps], { timeout: 120000, windowsHide: true, encoding: 'utf8' }, (err, stdout) => {
      if (err) return reject(new Error('No se pudo abrir el selector de carpetas.'));
      const chosen = String(stdout || '').trim();
      if (!chosen) {
        return resolve({
          ok: true,
          cancelled: true,
          outputDir: getOutputDir(),
          isDefault: getOutputDir().toLowerCase() === DEFAULT_OUTPUT_DIR.toLowerCase()
        });
      }
      const resolved = path.resolve(chosen);
      fs.mkdirSync(resolved, { recursive: true });
      currentOutputDir = resolved;
      saveConfig(resolved);
      resolve({
        ok: true,
        cancelled: false,
        outputDir: currentOutputDir,
        isDefault: currentOutputDir.toLowerCase() === DEFAULT_OUTPUT_DIR.toLowerCase()
      });
    });
  });
}

function openInExplorer(targetPath) {
  const baseDir = path.resolve(getOutputDir());
  if (targetPath && typeof targetPath === 'string') {
    const resolved = path.resolve(targetPath);
    if (fs.existsSync(resolved)) {
      if (process.platform === 'win32') {
        const stat = fs.statSync(resolved);
        const arg = stat.isDirectory() ? `"${resolved}"` : `/select,"${resolved}"`;
        const child = spawn('explorer.exe', [arg], {
          detached: true,
          stdio: 'ignore',
          windowsVerbatimArguments: true
        });
        child.unref();
      }
      return { ok: true, opened: resolved };
    }
  }
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [`"${baseDir}"`], {
      detached: true,
      stdio: 'ignore',
      windowsVerbatimArguments: true
    });
    child.unref();
  }
  return { ok: true, opened: baseDir };
}

// ============================================================================
// Pure-JS Zero-Dependency ZIP Writer (using Node built-in zlib + CRC32)
// ============================================================================

const CRC_TABLE = (function makeCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function createZipFromFiles(filePaths) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const usedNames = new Set();

  for (const fp of filePaths) {
    if (!fp || !fs.existsSync(fp)) continue;
    const rawData = fs.readFileSync(fp);
    let entryName = path.basename(fp);
    if (usedNames.has(entryName.toLowerCase())) {
      const ext = path.extname(entryName);
      const b = path.basename(entryName, ext);
      let idx = 2;
      while (usedNames.has(`${b}_${idx}${ext}`.toLowerCase())) idx += 1;
      entryName = `${b}_${idx}${ext}`;
    }
    usedNames.add(entryName.toLowerCase());

    const nameBuf = Buffer.from(entryName, 'utf8');
    const crc = crc32(rawData);
    const compressed = zlib.deflateRawSync(rawData, { level: 6 });
    const useDeflate = compressed.length < rawData.length;
    const payload = useDeflate ? compressed : rawData;
    const method = useDeflate ? 8 : 0;

    // Local file header (30 bytes + name)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 flag
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(payload.length, 18);
    lh.writeUInt32LE(rawData.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);

    localParts.push(lh, nameBuf, payload);

    // Central directory header (46 bytes + name)
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(payload.length, 20);
    ch.writeUInt32LE(rawData.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);

    centralParts.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const count = centralParts.length / 2;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

// ============================================================================
// FFmpeg Media & Image Conversion (GIF 2-pass palette, Audio, Video, HEIC/TIFF)
// ============================================================================

const ALLOWED_FFMPEG_TARGETS = new Set([
  'gif', 'mp4', 'webm', 'mp3', 'wav', 'flac', 'ogg', 'm4a', 'png', 'jpg', 'webp'
]);

function buildFfmpegArgs(inputPath, outputPath, opts) {
  const target = opts.target;
  const args = ['-y'];

  if (Number.isFinite(opts.startSec) && opts.startSec > 0) {
    args.push('-ss', String(opts.startSec));
  }
  if (Number.isFinite(opts.durationSec) && opts.durationSec > 0) {
    args.push('-t', String(opts.durationSec));
  }

  args.push('-i', inputPath);

  if (target === 'gif') {
    const fps = Math.min(30, Math.max(5, Number(opts.fps) || 15));
    const width = Math.min(1280, Math.max(240, Number(opts.width) || 600));
    const filter = `fps=${fps},scale=${width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5`;
    args.push('-vf', filter, '-loop', '0', outputPath);
    return args;
  }

  if (target === 'mp4') {
    args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'fast', '-crf', '21', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outputPath);
    return args;
  }
  if (target === 'webm') {
    args.push('-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-c:a', 'libopus', outputPath);
    return args;
  }
  if (target === 'mp3') {
    args.push('-vn', '-c:a', 'libmp3lame', '-b:a', '320k', outputPath);
    return args;
  }
  if (target === 'wav') {
    args.push('-vn', '-c:a', 'pcm_s16le', '-ar', '48000', outputPath);
    return args;
  }
  if (target === 'flac') {
    args.push('-vn', '-c:a', 'flac', outputPath);
    return args;
  }
  if (target === 'ogg') {
    args.push('-vn', '-c:a', 'libvorbis', '-q:a', '6', outputPath);
    return args;
  }
  if (target === 'm4a') {
    args.push('-vn', '-c:a', 'aac', '-b:a', '256k', outputPath);
    return args;
  }
  if (target === 'png' || target === 'jpg' || target === 'webp') {
    if (Number.isFinite(opts.width) && opts.width > 0) {
      args.push('-vf', `scale='min(${Math.round(opts.width)},iw)':-1`);
    }
    if (target === 'jpg') {
      const q = Math.max(2, Math.min(31, Math.round(31 - ((Number(opts.quality) || 90) / 100) * 29)));
      args.push('-q:v', String(q));
    } else if (target === 'webp') {
      args.push('-quality', String(Math.max(10, Math.min(100, Number(opts.quality) || 90))));
    }
    args.push('-frames:v', '1', outputPath);
    return args;
  }

  args.push(outputPath);
  return args;
}

function runFfmpegConversion(tempInput, outputPath, opts) {
  const ffmpegBin = resolveBinary('ffmpeg');
  const args = buildFfmpegArgs(tempInput, outputPath, opts);

  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin, args, { windowsHide: true });
    let errTail = '';
    child.stderr.on('data', (c) => {
      errTail = (errTail + c.toString('utf8')).slice(-1800);
    });
    child.on('error', (err) => {
      reject(new Error(err.code === 'ENOENT' ? 'No se encontró FFmpeg en el sistema.' : err.message));
    });
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(outputPath)) {
        resolve(outputPath);
      } else {
        const lastLine = errTail.trim().split(/\r?\n/).slice(-2).join(' ');
        reject(new Error(lastLine || `FFmpeg finalizó con código ${code}`));
      }
    });
  });
}

// ============================================================================
// HTTP Helpers & Endpoints
// ============================================================================

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body, 'utf8')
  });
  res.end(body);
}

function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text, 'utf8')
  });
  res.end(text);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > 512 * 1024) {
        reject(new Error('JSON demasiado grande'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function streamReqToFile(req, destFile) {
  return new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(destFile);
    let total = 0;
    let failed = false;

    const fail = (err) => {
      if (failed) return;
      failed = true;
      ws.destroy();
      try { if (fs.existsSync(destFile)) fs.unlinkSync(destFile); } catch { /* ignore */ }
      reject(err);
    };

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_STREAM_BYTES) {
        fail(new Error('Archivo supera el límite de 4 GB.'));
        req.destroy();
      }
    });
    req.on('error', fail);
    ws.on('error', fail);
    ws.on('finish', () => {
      if (failed) return;
      if (total === 0) return fail(new Error('Archivo vacío.'));
      resolve(total);
    });
    req.pipe(ws);
  });
}

function serveStatic(res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return sendText(res, 400, 'Bad Request');
  }
  if (decoded.includes('\0')) return sendText(res, 400, 'Bad Request');
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, rel);
  if (!resolved.toLowerCase().startsWith(PUBLIC_DIR.toLowerCase() + path.sep)) {
    return sendText(res, 403, 'Forbidden');
  }
  fs.stat(resolved, (err, stat) => {
    if (err || !stat.isFile()) return sendText(res, 404, 'Not Found');
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Content-Length': stat.size
    });
    fs.createReadStream(resolved).pipe(res);
  });
}

async function handleApi(req, res, parsedUrl) {
  const { pathname, searchParams } = parsedUrl;
  const method = req.method;

  try {
    if (pathname === '/api/status' && method === 'GET') {
      const ffmpeg = await checkFfmpeg();
      const dir = getOutputDir();
      return sendJson(res, 200, {
        ok: true,
        outputDir: dir,
        isDefaultDir: dir.toLowerCase() === DEFAULT_OUTPUT_DIR.toLowerCase(),
        ffmpeg
      });
    }

    if (pathname === '/api/pick-folder' && method === 'POST') {
      const result = await pickFolderNative();
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/reset-folder' && method === 'POST') {
      currentOutputDir = ensureDefaultDir();
      saveConfig(currentOutputDir);
      return sendJson(res, 200, { ok: true, outputDir: currentOutputDir, isDefault: true });
    }

    if (pathname === '/api/open-folder' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = openInExplorer(body.filePath);
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/save-output' && method === 'POST') {
      const rawName = searchParams.get('filename') || 'resultado.bin';
      const sub = sanitizeFileName(searchParams.get('subfolder') || '', '');
      const baseOut = getOutputDir();
      const targetDir = sub ? path.join(baseOut, sub) : baseOut;
      fs.mkdirSync(targetDir, { recursive: true });

      const destPath = uniqueOutputPath(targetDir, rawName);
      const bytes = await streamReqToFile(req, destPath);
      return sendJson(res, 201, {
        ok: true,
        filePath: destPath,
        fileName: path.basename(destPath),
        sizeBytes: bytes
      });
    }

    if (pathname === '/api/create-zip' && method === 'POST') {
      const body = await readJsonBody(req);
      const paths = Array.isArray(body.files) ? body.files : [];
      const outBase = path.resolve(getOutputDir()).toLowerCase();
      const safePaths = paths
        .filter((p) => typeof p === 'string')
        .map((p) => path.resolve(p))
        .filter((p) => p.toLowerCase().startsWith(outBase + path.sep) && fs.existsSync(p));

      if (safePaths.length === 0) {
        return sendJson(res, 400, { ok: false, error: 'No hay archivos válidos para comprimir en ZIP.' });
      }
      const zipName = sanitizeFileName(body.zipName || 'FileForge_Lote.zip', 'FileForge_Lote.zip');
      const zipPath = uniqueOutputPath(getOutputDir(), zipName.endsWith('.zip') ? zipName : `${zipName}.zip`);
      const zipBuf = createZipFromFiles(safePaths);
      fs.writeFileSync(zipPath, zipBuf);
      return sendJson(res, 201, {
        ok: true,
        filePath: zipPath,
        fileName: path.basename(zipPath),
        sizeBytes: zipBuf.length
      });
    }

    if (pathname === '/api/media/convert' && method === 'POST') {
      const origName = searchParams.get('filename') || 'media.bin';
      const target = String(searchParams.get('target') || 'gif').toLowerCase();
      if (!ALLOWED_FFMPEG_TARGETS.has(target)) {
        return sendJson(res, 400, { ok: false, error: `Formato destino no soportado: ${target}` });
      }

      const tmpDir = path.join(getOutputDir(), '_tmp');
      fs.mkdirSync(tmpDir, { recursive: true });
      const origExt = path.extname(origName).slice(0, 10) || '.bin';
      const safeOrigExt = /^[.][A-Za-z0-9]+$/.test(origExt) ? origExt : '.bin';
      const tmpIn = path.join(tmpDir, `in_${crypto.randomUUID()}${safeOrigExt}`);

      try {
        await streamReqToFile(req, tmpIn);
        const origBase = path.basename(sanitizeFileName(origName), path.extname(origName)) || 'convertido';
        const outPath = uniqueOutputPath(getOutputDir(), `${origBase}.${target}`);
        await runFfmpegConversion(tmpIn, outPath, {
          target,
          fps: Number(searchParams.get('fps')) || 15,
          width: Number(searchParams.get('width')) || 0,
          startSec: Number(searchParams.get('start')) || 0,
          durationSec: Number(searchParams.get('duration')) || 0,
          quality: Number(searchParams.get('quality')) || 90
        });
        const stat = fs.statSync(outPath);
        return sendJson(res, 201, {
          ok: true,
          filePath: outPath,
          fileName: path.basename(outPath),
          sizeBytes: stat.size
        });
      } finally {
        try { if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn); } catch { /* ignore */ }
      }
    }

    if (pathname === '/api/download-file' && method === 'GET') {
      const fp = searchParams.get('path') || '';
      const resolved = path.resolve(fp);
      const outBase = path.resolve(getOutputDir()).toLowerCase();
      if (!resolved.toLowerCase().startsWith(outBase + path.sep) || !fs.existsSync(resolved)) {
        return sendJson(res, 404, { ok: false, error: 'Archivo no encontrado.' });
      }
      const stat = fs.statSync(resolved);
      const encodedName = encodeURIComponent(path.basename(resolved));
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[path.extname(resolved).toLowerCase()] || 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodedName}`,
        'Content-Length': stat.size
      });
      fs.createReadStream(resolved).pipe(res);
      return;
    }

    return sendJson(res, 404, { ok: false, error: 'Ruta API no encontrada.' });
  } catch (err) {
    if (!res.headersSent) {
      return sendJson(res, 500, { ok: false, error: err && err.message ? err.message : 'Error interno.' });
    }
  }
}

const server = http.createServer((req, res) => {
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url, `http://${HOST}:${PORT}`);
  } catch {
    return sendText(res, 400, 'Bad Request');
  }

  if (parsedUrl.pathname.startsWith('/api/')) {
    handleApi(req, res, parsedUrl);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendText(res, 405, 'Method Not Allowed');
  }

  serveStatic(res, parsedUrl.pathname);
});

server.requestTimeout = 0;

function startServer(portOverride) {
  const listenPort = typeof portOverride === 'number' ? portOverride : PORT;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, HOST, () => {
      server.removeListener('error', reject);
      const addr = server.address();
      const actualPort = addr && typeof addr === 'object' ? addr.port : listenPort;
      console.log(`FileForge Studio escuchando en http://${HOST}:${actualPort}`);
      resolve({ server, port: actualPort, host: HOST });
    });
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer, server };
