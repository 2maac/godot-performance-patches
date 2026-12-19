// Run with node --test tools/webgpu_pipeline_warmup/test_shell_warmup.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname + '/shell_warmup.js', 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function setup(mode, count = 1) {
  const calls = [];
  const keys = [];
  const shader = { code: '/* large WGSL source */'.repeat(2000) };
  const manifest = {
    shaders: [shader], bgls: [{ entries: [] }], layouts: [{ bindGroupLayouts: [0] }],
    render: [{ vertex: { module: { __s: 0 } }, layout: { __l: 0 } }],
    compute: Array.from({ length: count }, (_, id) => ({
      compute: { module: { __s: 0 }, constants: { id } }, layout: { __l: 0 }
    }))
  };
  class GPUDevice {
    createShaderModule() { return {}; }
    createBindGroupLayout() { return {}; }
    createPipelineLayout() { return {}; }
    createRenderPipeline() { return {}; }
    createComputePipeline() { return {}; }
    createRenderPipelineAsync(desc) { return this.schedule('render', desc); }
    createComputePipelineAsync(desc) { return this.schedule('compute', desc); }
    schedule(kind, desc) {
      return new Promise((resolve, reject) => calls.push({ kind, desc, resolve, reject }));
    }
  }
  class GPUAdapter {
    requestDevice() { return Promise.resolve(new GPUDevice()); }
  }
  const window = {};
  vm.runInNewContext(source, {
    GPUAdapter, GPUDevice, window, location: { search: '?warmup=' + mode },
    navigator: { userAgent: 'Chrome Mac' }, URLSearchParams, setTimeout,
    performance: { now: () => 0 }, JSON: { stringify(value) {
      const key = JSON.stringify(value);
      keys.push(key);
      return key;
    } },
    fetch: async () => ({ ok: true, json: async () => manifest })
  });
  const descriptor = device => ({
    layout: device.createPipelineLayout({ bindGroupLayouts: [device.createBindGroupLayout({ entries: [] })] }),
    compute: { constants: { id: 0 }, module: device.createShaderModule(shader) }
  });
  return { calls, keys, descriptor, window, GPUDevice, adapter: new GPUAdapter() };
}

test('replay shares in-flight work, compact keys and successful results with the engine', async () => {
  const { adapter, calls, descriptor, keys, GPUDevice } = setup('background');
  const device = await adapter.requestDevice();
  await tick();
  assert.equal(calls.length, 2);
  const desc = descriptor(device);
  const compute = device.createComputePipelineAsync(desc);
  assert.equal(compute, device.createComputePipelineAsync(desc));
  const render = device.createRenderPipelineAsync(calls[0].desc);
  assert.equal(calls.length, 2);
  assert.ok(keys.length && keys.every(k => k.length < 500));
  const ready = {};
  calls[1].resolve(ready);
  calls[0].resolve({});
  assert.equal(await compute, ready);
  assert.equal(device.createComputePipeline(desc), ready);
  assert.equal(await render, device.createRenderPipeline(calls[0].desc));
  const other = new GPUDevice();
  const second = descriptor(other);
  assert.notEqual(second.compute.module, desc.compute.module);
  assert.notEqual(other.createComputePipeline(second), ready);
  desc.compute.constants.id = 1;
  assert.notEqual(device.createComputePipeline(desc), ready);
});

test('rejection permits retry and late completion preserves a synchronous fallback', async () => {
  const { calls, descriptor, GPUDevice } = setup('background');
  const device = new GPUDevice();
  const desc = descriptor(device);
  const first = device.createComputePipelineAsync(desc);
  calls[0].reject(new Error('compile failed'));
  await assert.rejects(first, /compile failed/);
  const retry = device.createComputePipelineAsync(desc);
  assert.equal(calls.length, 2);
  const fallback = device.createComputePipeline(desc);
  calls[1].resolve({});
  assert.equal(await retry, fallback);
  assert.equal(device.createComputePipeline(desc), fallback);
});

test('background bounds concurrency and continues after an individual failure', async () => {
  const { adapter, calls, window } = setup('background', 24);
  await adapter.requestDevice();
  await tick();
  assert.equal(calls.length, 16);
  calls[0].reject(new Error('unsupported pipeline'));
  await tick();
  assert.equal(calls.length, 17);
  for (const call of calls.slice(1)) call.resolve({});
  await tick();
  assert.equal(calls.length, 25);
  for (const call of calls.slice(17)) call.resolve({});
  await tick();
  assert.equal(window.__grit_warmup_ms, 0);
});

