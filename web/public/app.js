/* FileForge Studio — Frontend Core (100% Local)
 * Modules:
 *  1. PDF Studio (pdf.js + pdf-lib): Organize/Split/Rotate/Delete/Watermark/Numbers, Merge, Compress, Images <-> PDF
 *  2. Universal Batch Converter: Canvas fast image/multi-size .ICO + FFmpeg 2-pass sharp GIF & Audio/Video + Batch ZIP
 *  3. AI Background Remover: @huggingface/transformers v3 (WebGPU -> WASM fallback, RMBG-1.4 / MODNet)
 *  4. Local OCR: Tesseract.js v5 (spa+eng) for images, Ctrl+V screenshots, and scanned multi-page PDFs
 */

const { PDFDocument, rgb, degrees, StandardFonts } = window.PDFLib;
const pdfjsLib = window.pdfjsLib;
if (pdfjsLib && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
}

// ============================================================================
// Global State & Utilities
// ============================================================================

let activeTab = 'pdf';
let ffmpegAvailable = false;

function $(id) {
  return document.getElementById(id);
}

function toast(msg, type = 'info') {
  const stack = $('toastStack');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, 3800);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : val >= 100 ? 0 : 1)} ${units[idx]}`;
}

function stripExt(filename) {
  return String(filename || 'archivo').replace(/\.[^/.]+$/, '');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function saveBlobToOutput(blobOrBytes, filename, subfolder = '') {
  const qs = new URLSearchParams({ filename });
  if (subfolder) qs.set('subfolder', subfolder);
  const body = blobOrBytes instanceof Uint8Array || blobOrBytes instanceof ArrayBuffer || blobOrBytes instanceof Blob
    ? blobOrBytes
    : new Blob([blobOrBytes]);
  const res = await fetch(`/api/save-output?${qs.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'No se pudo guardar el archivo en la carpeta de salida.');
  }
  return data;
}

async function openInExplorer(filePath = '') {
  try {
    await fetch('/api/open-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath })
    });
  } catch {
    toast('No se pudo abrir el Explorador de Windows.', 'err');
  }
}

async function createZipOnServer(filePaths, zipName) {
  const res = await fetch('/api/create-zip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files: filePaths, zipName })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data.error || 'Error al crear el ZIP.');
  return data;
}

function wireDropzone(zoneEl, inputEl, onFiles) {
  zoneEl.addEventListener('click', () => inputEl.click());
  inputEl.addEventListener('change', () => {
    if (inputEl.files && inputEl.files.length > 0) {
      onFiles(Array.from(inputEl.files));
      inputEl.value = '';
    }
  });
  zoneEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    zoneEl.classList.add('dragover');
  });
  zoneEl.addEventListener('dragleave', () => zoneEl.classList.remove('dragover'));
  zoneEl.addEventListener('drop', (e) => {
    e.preventDefault();
    zoneEl.classList.remove('dragover');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFiles(Array.from(e.dataTransfer.files));
    }
  });
}

// ============================================================================
// Header Status & Output Folder Controls
// ============================================================================

async function refreshStatus() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    if (!data.ok) return;
    $('outputDirText').textContent = data.outputDir;
    $('outputDirText').title = data.outputDir;
    $('btnResetFolder').classList.toggle('hidden', Boolean(data.isDefaultDir));

    ffmpegAvailable = Boolean(data.ffmpeg && data.ffmpeg.available);
    const dot = $('ffmpegDot');
    dot.className = `dot ${ffmpegAvailable ? 'dot-ok' : 'dot-warn'}`;
    $('ffmpegText').textContent = ffmpegAvailable ? 'FFmpeg listo (GIF / Vídeo / Audio)' : 'FFmpeg no detectado (solo imágenes/PDF)';
  } catch {
    $('ffmpegText').textContent = 'Servidor desconectado';
  }
}

$('btnPickFolder').addEventListener('click', async () => {
  $('btnPickFolder').disabled = true;
  try {
    const res = await fetch('/api/pick-folder', { method: 'POST' });
    const data = await res.json();
    if (data.ok && !data.cancelled) {
      $('outputDirText').textContent = data.outputDir;
      $('outputDirText').title = data.outputDir;
      $('btnResetFolder').classList.toggle('hidden', Boolean(data.isDefault));
      toast('Carpeta de destino actualizada.', 'ok');
    }
  } catch (err) {
    toast(err.message || 'No se pudo cambiar la carpeta.', 'err');
  } finally {
    $('btnPickFolder').disabled = false;
  }
});

$('btnResetFolder').addEventListener('click', async () => {
  const res = await fetch('/api/reset-folder', { method: 'POST' });
  const data = await res.json();
  if (data.ok) {
    $('outputDirText').textContent = data.outputDir;
    $('outputDirText').title = data.outputDir;
    $('btnResetFolder').classList.add('hidden');
    toast('Restaurada carpeta por defecto.', 'ok');
  }
});

$('btnOpenFolder').addEventListener('click', () => openInExplorer());

// ============================================================================
// Main Navigation Tabs & Global Ctrl+V Clipboard Paste
// ============================================================================

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', b === btn);
      b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `panel-${activeTab}`);
    });
  });
});

document.querySelectorAll('.sub-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.pdfMode;
    document.querySelectorAll('.sub-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.pdf-subpanel').forEach((p) => p.classList.toggle('active', p.id === `pdf-${mode}`));
  });
});

window.addEventListener('paste', (e) => {
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;

  const items = e.clipboardData && e.clipboardData.items ? Array.from(e.clipboardData.items) : [];
  const imgItem = items.find((it) => it.type && it.type.startsWith('image/'));
  if (!imgItem) return;
  const blob = imgItem.getAsFile();
  if (!blob) return;

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const pastedFile = new File([blob], `captura_${stamp}.png`, { type: blob.type || 'image/png' });

  if (activeTab === 'bg') {
    loadBgSourceFile(pastedFile);
    toast('Captura pegada en Quitar Fondo IA.', 'ok');
  } else if (activeTab === 'ocr') {
    loadOcrFile(pastedFile, true);
    toast('Captura pegada en OCR y procesando…', 'ok');
  } else if (activeTab === 'converter') {
    addConverterFiles([pastedFile]);
    toast('Captura añadida a la cola de conversión.', 'ok');
  } else {
    // Switch to OCR or BG? Let's add to Images->PDF if on imgpdf, else switch to BG or OCR? Let's check subpanel:
    if ($('pdf-imgpdf').classList.contains('active')) {
      addImgToPdfFiles([pastedFile]);
      toast('Captura añadida a Imágenes → PDF.', 'ok');
    } else {
      document.querySelector('.tab-btn[data-tab="ocr"]').click();
      loadOcrFile(pastedFile, true);
      toast('Captura pegada en OCR.', 'ok');
    }
  }
});

// ============================================================================
// MODULE 1: PDF STUDIO
// ============================================================================

// --- 1A: Organize / Split / Rotate / Delete / Watermark / Page Numbers ---
const pdfOrgSources = []; // { id, name, bytes: Uint8Array }
let pdfOrgPages = [];     // { uid, sourceId, sourceName, pageIndex (0-based), rotation (0|90|180|270), selected, thumbCanvas }
let dragSrcUid = null;

wireDropzone($('pdfOrgDropzone'), $('pdfOrgInput'), handlePdfOrgFiles);
$('btnPdfAddMore').addEventListener('click', () => $('pdfOrgInput').click());

