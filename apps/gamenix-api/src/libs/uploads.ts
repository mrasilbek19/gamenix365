import { isAbsolute, resolve } from 'node:path';

export function uploadDirectory(): string {
	const directory = process.env.UPLOADS_DIR?.trim();
	if (process.env.NODE_ENV === 'production' && (!directory || !isAbsolute(directory))) {
		throw new Error('UPLOADS_DIR must be an absolute path in production.');
	}
	return resolve(directory || 'uploads');
}

export const uploadMaxBytes = 15_000_000;
export const uploadMaxFiles = 10;

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');

export function imageExtension(image: Buffer): 'png' | 'jpg' | undefined {
	if (
		image.length >= 45 &&
		image.subarray(0, 8).equals(pngSignature) &&
		image.readUInt32BE(8) === 13 &&
		image.toString('ascii', 12, 16) === 'IHDR' &&
		image.readUInt32BE(16) > 0 &&
		image.readUInt32BE(20) > 0 &&
		image.subarray(-12).equals(pngEnd)
	)
		return 'png';
	if (
		image.length >= 8 &&
		image[0] === 0xff &&
		image[1] === 0xd8 &&
		image[2] === 0xff &&
		image[image.length - 2] === 0xff &&
		image[image.length - 1] === 0xd9
	)
		return 'jpg';
}
