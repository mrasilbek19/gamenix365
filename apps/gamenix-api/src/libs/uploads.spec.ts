import { imageExtension } from './uploads';

describe('Upload file types', () => {
    const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jKl0AAAAASUVORK5CYII=',
        'base64',
    );

    it('recognizes PNG content independently of user-supplied filename and MIME type', () => {
        expect(imageExtension(png)).toBe('png');
    });

    it('rejects non-images, truncated images and extra data after the image terminator', () => {
        expect(imageExtension(Buffer.from('<html>not an image</html>'))).toBeUndefined();
        expect(imageExtension(png.subarray(0, -12))).toBeUndefined();
        expect(imageExtension(Buffer.concat([png, Buffer.from('extra')]))).toBeUndefined();
    });
});
