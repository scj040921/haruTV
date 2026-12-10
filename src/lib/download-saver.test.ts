import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickSaveTarget } from './download-saver';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });
function memoryBrowser() {
  vi.useFakeTimers();
  const click = vi.fn();
  vi.stubGlobal('window', { confirm: () => true });
  vi.stubGlobal('document', { createElement: () => ({ click, remove() {} }), body: { appendChild() {} } });
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return { create, click };
}
describe('download output ownership', () => {
  it('calls the native picker with its Window receiver and closes the file stream', async () => {
    const close = vi.fn();
    const browser = { showSaveFilePicker: async function (this: unknown) {
      expect(this).toBe(browser);
      return { createWritable: async () => new WritableStream({ close }) };
    } };
    vi.stubGlobal('window', browser);
    const target = await pickSaveTarget('test.ts');
    expect(target.kind).toBe('fs');
    await target.write(new Uint8Array([1])); await target.close();
    expect(close).toHaveBeenCalledOnce();
  });
  it('writes exactly the supplied view and owns its bytes when a muxer reuses the buffer', async () => {
    const { create } = memoryBrowser();
    const target = await pickSaveTarget('test.ts');
    const backing = new Uint8Array([99, 1, 2, 88]);
    await target.write(backing.subarray(1, 3));
    backing.fill(0);
    await target.write(new Uint8Array([3]));
    await target.close();
    const blob = create.mock.calls[0][0] as Blob;
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([1, 2, 3]);
  });
  it('closing twice saves once; abort never emits a partial file', async () => {
    const { click } = memoryBrowser();
    const first = await pickSaveTarget('one.ts');
    await first.write(new Uint8Array([1]));
    await first.close(); await first.close();
    expect(click).toHaveBeenCalledOnce();
    const second = await pickSaveTarget('two.ts');
    await second.write(new Uint8Array([2])); await second.abort(); await second.close();
    expect(click).toHaveBeenCalledOnce();
  });
});