async function handlePdfOrgFiles(files) {
  const pdfFiles = files.filter((f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf');
  if (pdfFiles.length === 0) return toast('Selecciona archivos PDF válidos.', 'err');

  toast(`Cargando miniaturas de ${pdfFiles.length} PDF(s)…`);
  for (const file of pdfFiles) {
    try {
      const buf = await file.arrayBuffer();
      const bytesForPdfLib = new Uint8Array(buf.slice(0));
      const bytesForPdfJs = new Uint8Array(buf.slice(0));
      const sourceId = crypto.randomUUID();
      pdfOrgSources.push({ id: sourceId, name: file.name, bytes: bytesForPdfLib });

      const pdfDoc = await pdfjsLib.getDocument({ data: bytesForPdfJs }).promise;
      for (let p = 1; p <= pdfDoc.numPages; p += 1) {
        const page = await pdfDoc.getPage(p);
        const vp = page.getViewport({ scale: 0.38 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport: vp }).promise;

        pdfOrgPages.push({
          uid: crypto.randomUUID(),
          sourceId,
          sourceName: file.name,
          pageIndex: p - 1,
          origPageNum: p,
          rotation: 0,
          selected: true,
          thumbCanvas: canvas
        });
      }
      if (pdfOrgSources.length === 1) {
        $('pdfOrgOutName').value = `${stripExt(file.name)}_editado.pdf`;
      }
    } catch (err) {
      toast(`No se pudo abrir ${file.name}: ${err.message}`, 'err');
    }
  }

  renderPdfOrgGrid();
}

function renderPdfOrgGrid() {
  const hasPages = pdfOrgPages.length > 0;
  $('pdfOrgDropzone').classList.toggle('hidden', hasPages);
  $('pdfOrgWorkspace').classList.toggle('hidden', !hasPages);

  const selectedCount = pdfOrgPages.filter((p) => p.selected).length;
  $('pdfOrgCount').textContent = `${pdfOrgPages.length} pág. (${selectedCount} sel.)`;

  const grid = $('pdfPageGrid');
  grid.innerHTML = '';

  pdfOrgPages.forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = `pdf-page-card ${item.selected ? 'selected' : ''}`;
    card.draggable = true;

    card.addEventListener('dragstart', () => {
      dragSrcUid = item.uid;
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => {
      dragSrcUid = null;
      card.classList.remove('dragging');
    });
    card.addEventListener('dragover', (e) => e.preventDefault());
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      if (!dragSrcUid || dragSrcUid === item.uid) return;
      const fromIdx = pdfOrgPages.findIndex((x) => x.uid === dragSrcUid);
      const toIdx = pdfOrgPages.findIndex((x) => x.uid === item.uid);
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = pdfOrgPages.splice(fromIdx, 1);
      pdfOrgPages.splice(toIdx, 0, moved);
      renderPdfOrgGrid();
    });

    const top = document.createElement('div');
    top.className = 'pdf-card-top';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = item.selected;
    chk.addEventListener('change', () => {
      item.selected = chk.checked;
      card.classList.toggle('selected', item.selected);
      const sel = pdfOrgPages.filter((p) => p.selected).length;
      $('pdfOrgCount').textContent = `${pdfOrgPages.length} pág. (${sel} sel.)`;
    });
    const numSpan = document.createElement('strong');
    numSpan.textContent = `#${idx + 1}`;
    const rotBadge = document.createElement('span');
    rotBadge.textContent = item.rotation ? `${item.rotation}°` : '';
    rotBadge.style.color = '#fbbf24';
    top.append(chk, numSpan, rotBadge);

    const thumbBox = document.createElement('div');
    thumbBox.className = 'pdf-thumb-box';
    item.thumbCanvas.style.transform = `rotate(${item.rotation}deg)`;
    thumbBox.appendChild(item.thumbCanvas);
    thumbBox.addEventListener('click', () => {
      chk.checked = !chk.checked;
      chk.dispatchEvent(new Event('change'));
    });

    const title = document.createElement('div');
    title.className = 'pdf-card-title';
    title.title = `${item.sourceName} (pág. orig. ${item.origPageNum})`;
    title.textContent = pdfOrgSources.length > 1 ? `${item.sourceName} · p.${item.origPageNum}` : `Pág. original ${item.origPageNum}`;

    const actions = document.createElement('div');
    actions.className = 'pdf-card-actions';

    const btnLeft = document.createElement('button');
    btnLeft.className = 'icon-btn';
    btnLeft.textContent = '◀';
    btnLeft.title = 'Mover antes';
    btnLeft.disabled = idx === 0;
    btnLeft.addEventListener('click', () => {
      if (idx === 0) return;
      [pdfOrgPages[idx - 1], pdfOrgPages[idx]] = [pdfOrgPages[idx], pdfOrgPages[idx - 1]];
      renderPdfOrgGrid();
    });

    const btnRot = document.createElement('button');
    btnRot.className = 'icon-btn';
    btnRot.textContent = '↻';
    btnRot.title = 'Rotar 90°';
    btnRot.addEventListener('click', () => {
      item.rotation = (item.rotation + 90) % 360;
      renderPdfOrgGrid();
    });

    const btnDel = document.createElement('button');
    btnDel.className = 'icon-btn icon-btn-del';
    btnDel.textContent = '✕';
    btnDel.title = 'Eliminar esta página';
    btnDel.addEventListener('click', () => {
      pdfOrgPages.splice(idx, 1);
      renderPdfOrgGrid();
    });

    const btnRight = document.createElement('button');
    btnRight.className = 'icon-btn';
    btnRight.textContent = '▶';
    btnRight.title = 'Mover después';
    btnRight.disabled = idx === pdfOrgPages.length - 1;
    btnRight.addEventListener('click', () => {
      if (idx >= pdfOrgPages.length - 1) return;
      [pdfOrgPages[idx + 1], pdfOrgPages[idx]] = [pdfOrgPages[idx], pdfOrgPages[idx + 1]];
      renderPdfOrgGrid();
    });

    actions.append(btnLeft, btnRot, btnDel, btnRight);
    card.append(top, thumbBox, title, actions);
    grid.appendChild(card);
  });
}

$('btnPdfSelectAll').addEventListener('click', () => {
  pdfOrgPages.forEach((p) => { p.selected = true; });
  renderPdfOrgGrid();
});

$('btnPdfSelectNone').addEventListener('click', () => {
  pdfOrgPages.forEach((p) => { p.selected = false; });
  renderPdfOrgGrid();
});

$('btnPdfApplyRange').addEventListener('click', () => {
  const raw = $('pdfRangeInput').value.trim();
  if (!raw) return toast('Escribe un rango como 1-3, 5, 8-10', 'err');
  const picked = new Set();
  raw.split(',').forEach((part) => {
    const t = part.trim();
    if (!t) return;
    if (t.includes('-')) {
      const [a, b] = t.split('-').map((n) => parseInt(n.trim(), 10));
      if (Number.isFinite(a) && Number.isFinite(b)) {
        const start = Math.min(a, b);
        const end = Math.max(a, b);
        for (let i = start; i <= end; i += 1) picked.add(i);
      }
    } else {
      const n = parseInt(t, 10);
      if (Number.isFinite(n)) picked.add(n);
    }
  });
  pdfOrgPages.forEach((p, i) => { p.selected = picked.has(i + 1); });
  renderPdfOrgGrid();
});

$('btnPdfRotateSelected').addEventListener('click', () => {
  pdfOrgPages.forEach((p) => {
    if (p.selected) p.rotation = (p.rotation + 90) % 360;
  });
  renderPdfOrgGrid();
});

$('btnPdfDeleteSelected').addEventListener('click', () => {
  pdfOrgPages = pdfOrgPages.filter((p) => !p.selected);
  renderPdfOrgGrid();
});

$('btnPdfClearOrg').addEventListener('click', () => {
  pdfOrgSources.length = 0;
  pdfOrgPages = [];
  renderPdfOrgGrid();
});

