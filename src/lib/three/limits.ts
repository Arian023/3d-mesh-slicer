// Topes de seguridad para los archivos que sube el usuario.
//
// La app corre 100 % en el cliente: un archivo malicioso o corrupto no ataca a
// ningún servidor, pero sí puede colgar la pestaña (OOM) — `STLLoader.parse`
// lanza `RangeError` con buffers cortos y reserva `faces × 9` floats con el
// contador que declare la cabecera; `unzipSync` de un 3MF expande sin preguntar
// (zip-bomb clásica). Estos topes fallan cerrado ANTES de leer/descomprimir.
//
// Cifras: el escaneo real de referencia son 15 MB / 300 000 caras
// (`scan.test.ts`); los topes dan un orden de magnitud de margen.

/** Tamaño máximo del archivo subido (bytes en disco). */
export const MAX_MODEL_BYTES = 300 * 1024 * 1024;

/** Total descomprimido de un 3MF (suma de sus partes ZIP). */
export const MAX_DECOMPRESSED_BYTES = 1024 * 1024 * 1024;

/** Piezas máximas por archivo (un OBJ/3MF con miles de objetos colgaría el BVH). */
export const MAX_PIECES_PER_FILE = 256;

/** Triángulos máximos por pieza (la adyacencia de selección es ~3 entradas/cara). */
export const MAX_TRIS_PER_PIECE = 5_000_000;

export function formatMB(n: number): string {
  return `${(n / (1024 * 1024)).toFixed(0)} MB`;
}

/**
 * Rechaza archivos que superan el tope ANTES de leerlos a memoria.
 * Lanza `Error` con mensaje listo para mostrar en la UI.
 */
export function checkUploadSize(size: number, fileName: string): void {
  if (!Number.isFinite(size) || size < 0) {
    throw new Error(`No se pudo leer el tamaño de ${fileName}.`);
  }
  if (size > MAX_MODEL_BYTES) {
    throw new Error(
      `${fileName} pesa ${formatMB(size)}: el máximo es ${formatMB(MAX_MODEL_BYTES)}.`,
    );
  }
}
