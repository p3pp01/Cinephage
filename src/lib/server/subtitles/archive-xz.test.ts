import { describe, expect, it } from 'vitest';

import { decompressXz, isXzContent } from './archive-xz';

/** A short ASS file compressed with `xz --check=crc32`, as AnimeTosho stores its attachments. */
const ASS_XZ = Buffer.from(
	'/Td6WFoAAAFpIt42BMClAcYBIQEWAAAAAAAAAPdK89jgAMUAnV0ALZTIy0eJ8uvnJMnF5sIdLF9WSo1Zcg/H29vYspKuEMI9Dhby25JHCys0yWA+/Vreq8InxMPPnrZM7U838MGvb0BYC7YkB6mXC8ge7+y1uXXOIFwNU1eY3FuJGIzaK/3PuoKTCkzc4CuFbGHhK5ZAZADp6QqQGBp8Unxoy+jy3eiSyCFBHn8ROHCiwKr4Kx4I+fSFvskec7OKRegAAAAAAADIUKRRAAG9AcYBAAArJoUKPjANiwIAAAAAAVla',
	'base64'
);

describe('archive-xz', () => {
	it('recognises the xz magic', () => {
		expect(isXzContent(ASS_XZ)).toBe(true);
		expect(isXzContent(Buffer.from('[Script Info]'))).toBe(false);
	});

	it('decompresses an attachment', async () => {
		const text = (await decompressXz(ASS_XZ, 1024 * 1024)).toString('utf8');

		expect(text.startsWith('[Script Info]')).toBe(true);
		expect(text).toContain('Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,Ciao a tutti');
		expect(text).toHaveLength(198);
	});

	it('refuses output past the cap', async () => {
		await expect(decompressXz(ASS_XZ, 100)).rejects.toThrow(/expands past/);
	});

	it('refuses something that is not xz, and a truncated stream', async () => {
		await expect(decompressXz(Buffer.from('plain text'), 1024)).rejects.toThrow(/Not an xz/);
		await expect(decompressXz(ASS_XZ.subarray(0, 40), 1024)).rejects.toThrow();
	});
});
