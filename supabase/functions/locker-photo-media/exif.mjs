// Read only the orientation from the first TIFF directory. Other metadata,
// including any GPS directory, never enters the rendered preview.
export function exifOrientation(tiff) {
  if (!tiff || tiff.length < 8) return 1;
  const view = new DataView(tiff.buffer,tiff.byteOffset,tiff.byteLength);
  const order = view.getUint16(0);
  if (order !== 0x4949 && order !== 0x4d4d) return 1;
  const little = order === 0x4949;
  if (view.getUint16(2,little) !== 42) return 1;
  const start = view.getUint32(4,little);
  if (start < 8 || start > view.byteLength - 2) return 1;
  const count = view.getUint16(start,little);
  if (start + 2 + count * 12 > view.byteLength) return 1;
  for (let i = 0; i < count; i++) {
    const entry = start + 2 + i * 12;
    if (view.getUint16(entry,little) !== 0x0112) continue;
    if (view.getUint16(entry + 2,little) !== 3 || view.getUint32(entry + 4,little) !== 1) return 1;
    const value = view.getUint16(entry + 8,little);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}
