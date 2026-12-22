// Minimal JPEG EXIF GPS reader: returns the camera location recorded in a
// photo, or null. Runs entirely on the device; the uploaded photo is still
// re-encoded (EXIF stripped) before it leaves the phone.
export async function readPhotoGps(
  file: File,
): Promise<{ lat: number; lng: number } | null> {
  try {
    if (!/jpe?g/i.test(file.type) && !/\.jpe?g$/i.test(file.name)) return null;
    const buf = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (buf.byteLength < 4 || buf.getUint16(0) !== 0xffd8) return null;

    // Find APP1 EXIF segment
    let offset = 2;
    let exifStart = -1;
    while (offset + 4 <= buf.byteLength) {
      const marker = buf.getUint16(offset);
      if (marker === 0xffe1) {
        if (buf.getUint32(offset + 4) === 0x45786966) { // "Exif"
          exifStart = offset + 10; // TIFF header starts after "Exif\0\0"
          break;
        }
      }
      if ((marker & 0xff00) !== 0xff00) break;
      offset += 2 + buf.getUint16(offset + 2);
    }
    if (exifStart < 0) return null;

    const little = buf.getUint16(exifStart) === 0x4949;
    const u16 = (o: number) => buf.getUint16(o, little);
    const u32 = (o: number) => buf.getUint32(o, little);
    if (u16(exifStart + 2) !== 42) return null;

    const readIfd = (ifdOffset: number): Map<number, number> => {
      const entries = new Map<number, number>();
      const count = u16(ifdOffset);
      for (let i = 0; i < count; i++) {
        const entry = ifdOffset + 2 + i * 12;
        entries.set(u16(entry), entry);
      }
      return entries;
    };

    const ifd0 = readIfd(exifStart + u32(exifStart + 4));
    const gpsPointer = ifd0.get(0x8825); // GPSInfo tag
    if (gpsPointer === undefined) return null;
    const gpsIfd = readIfd(exifStart + u32(gpsPointer + 8));

    const rational = (o: number) => {
      const den = u32(o + 4);
      return den === 0 ? 0 : u32(o) / den;
    };
    const coordinate = (tag: number): number | null => {
      const entry = gpsIfd.get(tag);
      if (entry === undefined) return null;
      const valueOffset = exifStart + u32(entry + 8);
      const [d, m, s] = [0, 1, 2].map((i) => rational(valueOffset + i * 8));
      return d + m / 60 + s / 3600;
    };
    const ref = (tag: number): string => {
      const entry = gpsIfd.get(tag);
      if (entry === undefined) return '';
      return String.fromCharCode(buf.getUint8(entry + 8));
    };

    let lat = coordinate(2); // GPSLatitude
    let lng = coordinate(4); // GPSLongitude
    if (lat === null || lng === null || (lat === 0 && lng === 0)) return null;
    if (ref(1) === 'S') lat = -lat;
    if (ref(3) === 'W') lng = -lng;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat, lng };
  } catch {
    return null;
  }
}
