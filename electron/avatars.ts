import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dialog, nativeImage, type BrowserWindow } from 'electron';

export const CUSTOM_AVATAR_SCHEME = 'bochira-avatar';
const AVATAR_URL = CUSTOM_AVATAR_SCHEME + '://local/';
const AVATAR_FILENAME = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.png$/;
const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_EDGE = 512;

function avatarDirectory(userData: string): string {
  return path.join(userData, 'custom-avatars');
}

export async function importAvatar(window: BrowserWindow, userData: string): Promise<string | null> {
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    title: '选择本地头像',
    properties: ['openFile'],
    filters: [{ name: 'PNG / JPEG 图片', extensions: ['png', 'jpg', 'jpeg'] }],
  });
  if (canceled || !filePaths[0]) return null;

  const file = await open(filePaths[0], constants.O_RDONLY | constants.O_NONBLOCK);
  let bytes: Buffer;
  try {
    const stat = await file.stat();
    const { size } = stat;
    if (!stat.isFile() || size > MAX_INPUT_BYTES) throw new Error('请选择 10 MB 以内的图片文件');
    const buffer = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== size) throw new Error('图片文件已发生变化，请重新选择');
    bytes = buffer.subarray(0, size);
  } finally {
    await file.close();
  }

  const isPng = bytes.subarray(0, PNG_HEADER.length).equals(PNG_HEADER);
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!isPng && !isJpeg) throw new Error('请选择 PNG 或 JPEG 图片');

  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new Error('无法读取图片，请选择其他文件');
  const { width, height } = image.getSize();
  const edge = Math.min(width, height);
  const square = image.crop({
    x: Math.floor((width - edge) / 2),
    y: Math.floor((height - edge) / 2),
    width: edge,
    height: edge,
  });
  const avatar = edge > MAX_EDGE ? square.resize({ width: MAX_EDGE, quality: 'best' }) : square;
  const directory = avatarDirectory(userData);
  const filename = randomUUID() + '.png';
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await lstat(directory)).isDirectory()) throw new Error('自定义头像目录不可用');
  await writeFile(path.join(directory, filename), avatar.toPNG(), { flag: 'wx', mode: 0o600 });
  return AVATAR_URL + filename;
}

export async function serveAvatar(request: Request, userData: string): Promise<Response> {
  const filename = request.url.slice(AVATAR_URL.length);
  if (request.method !== 'GET' || !request.url.startsWith(AVATAR_URL) || !AVATAR_FILENAME.test(filename)) {
    return new Response(null, { status: 404 });
  }

  try {
    const directory = avatarDirectory(userData);
    if (!(await lstat(directory)).isDirectory()) return new Response(null, { status: 404 });
    const file = await open(
      path.join(directory, filename),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      if (!(await file.stat()).isFile()) return new Response(null, { status: 404 });
      const png = await file.readFile();
      if (!png.subarray(0, PNG_HEADER.length).equals(PNG_HEADER)) {
        return new Response(null, { status: 404 });
      }
      return new Response(Uint8Array.from(png), {
        headers: { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff' },
      });
    } finally {
      await file.close();
    }
  } catch {
    return new Response(null, { status: 404 });
  }
}
