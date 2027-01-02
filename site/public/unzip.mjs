// The files of a ZIP whose name `wanted` accepts, as text, read in the browser. Only their part of the file is read: an export with
// its pictures has gigabytes. null when it is no ZIP, or one too big for the 32-bit numbers read here (over 4 GiB).
const END = 0x06054b50, ENTRY = 0x02014b50, LOCAL = 0x04034b50, FULL = 0xffffffff;
const view = async (file, from, to) => new DataView(await file.slice(from, to).arrayBuffer());

export async function unzip(file, wanted) {
  // The list of files is at the end, before a comment of up to 64 KiB.
  const from = Math.max(0, file.size - 22 - 0xffff), tail = await view(file, from, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) return null;
  const size = tail.getUint32(end + 12, true), start = tail.getUint32(end + 16, true);
  if (start === FULL || start + size > file.size) return null;
  const entries = await view(file, start, start + size), found = [];
  for (let at = 0; at < size;) {
    if (at + 46 > size || entries.getUint32(at, true) !== ENTRY) return null;
    const nameSize = entries.getUint16(at + 28, true), name = new TextDecoder().decode(new Uint8Array(entries.buffer, at + 46, nameSize));
    if (wanted(name)) found.push({ name, method: entries.getUint16(at + 10, true), packed: entries.getUint32(at + 20, true), offset: entries.getUint32(at + 42, true) });
    at += 46 + nameSize + entries.getUint16(at + 30, true) + entries.getUint16(at + 32, true);
  }
  const files = [];
  for (const { name, method, packed, offset } of found) {
    if (offset === FULL || packed === FULL) return null;
    const local = await view(file, offset, offset + 30);
    if (local.byteLength < 30 || local.getUint32(0, true) !== LOCAL || ![0, 8].includes(method)) return null;
    const data = offset + 30 + local.getUint16(26, true) + local.getUint16(28, true), part = file.slice(data, data + packed);
    files.push({ name, text: await new Response(method ? part.stream().pipeThrough(new DecompressionStream('deflate-raw')) : part).text() });
  }
  return files;
}
