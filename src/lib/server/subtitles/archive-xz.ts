/**
 * xz decompression for subtitle payloads.
 *
 * AnimeTosho serves the subtitle tracks it extracts from releases as `.xz`
 * files. They are decompressed with xz-decompress (xz-embedded compiled to
 * WebAssembly, inlined in its script): no native binary.
 */

import * as xzModule from 'xz-decompress';

/** The xz stream header magic: `FD 37 7A 58 5A 00`. */
const XZ_MAGIC = Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]);

/** Whether the bytes are an xz stream. */
export function isXzContent(content: Buffer): boolean {
	return content.length >= XZ_MAGIC.length && content.subarray(0, XZ_MAGIC.length).equals(XZ_MAGIC);
}

/**
 * The package is a UMD bundle: under Node's ESM loader its class sits on the
 * CommonJS `default` export, once bundled it is a named export.
 */
const XzReadableStream =
	xzModule.XzReadableStream ??
	(xzModule as unknown as { default: typeof xzModule }).default.XzReadableStream;

/**
 * Decompress an xz stream, refusing output larger than `maxBytes` (checked as
 * it streams, so a hostile file never expands fully in memory).
 */
export async function decompressXz(content: Buffer, maxBytes: number): Promise<Buffer> {
	if (!isXzContent(content)) {
		throw new Error('Not an xz stream');
	}

	const source = new Blob([new Uint8Array(content)]).stream();
	const reader = new XzReadableStream(source).getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;

	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.length;
		if (total > maxBytes) {
			await reader.cancel().catch(() => {});
			throw new Error(`xz payload expands past ${Math.round(maxBytes / 1024)} KB`);
		}
		chunks.push(value);
	}

	return Buffer.concat(chunks);
}