async function exportOrganizedPdf(onlySelected) {
  const pagesToExport = onlySelected ? pdfOrgPages.filter((p) => p.selected) : pdfOrgPages;
  if (pagesToExport.length === 0) {
    return toast('No hay páginas seleccionadas para exportar.', 'err');
  }

  try {
    const outPdf = await PDFDocument.create();
    const loadedDocs = new Map();

    for (const src of pdfOrgSources) {
      loadedDocs.set(src.id, await PDFDocument.load(src.bytes, { ignoreEncryption: true }));
    }

    for (const item of pagesToExport) {
      const srcDoc = loadedDocs.get(item.sourceId);
      const [copied] = await outPdf.copyPages(srcDoc, [item.pageIndex]);
      if (item.rotation) {
        const currentAngle = copied.getRotation().angle || 0;
        copied.setRotation(degrees((currentAngle + item.rotation) % 360));
      }
      outPdf.addPage(copied);
    }

    const addNumbers = $('pdfAddPageNumbers').checked;
    const watermark = $('pdfWatermarkText').value.trim();

    if (addNumbers || watermark) {
      const font = await outPdf.embedFont(StandardFonts.HelveticaBold);
      const finalPages = outPdf.getPages();
      finalPages.forEach((pg, idx) => {
        const { width, height } = pg.getSize();
        if (addNumbers) {
          const label = `${idx + 1} / ${finalPages.length}`;
          const size = 10;
          const tw = font.widthOfTextAtSize(label, size);
          pg.drawText(label, {
            x: (width - tw) / 2,
            y: 18,
            size,
            font,
            color: rgb(0.32, 0.35, 0.42)
          });
        }
        if (watermark) {
          const wSize = Math.max(26, Math.min(64, Math.floor(Math.min(width, height) / 9)));
          const tw = font.widthOfTextAtSize(watermark, wSize);
          pg.drawText(watermark, {
            x: Math.max(30, (width - tw * 0.72) / 2),
            y: height * 0.42,
            size: wSize,
            font,
            color: rgb(0.75, 0.2, 0.2),
            opacity: 0.18,
            rotate: degrees(35)
          });
        }
      });
    }

    const pdfBytes = await outPdf.save();
    let desiredName = $('pdfOrgOutName').value.trim() || 'documento_editado.pdf';
    if (!desiredName.toLowerCase().endsWith('.pdf')) desiredName += '.pdf';
    if (onlySelected && !desiredName.includes('extraido')) {
      desiredName = `${stripExt(desiredName)}_extraido.pdf`;
    }

    const saved = await saveBlobToOutput(pdfBytes, desiredName);
    toast(`Guardado: ${saved.fileName} (${formatBytes(saved.sizeBytes)})`, 'ok');
    openInExplorer(saved.filePath);
  } catch (err) {
    toast(`Error al generar PDF: ${err.message}`, 'err');
  }
}

$('btnPdfExportAll').addEventListener('click', () => exportOrganizedPdf(false));
$('btnPdfExportSelected').addEventListener('click', () => exportOrganizedPdf(true));

// --- 1B: Merge PDFs ---
let pdfMergeQueue = []; // { file, pages, size }

wireDropzone($('pdfMergeDropzone'), $('pdfMergeInput'), addPdfMergeFiles);
$('btnPdfMergeAdd').addEventListener('click', () => $('pdfMergeInput').click());

async function addPdfMergeFiles(files) {
  const pdfs = files.filter((f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf');
  for (const file of pdfs) {
    try {
      const buf = await file.arrayBuffer();
      const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
      pdfMergeQueue.push({ file, bytes: new Uint8Array(buf), pages: doc.getPageCount(), size: file.size });
    } catch (err) {
      toast(`No se pudo leer ${file.name}: ${err.message}`, 'err');
    }
  }
  renderPdfMergeList();
}

function renderPdfMergeList() {
  const has = pdfMergeQueue.length > 0;
  $('pdfMergeDropzone').classList.toggle('hidden', has);
  $('pdfMergeCard').classList.toggle('hidden', !has);

  const totalPages = pdfMergeQueue.reduce((acc, x) => acc + x.pages, 0);
  $('pdfMergeTotalInfo').textContent = `${pdfMergeQueue.length} PDFs · ${totalPages} páginas en total`;

  const list = $('pdfMergeList');
  list.innerHTML = '';
  pdfMergeQueue.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'file-item';
    row.innerHTML = `
      <div class="file-item-main">
        <div class="file-item-name">${idx + 1}. ${escapeHtml(item.file.name)}</div>
        <div class="file-item-sub">
          <span>${item.pages} págs.</span>
          <span>·</span>
          <span>${formatBytes(item.size)}</span>
        </div>
      </div>
      <div class="toolbar-group">
        <button class="icon-btn" data-act="up" ${idx === 0 ? 'disabled' : ''}>↑</button>
        <button class="icon-btn" data-act="down" ${idx === pdfMergeQueue.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="icon-btn icon-btn-del" data-act="del">✕</button>
      </div>
    `;
    row.querySelector('[data-act="up"]').addEventListener('click', () => {
      [pdfMergeQueue[idx - 1], pdfMergeQueue[idx]] = [pdfMergeQueue[idx], pdfMergeQueue[idx - 1]];
      renderPdfMergeList();
    });
    row.querySelector('[data-act="down"]').addEventListener('click', () => {
      [pdfMergeQueue[idx + 1], pdfMergeQueue[idx]] = [pdfMergeQueue[idx], pdfMergeQueue[idx + 1]];
      renderPdfMergeList();
    });
    row.querySelector('[data-act="del"]').addEventListener('click', () => {
      pdfMergeQueue.splice(idx, 1);
      renderPdfMergeList();
    });
    list.appendChild(row);
  });
}

$('btnPdfMergeClear').addEventListener('click', () => {
  pdfMergeQueue = [];
  renderPdfMergeList();
});

$('btnPdfMergeRun').addEventListener('click', async () => {
  if (pdfMergeQueue.length < 2) return toast('Añade al menos 2 PDFs para unirlos.', 'err');
  $('btnPdfMergeRun').disabled = true;
  try {
    const merged = await PDFDocument.create();
    for (const item of pdfMergeQueue) {
      const src = await PDFDocument.load(item.bytes, { ignoreEncryption: true });
      const copied = await merged.copyPages(src, src.getPageIndices());
      copied.forEach((p) => merged.addPage(p));
    }
    const bytes = await merged.save();
    let outName = $('pdfMergeName').value.trim() || 'PDF_Unido.pdf';
    if (!outName.toLowerCase().endsWith('.pdf')) outName += '.pdf';
    const saved = await saveBlobToOutput(bytes, outName);
    toast(`PDF unido guardado: ${saved.fileName}`, 'ok');
    openInExplorer(saved.filePath);
  } catch (err) {
    toast(`Error al unir PDFs: ${err.message}`, 'err');
  } finally {
    $('btnPdfMergeRun').disabled = false;
  }
});

// --- 1C: Compress PDF ---
document.querySelectorAll('#pdfCompressPresets .preset-card').forEach((card) => {
  card.addEventListener('click', () => {
    document.querySelectorAll('#pdfCompressPresets .preset-card').forEach((c) => c.classList.remove('active'));
    card.classList.add('active');
    card.querySelector('input').checked = true;
  });
});

const COMPRESS_CONFIGS = {
  high: { scale: 190 / 72, quality: 0.86 },
  balanced: { scale: 150 / 72, quality: 0.78 },
  extreme: { scale: 110 / 72, quality: 0.62 }
};

