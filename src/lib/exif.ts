// Minimal on-device media metadata reader: EXIF GPS + taken time from a
// JPEG, and creation time from an MP4/MOV. Runs entirely on the device;
// the uploaded photo is still re-encoded (EXIF stripped) before it leaves
// the phone.
export interface PhotoExif {
  gps: { lat: number; lng: number } | null;
  /** When the photo was taken, or null if absent/implausible. */
  takenAt: Date | null;
}

const EMPTY: PhotoExif = { gps: null, takenAt: null };

function plausible(d: Date): Date | null {
  const t = d.getTime();
  if (!Number.isFinite(t)) return null;
  if (d.getFullYear() < 1990) return null; // camera clock never set, etc.
  if (t > Date.now() + 24 * 60 * 60 * 1000) return null; // >1 day future
  return d;
}

// EXIF datetime "YYYY:MM:DD HH:MM:SS" is naive wall-clock time at capture.
// With an OffsetTimeOriginal ("+11:00") we can recover the true instant;
// without one, treat the wall time as local time as-is.
function parseExifDate(value: string, offset: string | null): Date | null {
  const m = value.trim().match(/^(\d{4}):(\d{2}):(\d{2})[ ](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null;
  const off = offset?.trim().match(/^([+-])(\d{2}):(\d{2})$/);
  if (off) {
    const sign = off[1] === '-' ? -1 : 1;
    const offsetMs = sign * (Number(off[2]) * 60 + Number(off[3])) * 60_000;
    return plausible(new Date(Date.UTC(y, mo - 1, d, h, mi, s) - offsetMs));
  }
  return plausible(new Date(y, mo - 1, d, h, mi, s));
}

export async function readPhotoExif(file: File): Promise<PhotoExif> {
  try {
    if (!/jpe?g/i.test(file.type) && !/\.jpe?g$/i.test(file.name)) return EMPTY;
    const buf = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (buf.byteLength < 4 || buf.getUint16(0) !== 0xffd8) return EMPTY;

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
    if (exifStart < 0) return EMPTY;

    const little = buf.getUint16(exifStart) === 0x4949;
    const u16 = (o: number) => buf.getUint16(o, little);
    const u32 = (o: number) => buf.getUint32(o, little);
    if (u16(exifStart + 2) !== 42) return EMPTY;

    const readIfd = (ifdOffset: number): Map<number, number> => {
      const entries = new Map<number, number>();
      const count = u16(ifdOffset);
      for (let i = 0; i < count; i++) {
        const entry = ifdOffset + 2 + i * 12;
        entries.set(u16(entry), entry);
      }
      return entries;
    };

    // ASCII tag value (type 2): inline in the entry if it fits in 4 bytes,
    // otherwise at an offset from the TIFF header.
    const ascii = (ifd: Map<number, number>, tag: number): string | null => {
      const entry = ifd.get(tag);
      if (entry === undefined || u16(entry + 2) !== 2) return null;
      const count = u32(entry + 4);
      if (count === 0 || count > 64) return null;
      const start = count <= 4 ? entry + 8 : exifStart + u32(entry + 8);
      if (start + count > buf.byteLength) return null;
      let out = '';
      for (let i = 0; i < count; i++) {
        const c = buf.getUint8(start + i);
        if (c === 0) break;
        out += String.fromCharCode(c);
      }
      return out || null;
    };

    const ifd0 = readIfd(exifStart + u32(exifStart + 4));

    // Taken time: DateTimeOriginal, then DateTimeDigitized (Exif IFD),
    // then IFD0 DateTime.
    let takenAt: Date | null = null;
    const exifPointer = ifd0.get(0x8769); // ExifIFD tag
    if (exifPointer !== undefined) {
      const exifIfd = readIfd(exifStart + u32(exifPointer + 8));
      const original = ascii(exifIfd, 0x9003); // DateTimeOriginal
      const digitized = ascii(exifIfd, 0x9004); // DateTimeDigitized
      if (original) takenAt = parseExifDate(original, ascii(exifIfd, 0x9011)); // OffsetTimeOriginal
      if (!takenAt && digitized) {
        takenAt = parseExifDate(digitized, ascii(exifIfd, 0x9012)); // OffsetTimeDigitized
      }
    }
    if (!takenAt) {
      const dt = ascii(ifd0, 0x0132); // DateTime
      if (dt) takenAt = parseExifDate(dt, null);
    }

    // GPS
    let gps: PhotoExif['gps'] = null;
    const gpsPointer = ifd0.get(0x8825); // GPSInfo tag
    if (gpsPointer !== undefined) {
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
      if (lat !== null && lng !== null && !(lat === 0 && lng === 0)) {
        if (ref(1) === 'S') lat = -lat;
        if (ref(3) === 'W') lng = -lng;
        if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) gps = { lat, lng };
      }
    }

    return { gps, takenAt };
  } catch {
    return EMPTY;
  }
}

export async function readPhotoGps(
  file: File,
): Promise<{ lat: number; lng: number } | null> {
  return (await readPhotoExif(file)).gps;
}

// MP4/MOV creation time from the mvhd box (seconds since 1904-01-01 UTC).
// Walks box headers with small slices, so a huge mdat is skipped, not read.
export async function readVideoCreationTime(file: File): Promise<Date | null> {
  try {
    if (!/video\/(mp4|quicktime|x-m4v)/i.test(file.type) && !/\.(mp4|mov|m4v)$/i.test(file.name)) {
      return null;
    }
    const header = async (at: number) => {
      const buf = new DataView(await file.slice(at, at + 16).arrayBuffer());
      if (buf.byteLength < 8) return null;
      let size = buf.getUint32(0);
      const type = String.fromCharCode(buf.getUint8(4), buf.getUint8(5), buf.getUint8(6), buf.getUint8(7));
      let headerSize = 8;
      if (size === 1 && buf.byteLength >= 16) {
        size = Number(buf.getBigUint64(8)); // 64-bit largesize
        headerSize = 16;
      } else if (size === 0) {
        size = file.size - at; // box extends to end of file
      }
      if (size < headerSize) return null;
      return { type, size, headerSize };
    };

    const findMvhd = async (start: number, end: number): Promise<number | null> => {
      let at = start;
      while (at + 8 <= end && at + 8 <= file.size) {
        const box = await header(at);
        if (!box) return null;
        if (box.type === 'mvhd') return at + box.headerSize;
        if (box.type === 'moov') {
          const inner = await findMvhd(at + box.headerSize, at + box.size);
          if (inner !== null) return inner;
        }
        at += box.size;
      }
      return null;
    };

    const mvhdAt = await findMvhd(0, file.size);
    if (mvhdAt === null) return null;
    const buf = new DataView(await file.slice(mvhdAt, mvhdAt + 32).arrayBuffer());
    if (buf.byteLength < 8) return null;
    const version = buf.getUint8(0);
    let seconds: number;
    if (version === 1) {
      if (buf.byteLength < 12) return null;
      seconds = Number(buf.getBigUint64(4));
    } else {
      seconds = buf.getUint32(4);
    }
    if (seconds === 0) return null;
    // Mac epoch 1904 → Unix epoch 1970 is 2,082,844,800 seconds.
    return plausible(new Date((seconds - 2_082_844_800) * 1000));
  } catch {
    return null;
  }
}
