# FileForge Studio 🛠️

Suite todo-en-uno **100% local, privada y sin límites** para Windows que fusiona **PDF Studio Visual + Convertidor Universal & Vídeo a GIF + Quitar Fondo con IA Local + OCR**.

Olvídate de subir documentos privados a webs con publicidad, marcas de agua o límites de 2 archivos por día: todo se procesa directamente en tu ordenador.

---

## ✨ 4 Herramientas Integradas

### 1. 📄 PDF Studio Visual
- **Organizar, Dividir, Rotar y Borrar:** Vista previa con miniaturas reales de cada página (`pdf.js`), reordenación arrastrando, rotación individual de 90°, borrado de páginas sueltas y extracción por rangos (`1-3, 5, 8-10`).
- **Numeración y Marca de Agua:** Añade numeración `1 / N` o texto diagonal semitransparente en un clic.
- **Unir PDFs:** Combina múltiples documentos PDF eligiendo el orden exacto.
- **Comprimir PDF:** Tres niveles (*Alta calidad*, *Equilibrada* y *Máxima compresión*) con comparativa exacta de tamaño antes/después.
- **Imágenes ↔ PDF:** Convierte lotes de fotos a PDF (A4 automático o ajustado a imagen) o exporta cualquier PDF a imágenes `PNG`/`JPG` (150 o 300 DPI) + archivo `.ZIP` automático.

### 2. 🔄 Convertidor Universal en Lote
- **Imágenes e Iconos Windows:** Convierte en lote `WEBP`, `AVIF`, `PNG`, `JPG`, `BMP`, `SVG`, `GIF`, `HEIC`, `TIFF` hacia `PNG`, `JPG`, `WEBP` o **`.ICO` profesional multi-resolución (`16, 32, 48, 64 y 256 px`)** con control de calidad y redimensionado.
- **Vídeo → GIF Nítido (FFmpeg 2 pasadas):** Filtro avanzado `palettegen + paletteuse` para lograr GIFs definidos sin tramado sucio, con control de FPS, ancho y recorte de segundos.
- **Vídeo y Audio:** Convierte o extrae audio hacia `MP4 (H.264)`, `WEBM`, `MP3 (320 kbps)`, `WAV (48 kHz)`, `FLAC`, `M4A` y `OGG`, con empaquetado `.ZIP` de todo el lote.

### 3. ✂️ Quitar Fondo con IA Local (WebGPU / CPU)
- Ejecuta modelos ONNX (`RMBG-1.4` de alta precisión para pelo/bordes finos o `MODNet` ultrarrápido) directamente en tu tarjeta gráfica (**WebGPU**) o procesador (**WASM**).
- Comparativa original/recorte, cambio de fondo a transparente, blanco (DNI/e-commerce), negro o cualquier color personalizado, guardado directo en `PNG` y copia al portapapeles.

### 4. 🔍 OCR Local (Sacar Texto)
- Extrae texto editable en **Español + Inglés** desde imágenes, PDFs escaneados de varias páginas o pegando directamente un recorte de pantalla (`Win + Shift + S` → `Ctrl + V`).
- Incluye limpiador de saltos de línea partidos, contador de palabras, copia rápida y guardado en `.txt`.

---

## 🚀 Instalación y Uso

### Opción A — Instalador de Escritorio para Windows (Recomendado)
1. Ve a la sección [**Releases**](../../releases/latest) de este repositorio.
2. Descarga **`FileForge-Studio-Setup-1.0.0.exe`**.
3. Ejecútalo: incluye **FFmpeg** integrado y crea acceso directo en el Escritorio y Menú Inicio sin depender del navegador.

### Opción B — Versión Web Local Casera
Requisitos: **Node.js** (v18+) y opcionalmente **FFmpeg** en el `PATH` del sistema para vídeo/audio.
1. Entra en la carpeta `web/`.
2. Haz doble clic en **`iniciar.bat`** (o ejecuta `node server.js`).
3. Se abrirá automáticamente en `http://127.0.0.1:3060`.

Por defecto todos los archivos generados se guardan ordenados en `Descargas\FileForge-Studio` (puedes cambiar la carpeta en cualquier momento desde la barra superior).

---

## 🏗️ Compilar el Instalador Manualmente

```powershell
cd desktop
npm install
npm run build
```

El instalador NSIS se generará en `desktop/dist/FileForge-Studio-Setup-1.0.0.exe`.

---

Developed by **Pablo.L** · Licencia [MIT](LICENSE)