wireDropzone($('pdfCompressDropzone'), $('pdfCompressInput'), async (files) => {
  const pdfs = files.filter((f) => f.name.toLowerCase().endsWith('.pdf'));
  if (pdfs.length === 0) return toast('Selecciona archivos PDF.', 'err');

  const level = document.querySelector('input[name="pdfCompLevel"]:checked')?.value || 'balanced';
  const cfg = COMPRESS_CONFIGS[level] || COMPRESS_CONFIGS.balanced;

  $('pdfCompressProgressWrap').classList.remove('hidden');

  for (const file of pdfs) {
    try {
      const origSize = file.size;
      const buf = await file.arrayBuffer();
      const srcPdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
      const outPdf = await PDFDocument.create();

      for (let i = 1; i <= srcPdf.numPages; i += 1) {
        const pct = Math.round(((i - 1) / srcPdf.numPages) * 100);
        $('pdfCompressStatus').textContent = `Comprimiendo ${file.name} (pág. ${i}/${srcPdf.numPages})…`;
        $('pdfCompressPct').textContent = `${pct}%`;
        $('pdfCompressFill').style.width = `${pct}%`;

        const page = await srcPdf.getPage(i);
        const origVp = page.getViewport({ scale: 1 });
        const renderVp = page.getViewport({ scale: cfg.scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(renderVp.width));
        canvas.height = Math.max(1, Math.floor(renderVp.height));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: renderVp }).promise;

        const jpgBlob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', cfg.quality));
        const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
        const jpgImg = await outPdf.embedJpg(jpgBytes);

        const newPage = outPdf.addPage([origVp.width, origVp.height]);
        newPage.drawImage(jpgImg, { x: 0, y: 0, width: origVp.width, height: origVp.height });
      }

      const compressedBytes = await outPdf.save({ useObjectStreams: true });
      // If original was pure vector text and smaller than rasterized version, keep cleanest smallest bytes
      const finalBytes = compressedBytes.byteLength < origSize ? compressedBytes : new Uint8Array(buf);
      const saved = await saveBlobToOutput(finalBytes, `${stripExt(file.name)}_comprimido.pdf`);

      const diffPct = Math.max(0, Math.round((1 - saved.sizeBytes / origSize) * 100));
      $('pdfCompressPct').textContent = '100%';
      $('pdfCompressFill').style.width = '100%';
      $('pdfCompressStatus').textContent = 'Compresión completada';

      const row = document.createElement('div');
      row.className = 'file-item';
      row.innerHTML = `
        <div class="file-item-main">
          <div class="file-item-name">${escapeHtml(saved.fileName)}</div>
          <div class="file-item-sub">
            <span>${formatBytes(origSize)} → <strong>${formatBytes(saved.sizeBytes)}</strong></span>
            <span class="tag-ok">${diffPct > 0 ? `-${diffPct}% ahorrado` : 'Ya estaba al mínimo óptimo'}</span>
          </div>
        </div>
        <button class="btn btn-secondary btn-sm">📂 Ver</button>
      `;
      row.querySelector('button').addEventListener('click', () => openInExplorer(saved.filePath));
      $('pdfCompressResults').prepend(row);
      toast(`PDF comprimido: ${saved.fileName}`, 'ok');
    } catch (err) {
      toast(`Error comprimiendo ${file.name}: ${err.message}`, 'err');
    }
  }
});

// --- 1D: Images <-> PDF ---
let imgToPdfQueue = [];

wireDropzone($('imgToPdfDropzone'), $('imgToPdfInput'), addImgToPdfFiles);

function addImgToPdfFiles(files) {
  const imgs = files.filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(f.name));
  if (imgs.length === 0) return toast('Añade imágenes válidas.', 'err');
  imgToPdfQueue.push(...imgs);
  renderImgToPdfList();
}

function renderImgToPdfList() {
  const list = $('imgToPdfList');
  list.innerHTML = '';
  $('btnImgToPdfRun').disabled = imgToPdfQueue.length === 0;

  imgToPdfQueue.forEach((file, idx) => {
    const row = document.createElement('div');
    row.className = 'file-item';
    row.innerHTML = `
      <div class="file-item-main">
        <div class="file-item-name">${idx + 1}. ${escapeHtml(file.name)}</div>
        <div class="file-item-sub">${formatBytes(file.size)}</div>
      </div>
      <div class="toolbar-group">
        <button class="icon-btn" data-act="up" ${idx === 0 ? 'disabled' : ''}>↑</button>
        <button class="icon-btn" data-act="down" ${idx === imgToPdfQueue.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="icon-btn icon-btn-del" data-act="del">✕</button>
      </div>
    `;
    row.querySelector('[data-act="up"]').addEventListener('click', () => {
      [imgToPdfQueue[idx - 1], imgToPdfQueue[idx]] = [imgToPdfQueue[idx], imgToPdfQueue[idx - 1]];
      renderImgToPdfList();
    });
    row.querySelector('[data-act="down"]').addEventListener('click', () => {
      [imgToPdfQueue[idx + 1], imgToPdfQueue[idx]] = [imgToPdfQueue[idx], imgToPdfQueue[idx + 1]];
      renderImgToPdfList();
    });
    row.querySelector('[data-act="del"]').addEventListener('click', () => {
      imgToPdfQueue.splice(idx, 1);
      renderImgToPdfList();
    });
    list.appendChild(row);
  });
}

$('btnImgToPdfClear').addEventListener('click', () => {
  imgToPdfQueue = [];
  renderImgToPdfList();
});

async function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`No se pudo decodificar la imagen ${file.name}`));
    };
    img.src = url;
  });
}

$('btnImgToPdfRun').addEventListener('click', async () => {
  if (imgToPdfQueue.length === 0) return;
  $('btnImgToPdfRun').disabled = true;
  try {
    const pdfDoc = await PDFDocument.create();
    const layout = $('imgToPdfLayout').value;

    for (const file of imgToPdfQueue) {
      const img = await loadImageElement(file);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);

      const jpgBlob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
      const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
      const embedded = await pdfDoc.embedJpg(jpgBytes);

      if (layout === 'fit') {
        const page = pdfDoc.addPage([canvas.width, canvas.height]);
        page.drawImage(embedded, { x: 0, y: 0, width: canvas.width, height: canvas.height });
      } else {
        const isLandscape = layout === 'a4-auto' && canvas.width > canvas.height;
        const pw = isLandscape ? 841.89 : 595.28;
        const ph = isLandscape ? 595.28 : 841.89;
        const margin = 28;
        const maxW = pw - margin * 2;
        const maxH = ph - margin * 2;
        const ratio = Math.min(maxW / canvas.width, maxH / canvas.height);
        const drawW = canvas.width * ratio;
        const drawH = canvas.height * ratio;
        const page = pdfDoc.addPage([pw, ph]);
        page.drawImage(embedded, {
          x: (pw - drawW) / 2,
          y: (ph - drawH) / 2,
          width: drawW,
          height: drawH
        });
      }
    }

    const bytes = await pdfDoc.save();
    let name = $('imgToPdfName').value.trim() || 'Imagenes_a_PDF.pdf';
    if (!name.toLowerCase().endsWith('.pdf')) name += '.pdf';
    const saved = await saveBlobToOutput(bytes, name);
    toast(`PDF creado con ${imgToPdfQueue.length} imágenes: ${saved.fileName}`, 'ok');
    openInExplorer(saved.filePath);
  } catch (err) {
    toast(`Error creando PDF: ${err.message}`, 'err');
  } finally {
    $('btnImgToPdfRun').disabled = false;
  }
});

