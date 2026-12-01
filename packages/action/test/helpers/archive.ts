import { crc32, deflateRawSync } from "node:zlib";

export function archive(
  text: string,
  options: {
    name?: string;
    localName?: string;
    mode?: number;
    size?: number;
    checksum?: number;
  } = {},
): Buffer {
  const filename = Buffer.from(options.name ?? "report.json");
  const localName = Buffer.from(options.localName ?? options.name ?? "report.json");
  const content = Buffer.from(text);
  const compressed = deflateRawSync(content);
  const checksum = options.checksum ?? crc32(content);
  const size = options.size ?? content.length;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(localName.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(0x0314, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(size, 24);
  central.writeUInt16LE(filename.length, 28);
  central.writeUInt32LE(((options.mode ?? 0o100644) << 16) >>> 0, 38);
  const prefix = Buffer.concat([local, localName, compressed]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + filename.length, 12);
  end.writeUInt32LE(prefix.length, 16);
  return Buffer.concat([prefix, central, filename, end]);
}
