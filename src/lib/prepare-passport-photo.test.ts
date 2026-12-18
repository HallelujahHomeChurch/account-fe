import { afterEach, expect, it, vi } from 'vitest'
import { passportPhotoLimit } from './member-details'
import { preparePassportPhoto } from './prepare-passport-photo'

const jpeg = new File([Uint8Array.of(255, 216, 255, 15)], 'private.jpg', { type: 'image/jpeg' })
const signal = new AbortController().signal

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('rejects mislabeled, oversized and unsupported files without decoding them', async () => {
  const decode = vi.fn()
  vi.stubGlobal('createImageBitmap', decode)
  for (const file of [
    new File(['PNG'], 'private.png', { type: 'image/png' }),
    new File(['SVG'], 'private.svg', { type: 'image/svg+xml' }),
    new File([new Uint8Array(16 * 1024 * 1024 + 1)], 'big.jpg', { type: 'image/jpeg' }),
  ]) await expect(preparePassportPhoto(file, signal)).rejects.toThrow('invalid_photo')
  expect(decode).not.toHaveBeenCalled()
})

it('uses upright dimensions, retries smaller and releases decoded pixels', async () => {
  const bitmap = { width: 2400, height: 3600, close: vi.fn() }
  const decode = vi.fn().mockResolvedValue(bitmap)
  vi.stubGlobal('createImageBitmap', decode)
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage, fillRect: vi.fn() } as unknown as CanvasRenderingContext2D)
  const render = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementationOnce(callback => callback(new Blob([new Uint8Array(passportPhotoLimit + 1)], { type: 'image/jpeg' })))
    .mockImplementationOnce(callback => callback(new Blob(['compressed'], { type: 'image/jpeg' })))
  const output = await preparePassportPhoto(jpeg, signal)
  expect(output).toMatchObject({ name:'photo.jpg', type:'image/jpeg', size:10 })
  expect(decode).toHaveBeenCalledWith(jpeg, { imageOrientation:'from-image' })
  expect(drawImage).toHaveBeenNthCalledWith(1, bitmap, 0, 0, 1600, 2400)
  expect(drawImage).toHaveBeenNthCalledWith(2, bitmap, 0, 0, 1280, 1920)
  expect(bitmap.close).toHaveBeenCalledOnce()
  expect(render.mock.contexts[0]).toMatchObject({ width:0, height:0 })
})

it('closes an image that finishes decoding after cancellation', async () => {
  const close = vi.fn()
  const controller = new AbortController()
  vi.stubGlobal('createImageBitmap', async () => {
    controller.abort()
    return { close }
  })
  await expect(preparePassportPhoto(jpeg, controller.signal)).rejects.toMatchObject({name:'AbortError'})
  expect(close).toHaveBeenCalledOnce()
})