// PDF -> Images (+ automatic ZIP)
wireDropzone($('pdfToImgDropzone'), $('pdfToImgInput'), async (files) => {
  const file = files[0];
  if (!file) return;

  const fmt = $('pdfToImgFormat').value; // png | jpg
  const scale = Number($('pdfToImgDpi').value) || 2;
  const baseName = stripExt(file.name);
  const subfolder = `${baseName}_imagenes`;

  $('pdfToImgProgressWrap').classList.remove('hidden');
  $('pdfToImgResult').classList.add('hidden');

  try {
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    const savedPaths = [];

    for (let i = 1; i <= pdf.numPages; i += 1) {
      const pct = Math.round(((i - 1) / pdf.numPages) * 100);
      $('pdfToImgStatus').textContent = `Renderizando página ${i} de ${pdf.numPages}…`;
      $('pdfToImgPct').textContent = `${pct}%`;
      $('pdfToImgFill').style.width = `${pct}%`;

      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      const mime = fmt === 'jpg' ? 'image/jpeg' : 'image/png';
      const blob = await new Promise((r) => canvas.toBlob(r, mime, 0.92));
      const numStr = String(i).padStart(3, '0');
      const saved = await saveBlobToOutput(blob, `${baseName}_pag_${numStr}.${fmt}`, subfolder);
      savedPaths.push(saved.filePath);
    }

    $('pdfToImgStatus').textContent = 'Empaquetando ZIP…';
    $('pdfToImgPct').textContent = '100%';
    $('pdfToImgFill').style.width = '100%';

    const zipRes = await createZipOnServer(savedPaths, `${baseName}_imagenes.zip`);
    const banner = $('pdfToImgResult');
    banner.classList.remove('hidden');
    banner.innerHTML = `
      <span>✅ <strong>${pdf.numPages} imágenes</strong> guardadas en <code>${escapeHtml(subfolder)}</code> + ZIP <code>${escapeHtml(zipRes.fileName)}</code></span>
      <button class="btn btn-secondary btn-sm" id="btnOpenPdfImgsZip">📂 Ver en carpeta</button>
    `;
    $('btnOpenPdfImgsZip').addEventListener('click', () => openInExplorer(zipRes.filePath));
    toast(`Exportadas ${pdf.numPages} páginas a imágenes + ZIP.`, 'ok');
  } catch (err) {
    toast(`Error exportando PDF a imágenes: ${err.message}`, 'err');
  }
});

// ============================================================================
// MODULE 2: UNIVERSAL BATCH CONVERTER (Canvas + Multi-size .ICO + FFmpeg)
// ============================================================================

let convQueue = []; // { id, file, status, outPath, outName, outSize, error }

wireDropzone($('convDropzone'), $('convInput'), addConverterFiles);

function updateConvSettingsUI() {
  const target = $('convTarget').value;
  const isImg = ['png', 'jpg', 'webp'].includes(target);
  const isLossy = ['jpg', 'webp'].includes(target);
  const isIco = target === 'ico';
  const isGif = target === 'gif';
  const isMedia = ['gif', 'mp4', 'webm', 'mp3', 'wav', 'flac', 'm4a', 'ogg'].includes(target);

  $('convOptsImage').classList.toggle('hidden', !isImg);
  $('convQualityField').classList.toggle('hidden', !isLossy);
  $('convOptsIco').classList.toggle('hidden', !isIco);
  $('convOptsGif').classList.toggle('hidden', !isGif);
  $('convOptsTrim').classList.toggle('hidden', !isMedia);
}

$('convTarget').addEventListener('change', updateConvSettingsUI);
$('convQuality').addEventListener('input', () => {
  $('convQualityVal').textContent = `${$('convQuality').value}%`;
});
updateConvSettingsUI();

function addConverterFiles(files) {
  for (const file of files) {
    convQueue.push({
      id: crypto.randomUUID(),
      file,
      status: 'pending',
      outPath: null,
      outName: null,
      outSize: 0,
      error: null
    });
  }
  // Auto-suggest smart target based on first dropped file if queue was empty before
  if (convQueue.length === files.length && files[0]) {
    const ext = (files[0].name.split('.').pop() || '').toLowerCase();
    if (['mp4', 'mov', 'mkv', 'webm', 'avi'].includes(ext)) {
      $('convTarget').value = 'gif';
      updateConvSettingsUI();
    } else if (['webp', 'avif', 'heic', 'svg', 'bmp'].includes(ext)) {
      $('convTarget').value = 'png';
      updateConvSettingsUI();
    } else if (['wav', 'flac', 'ogg', 'm4a'].includes(ext)) {
      $('convTarget').value = 'mp3';
      updateConvSettingsUI();
    }
  }
  renderConvQueue();
}

function renderConvQueue() {
  $('convCount').textContent = `${convQueue.length} archivo(s)`;
  $('btnConvRun').disabled = convQueue.length === 0;
  const doneItems = convQueue.filter((x) => x.status === 'done' && x.outPath);
  $('btnConvZip').classList.toggle('hidden', doneItems.length < 2);

  const list = $('convList');
  if (convQueue.length === 0) {
    list.innerHTML = '<div class="empty-hint">Todavía no has añadido archivos a la cola.</div>';
    return;
  }

  list.innerHTML = '';
  convQueue.forEach((item, idx) => {
    let statusHtml = '<span>En espera</span>';
    if (item.status === 'working') statusHtml = '<span style="color:#fbbf24">⏳ Convirtiendo…</span>';
    if (item.status === 'done') {
      statusHtml = `<span class="tag-ok">✓ ${escapeHtml(item.outName)} (${formatBytes(item.outSize)})</span>`;
    }
    if (item.status === 'error') {
      statusHtml = `<span class="tag-err">✕ ${escapeHtml(item.error || 'Error')}</span>`;
    }

    const row = document.createElement('div');
    row.className = 'file-item';
    row.innerHTML = `
      <div class="file-item-main">
        <div class="file-item-name">${escapeHtml(item.file.name)}</div>
        <div class="file-item-sub">
          <span>${formatBytes(item.file.size)}</span>
          <span>·</span>
          ${statusHtml}
        </div>
      </div>
      <div class="toolbar-group">
        ${item.outPath ? '<button class="btn btn-secondary btn-sm" data-act="open">📂 Ver</button>' : ''}
        <button class="icon-btn icon-btn-del" data-act="del">✕</button>
      </div>
    `;
    const openBtn = row.querySelector('[data-act="open"]');
    if (openBtn) openBtn.addEventListener('click', () => openInExplorer(item.outPath));
    row.querySelector('[data-act="del"]').addEventListener('click', () => {
      convQueue.splice(idx, 1);
      renderConvQueue();
    });
    list.appendChild(row);
  });
}

$('btnConvClear').addEventListener('click', () => {
  convQueue = [];
  $('convProgressWrap').classList.add('hidden');
  renderConvQueue();
});

