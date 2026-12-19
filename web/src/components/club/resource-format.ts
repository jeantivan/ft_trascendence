const KB = 1024;
const MB = 1024 * KB;

// At most one decimal, with a comma: 2,4
const megabytesFormat = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });

// "2,4 MB", or "20 KB" under 1 MB (a small PDF would read "0 MB")
export function formatFileSize(bytes: number): string {
  if (bytes < MB) {
    return `${Math.ceil(bytes / KB)} KB`;
  }
  return `${megabytesFormat.format(bytes / MB)} MB`;
}
