/**
 * Subtitle archive fixtures built in memory, so tests need no binary file and
 * no rar tool.
 */
import { crc32 } from 'node:zlib';

/** A RAR block: the 2-byte header CRC is the low half of the CRC32 of the rest. */
function block(rest: Buffer): Buffer {
	const crc = Buffer.alloc(2);
	crc.writeUInt16LE(crc32(rest) & 0xffff);
	return Buffer.concat([crc, rest]);
}

/**
 * Build a RAR 1.5-4.x archive that stores (does not compress) the given files,
 * so the tests need no binary fixture and no rar tool.
 */
export function buildStoredRar(
	files: Array<{ name: string; data?: string; directory?: boolean }>
): Buffer {
	const marker = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);

	const main = Buffer.alloc(11);
	main.writeUInt8(0x73, 0); // MAIN_HEAD
	main.writeUInt16LE(0, 1); // flags
	main.writeUInt16LE(13, 3); // header size
	// 6 reserved bytes stay zero

	const parts: Buffer[] = [marker, block(main)];
	for (const file of files) {
		const name = Buffer.from(file.name, 'latin1');
		const data = Buffer.from(file.data ?? '', 'utf8');
		const head = Buffer.alloc(30 + name.length);
		head.writeUInt8(0x74, 0); // FILE_HEAD
		head.writeUInt16LE(0x8000 | (file.directory ? 0x00e0 : 0), 1); // long block (+ directory)
		head.writeUInt16LE(32 + name.length, 3); // header size, CRC included
		head.writeUInt32LE(data.length, 5); // packed size
		head.writeUInt32LE(data.length, 9); // unpacked size
		head.writeUInt8(0, 13); // host OS: MS-DOS
		head.writeUInt32LE(crc32(data) >>> 0, 14); // file CRC
		head.writeUInt32LE(0x5a8b0000, 18); // DOS time (2025)
		head.writeUInt8(20, 22); // version needed: 2.0
		head.writeUInt8(0x30, 23); // method: store
		head.writeUInt16LE(name.length, 24);
		head.writeUInt32LE(file.directory ? 0x10 : 0x20, 26); // attributes
		name.copy(head, 30);
		parts.push(block(head), data);
	}

	const end = Buffer.alloc(5);
	end.writeUInt8(0x7b, 0); // ENDARC_HEAD
	end.writeUInt16LE(0x4000, 1);
	end.writeUInt16LE(7, 3);
	parts.push(block(end));

	return Buffer.concat(parts);
}