// Pure-JS Multi-Resolution Windows .ICO Encoder (16, 32, 48, 64, 256 px PNG layers)
async function buildMultiSizeIco(img, keepAspect = true) {
  const sizes = [16, 32, 48, 64, 256];
  const pngBuffers = [];

  for (const sz of sizes) {
    const canvas = document.createElement('canvas');
    canvas.width = sz;
    canvas.height = sz;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;

    if (keepAspect) {
      const scale = Math.min(sz / iw, sz / ih);
      const dw = Math.max(1, Math.round(iw * scale));
      const dh = Math.max(1, Math.round(ih * scale));
      ctx.drawImage(img, Math.floor((sz - dw) / 2), Math.floor((sz - dh) / 2), dw, dh);
    } else {
      const side = Math.min(iw, ih);
      const sx = Math.floor((iw - side) / 2);
      const sy = Math.floor((ih - side) / 2);
      ctx.drawImage(img, sx, sy, side, side, 0, 0, sz, sz);
    }

    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    pngBuffers.push(new Uint8Array(await blob.arrayBuffer()));
  }

  const headerSize = 6 + sizes.length * 16;
  const totalBytes = headerSize + pngBuffers.reduce((acc, b) => acc + b.byteLength, 0);
  const ico = new Uint8Array(totalBytes);
  const view = new DataView(ico.buffer);

  view.setUint16(0, 0, true);            // Reserved
  view.setUint16(2, 1, true);            // Type 1 = ICO
  view.setUint16(4, sizes.length, true); // Count

  let dataOffset = headerSize;
  sizes.forEach((sz, idx) => {
    const entryOffset = 6 + idx * 16;
    const png = pngBuffers[idx];
    ico[entryOffset] = sz === 256 ? 0 : sz;
    ico[entryOffset + 1] = sz === 256 ? 0 : sz;
    ico[entryOffset + 2] = 0;
    ico[entryOffset + 3] = 0;
    view.setUint16(entryOffset + 4, 1, true);               // Color planes
    view.setUint16(entryOffset + 6, 32, true);              // 32-bit RGBA
    view.setUint32(entryOffset + 8, png.byteLength, true);  // Size of PNG payload
    view.setUint32(entryOffset + 12, dataOffset, true);     // Offset of PNG payload

    ico.set(png, dataOffset);
    dataOffset += png.byteLength;
  });

  return ico;
}

async function convertImageInBrowser(file, target, qualityPct, maxWidth, icoFit) {
  const img = await loadImageElement(file);
  if (target === 'ico') {
    const icoBytes = await buildMultiSizeIco(img, icoFit);
    return saveBlobToOutput(icoBytes, `${stripExt(file.name)}.ico`);
  }

  let w = img.naturalWidth || img.width;
  let h = img.naturalHeight || img.height;
  if (maxWidth > 0 && w > maxWidth) {
    h = Math.max(1, Math.round((h * maxWidth) / w));
    w = maxWidth;
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (target === 'jpg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(img, 0, 0, w, h);

  const mime = target === 'jpg' ? 'image/jpeg' : target === 'webp' ? 'image/webp' : 'image/png';
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo codificar la imagen.'))), mime, qualityPct / 100);
  });
  return saveBlobToOutput(blob, `${stripExt(file.name)}.${target}`);
}