test('blocking waits for both types of pipeline, disabled leaves device methods alone', async () => {
  const { adapter, calls } = setup('block');
  let done = false;
  const device = adapter.requestDevice().then(() => { done = true; });
  await tick();
  assert.equal(done, false);
  assert.deepEqual(calls.map(c => c.kind), ['render', 'compute']);
  for (const call of calls) call.resolve({});
  await device;
  assert.equal(done, true);
  const off = setup('0');
  const plain = await off.adapter.requestDevice();
  const desc = off.descriptor(plain);
  assert.notEqual(plain.createComputePipeline(desc), plain.createComputePipeline(desc));
  assert.equal(off.calls.length, 0);
});

// A new VM simulates a navigation. Only the browser cache survives.
function visit(storage, build, files = [], fetch = assert.fail, search = '', browser = {}) {
  let flush;
  const compiled = [];
  class GPUDevice {
    createShaderModule(desc) { return { code: desc.code }; }
    createBindGroupLayout(desc) { return { entries: desc.entries }; }
    createPipelineLayout(desc) { return { groups: desc.bindGroupLayouts }; }
    createComputePipeline(desc) { compiled.push(desc); return {}; }
    createRenderPipeline(desc) { compiled.push(desc); return {}; }
    async createRenderPipelineAsync(desc) { return this.createRenderPipeline(desc); }
    async createComputePipelineAsync(desc) { return this.createComputePipeline(desc); }
  }
  class GPUAdapter { async requestDevice() { return new GPUDevice(); } }
  const config = { build, files, manifest: 'warmup/', mode: browser.mode || 'block', wgsl_bake: !!browser.wgsl_bake };
  if (browser.capture_manifest !== undefined) config.capture_manifest = browser.capture_manifest;
  if (browser.capture_wgsl !== undefined) config.capture_wgsl = browser.capture_wgsl;
  const window = {
    __GRIT_WARMUP_CONFIG: config,
    caches: { open: async () => ({
      match: async k => storage.get(k)?.clone(),
      put: async (k, v) => storage.set(k, v)
    }) }
  };
  if (browser.extraWindow) Object.assign(window, browser.extraWindow);
  vm.runInNewContext(source, {
    window, GPUDevice, GPUAdapter, navigator: { userAgent: 'Chrome Windows' },
    location: { origin: 'https://example.test', pathname: '/demo/', search },
    performance, Response, Blob, TextDecoder, URLSearchParams, DecompressionStream,
    TextEncoder, CompressionStream: typeof CompressionStream === 'undefined' ? undefined : CompressionStream,
    ...browser, fetch, setTimeout: fn => { flush = fn; }, clearTimeout() {}
  });
  return { compiled, device: new GPUAdapter().requestDevice(), flush: () => flush(), window };
}

test('empty export learns device pipelines, replays a reload and invalidates on re-export', async () => {
  const store = new Map();
  const first = visit(store, 'build1');
  const device = await first.device;
  const group = device.createBindGroupLayout({ entries: [{ binding: 2 }] });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [group, null] });
  const module = device.createShaderModule({ code: 'example' });
  device.createComputePipeline({ layout, compute: { module } });
  await device.createRenderPipelineAsync({ layout, vertex: { module } });
  await first.flush();
  assert.equal(store.size, 1);
  const second = visit(store, 'build1');
  await second.device;
  assert.equal(second.compiled.length, 2);
  assert.equal(second.compiled[0].compute.module.code, 'example');
  assert.equal(second.compiled[0].layout.groups[0].entries[0].binding, 2);
  assert.equal(second.compiled[0].layout.groups[1], null);
  const third = visit(store, 'build2');
  await third.device;
  assert.equal(third.compiled.length, 0);
});

test('export inventory selects Windows manifests with raw or HTTP-decoded gzip and plain JSON', async () => {
  const json = JSON.stringify({ meta: { tag: 'chromium-win' }, shaders: [], bgls: [],
    layouts: [], render: [], compute: [{ layout: 'auto' }] });
  for (const [ext, body] of [['.gz', require('node:zlib').gzipSync(json)], ['.gz', json], ['', json]]) {
    const name = 'grit_manifest_chromium-win.json' + ext;
    const urls = [];
    const page = visit(new Map(), 'build', ['grit_manifest_chromium-mac.json.gz', name],
      async u => { urls.push(u); return new Response(body); });
    await page.device;
    assert.deepEqual(urls, ['warmup/' + name]);
    assert.equal(page.compiled.length, 1);
  }
});