async function convertViaFfmpegServer(file, opts) {
  const qs = new URLSearchParams({
    filename: file.name,
    target: opts.target,
    fps: String(opts.fps || 15),
    width: String(opts.width || 0),
    start: String(opts.start || 0),
    duration: String(opts.duration || 0),
    quality: String(opts.quality || 90)
  });

  const res = await fetch(`/api/media/convert?${qs.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Error en la conversión con FFmpeg.');
  }
  return data;
}

$('btnConvRun').addEventListener('click', async () => {
  if (convQueue.length === 0) return;

  const target = $('convTarget').value;
  const quality = Number($('convQuality').value) || 90;
  const maxWidth = Number($('convMaxWidth').value) || 0;
  const icoFit = $('convIcoFit').checked;
  const gifFps = Number($('convGifFps').value) || 15;
  const gifWidth = Number($('convGifWidth').value) || 600;
  const startSec = Number($('convStartSec').value) || 0;
  const durationSec = Number($('convDurationSec').value) || 0;

  const browserTargets = new Set(['png', 'jpg', 'webp', 'ico']);

  $('btnConvRun').disabled = true;
  $('convProgressWrap').classList.remove('hidden');

  let completed = 0;
  for (let i = 0; i < convQueue.length; i += 1) {
    const item = convQueue[i];
    item.status = 'working';
    item.error = null;
    renderConvQueue();

    const pct = Math.round((i / convQueue.length) * 100);
    $('convProgressText').textContent = `Procesando (${i + 1}/${convQueue.length}): ${item.file.name}`;
    $('convProgressPct').textContent = `${pct}%`;
    $('convProgressFill').style.width = `${pct}%`;

    const ext = (item.file.name.split('.').pop() || '').toLowerCase();
    const isBrowserImage = (item.file.type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'gif', 'svg', 'ico'].includes(ext))
      && !['heic', 'heif', 'tif', 'tiff'].includes(ext);

    try {
      let saved;
      if (browserTargets.has(target) && isBrowserImage) {
        saved = await convertImageInBrowser(item.file, target, quality, maxWidth, icoFit);
      } else {
        if (target === 'ico') {
          throw new Error('Para crear un .ICO usa una imagen (PNG, JPG, WEBP o SVG).');
        }
        saved = await convertViaFfmpegServer(item.file, {
          target,
          fps: gifFps,
          width: target === 'gif' ? gifWidth : maxWidth,
          start: startSec,
          duration: durationSec,
          quality
        });
      }
      item.status = 'done';
      item.outPath = saved.filePath;
      item.outName = saved.fileName;
      item.outSize = saved.sizeBytes;
      completed += 1;
    } catch (err) {
      item.status = 'error';
      item.error = err.message;
    }
    renderConvQueue();
  }

  $('convProgressText').textContent = `Completado: ${completed} de ${convQueue.length} convertidos`;
  $('convProgressPct').textContent = '100%';
  $('convProgressFill').style.width = '100%';
  $('btnConvRun').disabled = false;

  if (completed > 0) {
    toast(`Lote terminado: ${completed} archivo(s) guardados en tu carpeta.`, 'ok');
  }
});

$('btnConvZip').addEventListener('click', async () => {
  const paths = convQueue.filter((x) => x.status === 'done' && x.outPath).map((x) => x.outPath);
  if (paths.length === 0) return;
  try {
    const zip = await createZipOnServer(paths, 'FileForge_Convertidos.zip');
    toast(`ZIP creado: ${zip.fileName} (${formatBytes(zip.sizeBytes)})`, 'ok');
    openInExplorer(zip.filePath);
  } catch (err) {
    toast(err.message, 'err');
  }
});

// ============================================================================
// MODULE 3: AI BACKGROUND REMOVER (@huggingface/transformers v3 ONNX Local)
// ============================================================================

let tfModule = null;
const loadedAiModels = new Map(); // modelId -> { model, processor, device }
let bgSourceFile = null;
let bgOrigCanvas = null; // Full-res original
let bgCutoutCanvas = null; // Full-res transparent cutout
let bgSelectedColor = 'transparent';
let bgShowingOriginal = false;

wireDropzone($('bgDropzone'), $('bgInput'), (files) => {
  if (files[0]) loadBgSourceFile(files[0]);
});
$('btnBgSelectNew').addEventListener('click', () => $('bgInput').click());

async function ensureTransformersLoaded() {
  if (tfModule) return tfModule;
  tfModule = await import('./vendor/transformers.min.js');
  tfModule.env.allowLocalModels = false;
  if (tfModule.env.backends && tfModule.env.backends.onnx && tfModule.env.backends.onnx.wasm) {
    tfModule.env.backends.onnx.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.2.4/dist/';
  }
  return tfModule;
}

async function getAiRemoverModel(modelId) {
  if (loadedAiModels.has(modelId)) return loadedAiModels.get(modelId);

  const { AutoModel, AutoProcessor } = await ensureTransformersLoaded();
  let useWebGpu = false;
  if (navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) useWebGpu = true;
    } catch {
      useWebGpu = false;
    }
  }

  const onProgress = (info) => {
    if (!info) return;
    if (info.status === 'progress' && Number.isFinite(info.progress)) {
      const p = Math.round(info.progress);
      $('bgProgressText').textContent = `Descargando modelo IA (${info.file || 'pesos ONNX'})…`;
      $('bgProgressPct').textContent = `${p}%`;
      $('bgProgressFill').style.width = `${p}%`;
    } else if (info.status === 'initiate') {
      $('bgProgressText').textContent = `Preparando ${modelId}…`;
    }
  };

  let model;
  let deviceUsed = 'wasm';
  if (useWebGpu) {
    try {
      model = await AutoModel.from_pretrained(modelId, {
        device: 'webgpu',
        progress_callback: onProgress
      });
      deviceUsed = 'webgpu';
    } catch {
      model = null;
    }
  }
  if (!model) {
    model = await AutoModel.from_pretrained(modelId, {
      device: 'wasm',
      progress_callback: onProgress
    });
    deviceUsed = 'wasm';
  }

  const processor = await AutoProcessor.from_pretrained(modelId, {
    progress_callback: onProgress
  });

  $('bgDeviceBadge').textContent = deviceUsed === 'webgpu'
    ? '⚡ Aceleración GPU (WebGPU Activo)'
    : '🧠 Motor CPU Local (ONNX WASM)';

  const bundle = { model, processor, device: deviceUsed };
  loadedAiModels.set(modelId, bundle);
  return bundle;
}

async function loadBgSourceFile(file) {
  bgSourceFile = file;
  $('bgSavedBanner').classList.add('hidden');
  await runBackgroundRemoval();
}

async function runBackgroundRemoval() {
  if (!bgSourceFile) return;

  const modelId = $('bgModelSelect').value;
  $('bgDropzone').classList.add('hidden');
  $('bgCanvasWrap').classList.remove('hidden');
  $('bgProgressWrap').classList.remove('hidden');
  $('bgProgressFill').style.width = '12%';
  $('bgProgressText').textContent = 'Cargando imagen e iniciando motor IA…';
  $('bgProgressPct').textContent = '';
  $('btnBgProcess').disabled = true;
  $('btnBgSave').disabled = true;
  $('btnBgCopy').disabled = true;

  const objUrl = URL.createObjectURL(bgSourceFile);
  try {
    // Draw original image first so user sees it immediately
    const htmlImg = await loadImageElement(bgSourceFile);
    const w = htmlImg.naturalWidth || htmlImg.width;
    const h = htmlImg.naturalHeight || htmlImg.height;

    bgOrigCanvas = document.createElement('canvas');
    bgOrigCanvas.width = w;
    bgOrigCanvas.height = h;
    bgOrigCanvas.getContext('2d').drawImage(htmlImg, 0, 0, w, h);

    bgShowingOriginal = true;
    renderBgDisplayCanvas();

    const { RawImage } = await ensureTransformersLoaded();
    const { model, processor } = await getAiRemoverModel(modelId);

    $('bgProgressText').textContent = 'Recortando sujeto con IA local…';
    $('bgProgressFill').style.width = '82%';
    $('bgProgressPct').textContent = '';

    const rawImg = await RawImage.fromURL(objUrl);
    const procOut = await processor(rawImg);
    const pixelValues = procOut.pixel_values || procOut.input;

    // Detect expected ONNX input tensor key name ('input' vs 'pixel_values')
    const inputNames = model.sessions && model.sessions.model && model.sessions.model.inputNames;
    const inputKey = Array.isArray(inputNames) && inputNames.length > 0 ? inputNames[0] : 'input';
    const inferOut = await model({ [inputKey]: pixelValues });

    const outTensor = inferOut.output || Object.values(inferOut)[0];
    const dims = outTensor.dims;
    const maskH = dims[dims.length - 2];
    const maskW = dims[dims.length - 1];
    const maskData = outTensor.data;

    // Min-max normalize alpha mask for crisp foreground & clean 0-alpha background
    let minV = Infinity;
    let maxV = -Infinity;
    const len = maskW * maskH;
    for (let i = 0; i < len; i += 1) {
      const v = maskData[i];
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const range = maxV - minV || 1;

    const smallMaskCanvas = document.createElement('canvas');
    smallMaskCanvas.width = maskW;
    smallMaskCanvas.height = maskH;
    const sCtx = smallMaskCanvas.getContext('2d');
    const imgData = sCtx.createImageData(maskW, maskH);
    const px = imgData.data;
    for (let i = 0; i < len; i += 1) {
      const norm = Math.max(0, Math.min(255, Math.round(((maskData[i] - minV) / range) * 255)));
      const p = i * 4;
      px[p] = 255;
      px[p + 1] = 255;
      px[p + 2] = 255;
      px[p + 3] = norm;
    }
    sCtx.putImageData(imgData, 0, 0);

    // Composite full-resolution cutout
    bgCutoutCanvas = document.createElement('canvas');
    bgCutoutCanvas.width = w;
    bgCutoutCanvas.height = h;
    const cCtx = bgCutoutCanvas.getContext('2d');
    cCtx.imageSmoothingEnabled = true;
    cCtx.imageSmoothingQuality = 'high';
    cCtx.drawImage(bgOrigCanvas, 0, 0);
    cCtx.globalCompositeOperation = 'destination-in';
    cCtx.drawImage(smallMaskCanvas, 0, 0, w, h);
    cCtx.globalCompositeOperation = 'source-over';

    bgShowingOriginal = false;
    renderBgDisplayCanvas();

    $('bgProgressFill').style.width = '100%';
    $('bgProgressText').textContent = '¡Fondo eliminado con éxito!';
    $('btnBgToggleView').classList.remove('hidden');
    $('btnBgSave').disabled = false;
    $('btnBgCopy').disabled = false;
    toast('Fondo eliminado con IA local.', 'ok');
  } catch (err) {
    toast(`Error en IA Quitar Fondo: ${err.message}`, 'err');
    $('bgProgressText').textContent = `Error: ${err.message}`;
  } finally {
    URL.revokeObjectURL(objUrl);
    $('btnBgProcess').disabled = !bgSourceFile;
  }
}

function renderBgDisplayCanvas() {
  const dest = $('bgResultCanvas');
  const src = bgShowingOriginal || !bgCutoutCanvas ? bgOrigCanvas : bgCutoutCanvas;
  if (!src) return;

  dest.width = src.width;
  dest.height = src.height;
  const ctx = dest.getContext('2d');
  ctx.clearRect(0, 0, dest.width, dest.height);

  if (!bgShowingOriginal && bgCutoutCanvas && bgSelectedColor !== 'transparent') {
    ctx.fillStyle = bgSelectedColor;
    ctx.fillRect(0, 0, dest.width, dest.height);
  }
  ctx.drawImage(src, 0, 0);
}

$('btnBgProcess').addEventListener('click', runBackgroundRemoval);

$('btnBgToggleView').addEventListener('click', () => {
  bgShowingOriginal = !bgShowingOriginal;
  $('btnBgToggleView').textContent = bgShowingOriginal ? '👁️ Viendo original (pulsa para recorte)' : '👁️ Ver imagen original';
  renderBgDisplayCanvas();
});

document.querySelectorAll('#bgColorSwatches .swatch[data-bg]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#bgColorSwatches .swatch').forEach((s) => s.classList.remove('active'));
    btn.classList.add('active');
    bgSelectedColor = btn.dataset.bg;
    bgShowingOriginal = false;
    renderBgDisplayCanvas();
  });
});

$('bgCustomColor').addEventListener('input', (e) => {
  document.querySelectorAll('#bgColorSwatches .swatch').forEach((s) => s.classList.remove('active'));
  e.target.closest('.swatch').classList.add('active');
  bgSelectedColor = e.target.value;
  bgShowingOriginal = false;
  renderBgDisplayCanvas();
});

async function getFinalBgBlob() {
  if (!bgCutoutCanvas) throw new Error('Aún no hay ningún recorte generado.');
  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = bgCutoutCanvas.width;
  exportCanvas.height = bgCutoutCanvas.height;
  const ctx = exportCanvas.getContext('2d');
  if (bgSelectedColor !== 'transparent') {
    ctx.fillStyle = bgSelectedColor;
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
  }
  ctx.drawImage(bgCutoutCanvas, 0, 0);
  return new Promise((r) => exportCanvas.toBlob(r, 'image/png'));
}

$('btnBgSave').addEventListener('click', async () => {
  try {
    const blob = await getFinalBgBlob();
    const base = bgSourceFile ? stripExt(bgSourceFile.name) : 'imagen';
    const suffix = bgSelectedColor === 'transparent' ? '_sin_fondo.png' : '_fondo_color.png';
    const saved = await saveBlobToOutput(blob, `${base}${suffix}`);
    const banner = $('bgSavedBanner');
    banner.classList.remove('hidden');
    banner.innerHTML = `
      <span>✅ Guardado como <strong>${escapeHtml(saved.fileName)}</strong> (${formatBytes(saved.sizeBytes)})</span>
      <button class="btn btn-secondary btn-sm" id="btnBgOpenSaved">📂 Ver en carpeta</button>
    `;
    $('btnBgOpenSaved').addEventListener('click', () => openInExplorer(saved.filePath));
    toast(`Guardado: ${saved.fileName}`, 'ok');
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('btnBgCopy').addEventListener('click', async () => {
  try {
    const blob = await getFinalBgBlob();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('Imagen recortada copiada al portapapeles.', 'ok');
  } catch (err) {
    toast(`No se pudo copiar al portapapeles: ${err.message}`, 'err');
  }
});

// ============================================================================
// MODULE 4: LOCAL OCR (Tesseract.js v5 — Images, Ctrl+V & Scanned PDFs)
// ============================================================================

let ocrCurrentFile = null;

wireDropzone($('ocrDropzone'), $('ocrInput'), (files) => {
  if (files[0]) loadOcrFile(files[0], true);
});

function updateOcrWordCount() {
  const txt = $('ocrOutput').value.trim();
  const words = txt ? txt.split(/\s+/).length : 0;
  $('ocrCharCount').textContent = `${words} palabras · ${txt.length} caract.`;
}

$('ocrOutput').addEventListener('input', updateOcrWordCount);

function loadOcrFile(file, autoRun = false) {
  ocrCurrentFile = file;
  $('btnOcrRun').disabled = false;

  if (file.type.startsWith('image/')) {
    const url = URL.createObjectURL(file);
    $('ocrPreviewImg').onload = () => URL.revokeObjectURL(url);
    $('ocrPreviewImg').src = url;
    $('ocrPreviewBox').classList.remove('hidden');
  } else {
    $('ocrPreviewBox').classList.add('hidden');
  }

  if (autoRun) runOcrExtraction();
}

async function runOcrExtraction() {
  if (!ocrCurrentFile) return;
  const lang = $('ocrLang').value;
  $('btnOcrRun').disabled = true;
  $('ocrProgressWrap').classList.remove('hidden');
  $('ocrProgressFill').style.width = '5%';
  $('ocrProgressText').textContent = 'Iniciando motor OCR Tesseract…';
  $('ocrProgressPct').textContent = '0%';

  let worker = null;
  try {
    const workerUrl = new URL('vendor/tesseract-worker.min.js', window.location.href).href;
    worker = await window.Tesseract.createWorker(lang, 1, {
      workerPath: workerUrl,
      logger: (m) => {
        if (m && typeof m.progress === 'number') {
          const p = Math.round(m.progress * 100);
          $('ocrProgressPct').textContent = `${p}%`;
          $('ocrProgressFill').style.width = `${p}%`;
          if (m.status === 'recognizing text') {
            $('ocrProgressText').textContent = 'Reconociendo texto…';
          } else if (m.status) {
            $('ocrProgressText').textContent = `OCR: ${m.status}…`;
          }
        }
      }
    });

    const isPdf = ocrCurrentFile.name.toLowerCase().endsWith('.pdf') || ocrCurrentFile.type === 'application/pdf';
    const pieces = [];

    if (isPdf) {
      const buf = await ocrCurrentFile.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
      for (let i = 1; i <= pdf.numPages; i += 1) {
        $('ocrProgressText').textContent = `Leyendo página ${i} de ${pdf.numPages} del PDF…`;
        const page = await pdf.getPage(i);
        const vp = page.getViewport({ scale: 2.2 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;

        if (i === 1) {
          $('ocrPreviewImg').src = canvas.toDataURL('image/jpeg', 0.75);
          $('ocrPreviewBox').classList.remove('hidden');
        }

        const { data } = await worker.recognize(canvas);
        pieces.push(pdf.numPages > 1 ? `--- Página ${i} ---\n${data.text.trim()}` : data.text.trim());
      }
    } else {
      const { data } = await worker.recognize(ocrCurrentFile);
      pieces.push(data.text.trim());
    }

    $('ocrOutput').value = pieces.join('\n\n');
    updateOcrWordCount();
    $('ocrProgressText').textContent = '¡Texto extraído correctamente!';
    $('ocrProgressPct').textContent = '100%';
    $('ocrProgressFill').style.width = '100%';
    toast('OCR finalizado.', 'ok');
  } catch (err) {
    toast(`Error en OCR: ${err.message}`, 'err');
    $('ocrProgressText').textContent = `Error: ${err.message}`;
  } finally {
    if (worker) {
      try { await worker.terminate(); } catch { /* ignore */ }
    }
    $('btnOcrRun').disabled = !ocrCurrentFile;
  }
}

$('btnOcrRun').addEventListener('click', runOcrExtraction);

$('btnOcrClear').addEventListener('click', () => {
  ocrCurrentFile = null;
  $('ocrOutput').value = '';
  $('ocrPreviewBox').classList.add('hidden');
  $('ocrProgressWrap').classList.add('hidden');
  $('btnOcrRun').disabled = true;
  updateOcrWordCount();
});

$('btnOcrCleanLines').addEventListener('click', () => {
  const raw = $('ocrOutput').value;
  if (!raw.trim()) return;
  // Preserve paragraph breaks (\n\n) and page headers, join single mid-sentence line breaks
  const cleaned = raw
    .replace(/\r\n/g, '\n')
    .replace(/-\n([a-záéíóúñ])/gi, '$1')
    .split(/\n{2,}/)
    .map((para) => {
      if (para.trim().startsWith('--- Página')) return para.trim();
      return para.replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    })
    .join('\n\n');
  $('ocrOutput').value = cleaned;
  updateOcrWordCount();
  toast('Líneas cortadas unidas por párrafos.', 'ok');
});

$('btnOcrCopy').addEventListener('click', async () => {
  const txt = $('ocrOutput').value;
  if (!txt) return toast('No hay texto para copiar.', 'err');
  await navigator.clipboard.writeText(txt);
  toast('Texto copiado al portapapeles.', 'ok');
});

$('btnOcrSaveTxt').addEventListener('click', async () => {
  const txt = $('ocrOutput').value;
  if (!txt.trim()) return toast('No hay texto para guardar.', 'err');
  try {
    const base = ocrCurrentFile ? stripExt(ocrCurrentFile.name) : 'texto_ocr';
    const saved = await saveBlobToOutput(new TextEncoder().encode(txt), `${base}_OCR.txt`);
    toast(`Guardado: ${saved.fileName}`, 'ok');
    openInExplorer(saved.filePath);
  } catch (err) {
    toast(err.message, 'err');
  }
});

// Init
refreshStatus();