test('record mode downloads a portable manifest without fetching or writing to the local cache', async () => {
  const store = new Map(), button = { style: {} }, link = { click() {} };
  let blob;
  const page = visit(store, 'build', [], assert.fail, '?warmup=record', {
    document: { createElement: tag => tag === 'button' ? button : link, body: { appendChild() {} } },
    URL: { createObjectURL(value) { blob = value; return 'blob:example'; } }
  });
  const device = await page.device;
  const module = device.createShaderModule({ code: 'example' });
  device.createComputePipeline({ layout: 'auto', compute: { module } });
  button.onclick();
  assert.equal(link.download, 'grit_manifest_chromium-win.json');
  assert.equal(store.size, 0);
  const replay = visit(store, 'build', [link.download], async () => new Response(blob));
  await replay.device;
  assert.equal(replay.compiled[0].compute.module.code, 'example');
});

test('editor captures startup automatically and the portable file replays on all browser families', async () => {
  let poll, posted;
  const preview = visit(new Map(), '', [], async (url, opts) => {
    assert.equal(url, 'capture');
    assert.equal(opts.method, 'POST');
    posted = JSON.parse(opts.body);
    return new Response('');
  }, '', {
    mode: 'capture', location: { hostname: '127.0.0.1', replace() {} }, URL,
    document: { getElementById: () => null, body: {} },
    setInterval: fn => { poll = fn; }, clearInterval() {}
  });
  const gpu = await preview.device;
  const module = gpu.createShaderModule({ code: 'test shader' });
  gpu.createRenderPipeline({ layout: 'auto', vertex: { module } });
  for (let i = 0; i < 6; i++) await poll();
  assert.equal(posted.render.length, 1);
  posted.meta = { portable: true };
  const name = 'grit_manifest_portable.json.gz';
  for (const userAgent of ['Firefox Windows', 'Safari Macintosh', 'Chromium/142 Linux', 'AnotherBrowser Linux']) {
    const urls = [];
    const site = visit(new Map(), 'build', [name], async url => {
      urls.push(url);
      return new Response(require('node:zlib').gzipSync(JSON.stringify(posted)));
    }, '', { navigator: { userAgent } });
    await site.device;
    assert.deepEqual(urls, ['warmup/' + name]);
    assert.equal(site.compiled[0].vertex.module.code, 'test shader');
  }
});

test('editor captures a compressed WGSL bake without a manifest when requested', async () => {
  const requests = [];
  let poll;
  const preview = visit(new Map(), '', [], async (url, opts) => {
    requests.push([url, opts]);
    if (url === 'capture_wgsl') {
      assert.equal(opts.method, 'POST');
      return new Response('', { status: 200 });
    }
    return new Response('');
  }, '', {
    mode: 'capture', wgsl_bake: false, capture_manifest: false, capture_wgsl: true,
    location: { hostname: '127.0.0.1', replace() {} }, URL,
    extraWindow: {
      __GRIT_WGSL_CAPTURE: true,
      __gritWgslCapture: { '0000000000000010': 'example WGSL source' }
    },
    document: { getElementById: () => null, body: {} },
    setInterval: fn => { poll = fn; }, clearInterval() {}
  });
  const gpu = await preview.device;
  const module = gpu.createShaderModule({ code: 'test shader' });
  gpu.createRenderPipeline({ layout: 'auto', vertex: { module } });
  for (let i = 0; i < 6; i++) await poll();
  assert.deepEqual(requests.map(r => r[0]), ['capture_wgsl']);
  const bytes = Buffer.from(await requests[0][1].body.arrayBuffer());
  const raw = bytes[0] === 0x1f && bytes[1] === 0x8b ? require('node:zlib').gunzipSync(bytes) : bytes;
  assert.equal(raw.toString('ascii', 0, 4), 'GWSL');
  assert.equal(raw.readUInt32LE(8), 1);
  assert.equal(raw.readUInt32LE(12), 0);
  assert.equal(raw.readUInt32LE(16), 0x10);
  const length = raw.readUInt32LE(20);
  assert.equal(raw.toString('utf8', 24, 24 + length), 'example WGSL source');
});

test('project WGSL bake is loaded and parsed before the WebGPU device is exposed', async () => {
  const source = Buffer.from('example baked WGSL');
  const raw = Buffer.alloc(12 + 12 + source.length);
  raw.write('GWSL', 0, 'ascii');
  raw.writeUInt16LE(1, 4);
  raw.writeUInt32LE(1, 8);
  raw.writeUInt32LE(0, 12);
  raw.writeUInt32LE(0x10, 16);
  raw.writeUInt32LE(source.length, 20);
  source.copy(raw, 24);
  const urls = [];
  const page = visit(new Map(), 'build', [], async url => {
    urls.push(url);
    return new Response(require('node:zlib').gzipSync(raw));
  }, '', { mode: 'off', wgsl_bake: true });
  await page.device;
  assert.deepEqual(urls, ['grit_wgsl_bake.bin?b=build']);
  assert.equal(page.window.__GRIT_WGSL_BAKE['0000000000000010'], 'example baked WGSL');
});
