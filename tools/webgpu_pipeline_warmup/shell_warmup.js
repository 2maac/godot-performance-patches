/*
 * Grit pipeline warm-up for Godot web exports.
 *
 * Bakes:  python3 tools/webgpu_pipeline_warmup/bake_manifest.py ...  (per platform)
 * Ships:  grit_manifest_<win|mac>.json.gz next to index.html
 *         grit_wgsl_bake.bin (optional export-time per-project WGSL bake)
 *
 * URL switches:
 *   ?warmup=record       capture a fresh, downloadable target manifest
 *   ?warmup=0            disable warm-up (baseline)
 *   ?warmup=background   compile while the engine boots (default)
 *   ?warmup=block        delay engine startup until all pipelines are compiled
 *   ?warmup_manifest=X  override the manifest file
 */
(function(){
  if (window.__grit_replay_installed) return;
  window.__grit_replay_installed = true;

  function query(name){ try { return new URLSearchParams(location.search).get(name); } catch (e) { return null; } }
  const CFG = window.__GRIT_WARMUP_CONFIG || {};
  const wgslBake = !!CFG.wgsl_bake;
  let wgslReady = null;
  function platformTag(){
    const ua = navigator.userAgent || '';
    var os = 'unknown';
    if (ua.indexOf('Windows') >= 0) os = 'win';
    else if (ua.indexOf('Mac') >= 0) os = 'mac';
    else if (ua.indexOf('Linux') >= 0 || ua.indexOf('CrOS') >= 0) os = 'linux';
    var br = /Chrome|Chromium/.test(ua) ? 'chromium' : 'other';
    if (ua.indexOf('Firefox') >= 0) br = 'firefox';
    else if (ua.indexOf('Safari') >= 0 && ua.indexOf('Chrome') < 0 && ua.indexOf('Chromium') < 0) br = 'safari';
    return br + '-' + os;
  }
  function mode(){
    if (CFG.mode === 'capture') return 'record';
    const m = query('warmup');
    if (m === '0' || m === 'off' || m === 'false') return 'off';
    if (m === 'record') return 'record';
    if (m === 'block' || m === 'force') return 'block';
    if (m === 'background') return 'background';
    if (CFG.mode === 'record' || CFG.mode === 'off' || CFG.mode === 'block' || CFG.mode === 'background') return CFG.mode;
    if (CFG.mode === 'Disabled' || CFG.mode === 0) return 'off';
    if (CFG.mode === 'Blocking' || CFG.mode === 2) return 'block';
    if (window.__GRIT_WARMUP_MODE) return window.__GRIT_WARMUP_MODE;
    return 'background';
  }
  function defaultManifest(){
    const override = window.__GRIT_WARMUP_MANIFEST || query('warmup_manifest');
    if (override) return override;
    const tag = platformTag();
    const base = CFG.manifest || '';
    if (base) {
      if (base.endsWith('/')) return base + 'grit_manifest_' + tag + '.json.gz';
      if (base.indexOf('%platform%') >= 0) return base.replace('%platform%', tag);
      return base;
    }
    return 'grit_manifest_' + tag + '.json.gz';
  }
  function setStatus(text){
    if (mode() !== 'block') return;
    try {
      const notice = document.getElementById('status-notice');
      if (notice) { notice.textContent = text; }
      const status = document.getElementById('status');
      if (status) { status.style.visibility = 'visible'; }
    } catch (e) {}
  }

  const ORIG = {};
  // GPU objects belong to one device. Intern source once, then use small
  // numeric IDs in descriptors, including when an engine request races replay.
  const devices = new WeakMap();
  const moduleIds = new WeakMap();
  const bglMap = new WeakMap();
  const layoutMap = new WeakMap();
  function cacheFor(device) {
    let cache = devices.get(device);
    if (!cache) {
      cache = { modules: new Map(), ready: new Map(), pending: new Map(), requests: new Set() };
      devices.set(device, cache);
    }
    return cache;
  }
  let manifestPromise = null;
  const started = new WeakSet();
  const MANIFEST_URL = defaultManifest();

  function stable(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(stable);
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = stable(v[k]);
    return o;
  }
  function canon(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(canon);
    if (moduleIds.has(v)) return { __shader: moduleIds.get(v) };
    if (layoutMap.has(v)) return { __layout: layoutMap.get(v) };
    if (bglMap.has(v)) return { __bgl: bglMap.get(v) };
    const o = {};
    for (const k of Object.keys(v)) o[k] = canon(v[k]);
    return o;
  }
  function key(desc) { return JSON.stringify(stable(canon(desc))); }

  // Convert the device's existing, deduplicated pipeline keys back into the
  // portable bake format. Snapshot only after compilation settles, never per draw.
  function snapshot(cache) {
    const m = { meta: { tag: platformTag() }, shaders: [], bgls: [], layouts: [], render: [], compute: [] };
    const bgls = new Map(), layouts = new Map();
    function intern(map, list, value) {
      const k = JSON.stringify(value);
      if (!map.has(k)) { map.set(k, list.length); list.push(value); }
      return map.get(k);
    }
    function refs(_, v) {
      if (!v || typeof v !== 'object') return v;
      if (Number.isInteger(v.__shader)) return { __s: v.__shader };
      if (v.__bgl) return { __b: intern(bgls, m.bgls, v.__bgl) };
      if (Array.isArray(v.__layout)) {
        const bindGroupLayouts = v.__layout.map(b => b == null ? null : b.__b);
        return { __l: intern(layouts, m.layouts, { bindGroupLayouts }) };
      }
      return v;
    }
    for (const code of cache.modules.keys()) m.shaders.push({ code });
    m.order = [];
    for (const k of cache.requests) {
      if (!cache.ready.has(k)) continue;
      const list = k.startsWith('createRenderPipeline') ? m.render : m.compute;
      m.order.push(list === m.render ? 'r' : 'c');
      list.push(JSON.parse(k.slice(k.indexOf('{')), refs));
    }
    return m;
  }

  function enableDownload(cache) {
    const button = document.createElement('button');
    button.textContent = 'Save WebGPU manifest';
    button.type = 'button';
    button.style.cssText = 'position:fixed;top:8px;right:8px;z-index:2147483647';
    button.onclick = function() {
      if (!cache.ready.size) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(snapshot(cache))], { type: 'application/json' }));
      link.download = 'grit_manifest_' + platformTag() + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    };
    if (document.body) document.body.appendChild(button);
    else document.addEventListener('DOMContentLoaded', () => document.body.appendChild(button), { once: true });
  }

  // Compact binary format shared with export_bake.py / the driver capture:
  // "GWSL" magic, version, count, then sorted { hash_hi, hash_lo, len, wgsl }.
  function wgslBakeBlob() {
    const map = window.__gritWgslCapture || {};
    const encoder = new TextEncoder();
    const entries = [];
    let size = 12;
    for (const rawKey of Object.keys(map).sort()) {
      if (!Object.prototype.hasOwnProperty.call(map, rawKey)) continue;
      const key = rawKey.toLowerCase().padStart(16, '0');
      const bytes = encoder.encode(map[rawKey]);
      entries.push([key, bytes]);
      size += 12 + bytes.length;
    }
    const buffer = new ArrayBuffer(size);
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    view.setUint32(0, 0x4c535747, true); // "GWSL"
    view.setUint16(4, 1, true);
    view.setUint16(6, 0, true);
    view.setUint32(8, entries.length, true);
    let offset = 12;
    for (const [key, data] of entries) {
      view.setUint32(offset, parseInt(key.slice(0, 8), 16) >>> 0, true);
      view.setUint32(offset + 4, parseInt(key.slice(8, 16), 16) >>> 0, true);
      view.setUint32(offset + 8, data.length, true);
      bytes.set(data, offset + 12);
      offset += 12 + data.length;
    }
    return new Blob([buffer], { type: 'application/octet-stream' });
  }

  async function compressedCapture(blob) {
    if (typeof CompressionStream === 'undefined') return blob;
    try {
      return await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob();
    } catch (e) { return blob; }
  }

  async function loadWgslBake() {
    const map = Object.create(null);
    window.__GRIT_WGSL_BAKE = map;
    try {
      const build = CFG.build ? ('?b=' + encodeURIComponent(CFG.build)) : '';
      const response = await fetch('grit_wgsl_bake.bin' + build);
      if (!response.ok) return map;
      let data = new Uint8Array(await response.arrayBuffer());
      if (data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b) {
        if (typeof DecompressionStream === 'undefined') return map;
        data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      }
      if (data.length < 12) return map;
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (view.getUint32(0, true) !== 0x4c535747 || view.getUint16(4, true) !== 1) return map;
      const count = view.getUint32(8, true);
      const decoder = new TextDecoder();
      let offset = 12;
      for (let i = 0; i < count; i++) {
        if (offset + 12 > data.length) break;
        const hi = view.getUint32(offset, true), lo = view.getUint32(offset + 4, true);
        const length = view.getUint32(offset + 8, true);
        offset += 12;
        if (offset + length > data.length) break;
        map[hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0')] = decoder.decode(data.subarray(offset, offset + length));
        offset += length;
      }
      if (count) console.log('[GRIT-WARMUP] loaded ' + Object.keys(map).length + ' baked WGSL modules');
    } catch (e) { console.log('[GRIT-WARMUP] baked WGSL unavailable: ' + e); }
    return map;
  }

  // Only the editor's temporary loopback page sets capture mode. The game
  // has to render before WebGPU can provide concrete pipeline descriptors.
  function captureStartup(cache) {
    if (location.hostname !== '127.0.0.1') return;
    const wantManifest = CFG.capture_manifest !== false;
    const wantWgsl = !!CFG.capture_wgsl;
    let previous = -1, quiet = 0;
    const start = performance.now();
    const timer = setInterval(async () => {
      const elapsed = performance.now() - start;
      if (elapsed > 145000) { clearInterval(timer); return; }
      const count = cache.ready.size;
      if (!count) return;
      quiet = previous === count && !cache.pending.size ? quiet + 1 : 0;
      previous = count;
      if (elapsed < 120000 && (document.getElementById('status') || quiet < 5)) return;
      clearInterval(timer);
      try {
        if (wantWgsl) {
          const blob = await compressedCapture(wgslBakeBlob());
          const response = await fetch('capture_wgsl', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob });
          if (!response.ok) throw new Error('WGSL HTTP ' + response.status);
        }
        if (wantManifest) {
          const response = await fetch('capture', { method: 'POST', body: JSON.stringify(snapshot(cache)) });
          if (!response.ok) throw new Error('HTTP ' + response.status);
        }
        const message = new Blob(['WebGPU capture complete. You can close this tab.'], { type: 'text/plain' });
        location.replace(URL.createObjectURL(message));
      } catch (e) { console.log('[GRIT-WARMUP] editor capture failed: ' + e); }
    }, 1000);
  }

  // Keep one entry per page and browser target. A new export replaces it.
  // Never send recorded shader sources or descriptors to a server.
  async function learn(device) {
    const cache = cacheFor(device);
    if (CFG.mode === 'capture') { captureStartup(cache); return; }
    if (mode() === 'record') { enableDownload(cache); return; }
    if (!CFG.build || !window.caches) return;
    const store = await window.caches.open('grit-webgpu-v1');
    const url = location.origin + location.pathname + '?grit-pipelines=' + platformTag();
    const version = CFG.build + ':' + Array.from(device.features || []).sort().join(',');
    let saved = 0, timer, writing = false;
    async function flush() {
      if (writing || cache.ready.size <= saved) return;
      writing = true;
      try {
        const count = cache.ready.size;
        const body = JSON.stringify(snapshot(cache));
        if (body.length > 64 * 1024 * 1024) { cache.changed = null; return; }
        await store.put(url, new Response(body, { headers: { 'X-Grit-Version': version } }));
        saved = count;
        console.log('[GRIT-WARMUP] saved ' + count + ' pipelines locally');
      } catch (e) {
        cache.changed = null;
        console.log('[GRIT-WARMUP] local save unavailable: ' + e);
      } finally {
        writing = false;
        if (cache.changed && cache.ready.size > saved) cache.changed();
      }
    }
    try {
      const hit = await store.match(url);
      if (hit && hit.headers.get('X-Grit-Version') === version) {
        const m = await hit.json();
        validateManifest(m, url);
        saved = m.render.length + m.compute.length;
        console.log('[GRIT-WARMUP] replaying ' + saved + ' locally recorded pipelines');
        return m;
      }
    } finally {
      cache.changed = function() {
        clearTimeout(timer);
        timer = setTimeout(flush, 3000);
      };
      if (cache.ready.size) cache.changed();
    }
  }

  async function loadManifest() {
    if (manifestPromise) return manifestPromise;
    manifestPromise = (async function(){
      const candidates = [MANIFEST_URL, MANIFEST_URL.replace(/\.gz$/, '')];
      var tag = platformTag();
      var osTag = tag.split('-')[1];
      var brTag = tag.split('-')[0];
      var base = CFG.manifest || '';
      // Prefer exact overrides, then browser/OS variants and finally the
      // portable export. Never pass off one target's bake as another tag.
      for (const suffix of ['_' + osTag, '_' + brTag, '_portable', '']) {
        const file = 'grit_manifest' + suffix + '.json';
        if (base.endsWith('/')) candidates.push(base + file + '.gz', base + file);
        if (!Array.isArray(CFG.files)) candidates.push(file + '.gz', file);
      }
      // A re-export can leave old files on the server. Prefer the inventory
      // from this export, while retaining explicit overrides and legacy shells.
      const inventory = Array.isArray(CFG.files) && !window.__GRIT_WARMUP_MANIFEST && !query('warmup_manifest');
      const urls = inventory ? candidates.flatMap(u => [u, u.replace(/\.gz$/, '')])
        .filter(u => u.startsWith(base) && CFG.files.includes(u.slice(base.length))) : candidates;
      for (const u of new Set(urls)) {
        try {
          const r = await fetch(u, { cache: 'no-store' });
          if (!r.ok) continue;
          var parsed;
          if (u.endsWith('.gz') && typeof DecompressionStream !== 'undefined') {
            // Some servers already decoded .gz via Content-Encoding.
            const data = new Uint8Array(await r.arrayBuffer());
            const text = data[0] === 31 && data[1] === 139
              ? await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
              : new TextDecoder().decode(data);
            console.log('[GRIT-WARMUP] manifest ' + u + ' (' + text.length + ' bytes)');
            parsed = JSON.parse(text);
          } else {
            parsed = await r.json();
          }
          validateManifest(parsed, u);
          return parsed;
        } catch (e) { console.log('[GRIT-WARMUP] manifest ' + u + ' failed: ' + e); }
      }
      throw new Error('no manifest found');
    })();
    return manifestPromise;
  }

  function validateManifest(m, url) {
    if (!m || !['shaders', 'bgls', 'layouts', 'render', 'compute'].every(k => Array.isArray(m[k])) ||
        !(m.render.length + m.compute.length)) throw new Error('invalid or empty pipeline manifest');
    var expected = platformTag();
    var meta = m.meta;
    if (meta && meta.tag && meta.tag !== expected) {
      throw new Error('manifest ' + url + ' was baked for ' + meta.tag + ', running on ' + expected);
    }
    if (meta && meta.engine && meta.engine !== 'unknown') {
      var m2 = /Godot Engine v([^ ]+)/.exec(meta.engine);
      if (m2) {
        console.log('[GRIT-WARMUP] manifest engine ' + m2[1]);
      }
    }
  }

  function resolveRefs(rec, ctx) {
    if (rec === null || typeof rec !== 'object') return rec;
    if (Array.isArray(rec)) return rec.map(function(x){ return resolveRefs(x, ctx); });
    if ('__s' in rec) return ctx.shader(rec.__s);
    if ('__b' in rec) return ctx.bgl(rec.__b);
    if ('__l' in rec) return ctx.layout(rec.__l);
    const o = {};
    for (const k of Object.keys(rec)) o[k] = resolveRefs(rec[k], ctx);
    return o;
  }

  function installDevicePatches() {
    if (typeof GPUDevice === 'undefined' || !GPUDevice.prototype) { setTimeout(installDevicePatches, 10); return; }
    if (ORIG.sm) return;
    const P = GPUDevice.prototype;
    ORIG.sm = P.createShaderModule;
    P.createShaderModule = function(desc) {
      const code = String(desc.code);
      const modules = cacheFor(this).modules;
      if (modules.has(code)) return modules.get(code);
      const mod = ORIG.sm.call(this, desc);
      moduleIds.set(mod, modules.size);
      modules.set(code, mod);
      return mod;
    };
    ORIG.bgl = P.createBindGroupLayout;
    P.createBindGroupLayout = function(desc) {
      const bgl = ORIG.bgl.call(this, desc);
      bglMap.set(bgl, stable(canon(desc)));
      return bgl;
    };
    ORIG.pl = P.createPipelineLayout;
    P.createPipelineLayout = function(desc) {
      const content = stable(desc.bindGroupLayouts.map(function(x){ return x === null || x === undefined ? null : canon(x); }));
      const pl = ORIG.pl.call(this, desc);
      layoutMap.set(pl, content);
      return pl;
    };
    function wrap(name) {
      const sync = P[name];
      const asyncName = name + 'Async';
      const compile = P[asyncName];
      P[name] = function(desc) {
        const cache = cacheFor(this);
        const k = name + key(desc);
        if (cache.ready.has(k)) return cache.ready.get(k);
        // A synchronous caller cannot await a pending promise.
        cache.requests.add(k);
        const pipeline = sync.call(this, desc);
        cache.ready.set(k, pipeline);
        if (cache.changed) cache.changed();
        return pipeline;
      };
      P[asyncName] = function(desc) {
        const cache = cacheFor(this);
        const k = name + key(desc);
        if (cache.ready.has(k)) return Promise.resolve(cache.ready.get(k));
        if (cache.pending.has(k)) return cache.pending.get(k);
        cache.requests.add(k);
        const job = compile.call(this, desc).then(function(pipeline) {
          if (!cache.ready.has(k)) {
            cache.ready.set(k, pipeline);
            if (cache.changed) cache.changed();
          }
          return cache.ready.get(k);
        }).finally(function() { cache.pending.delete(k); });
        cache.pending.set(k, job);
        return job;
      };
    }
    wrap('createRenderPipeline');
    wrap('createComputePipeline');
    console.log('[GRIT-WARMUP] device patches installed');
    installAdapter();
  }

  async function replay(device) {
    if (started.has(device)) return;
    started.add(device);
    const t0 = performance.now();
    let m;
    if (mode() === 'record') { await learn(device); return; }
    const override = window.__GRIT_WARMUP_MANIFEST || query('warmup_manifest');
    if (!override) {
      try { m = await learn(device); } catch (e) { console.log('[GRIT-WARMUP] local cache unavailable: ' + e); }
    }
    if (!m) {
      try { m = await loadManifest(); } catch (e) { console.log('[GRIT-WARMUP] no packaged manifest: ' + e); return; }
    }
    const total = m.render.length + m.compute.length;
    console.log('[GRIT-WARMUP] ' + m.shaders.length + ' shaders, ' + total + ' pipelines (' + m.render.length + ' render, ' + m.compute.length + ' compute)');
    setStatus('Compiling shaders (warm-up) 0/' + total + '...');
    // Submit the first pipeline without waiting for unrelated modules.
    // WebGPU can compile it while we prepare the next descriptors.
    const shaders = [], groups = [], layouts = [];
    const ctx = {
      shader(i) { return shaders[i] ||= device.createShaderModule({ code: m.shaders[i].code }); },
      bgl(i) { return groups[i] ||= device.createBindGroupLayout(m.bgls[i]); },
      layout(i) {
        return layouts[i] ||= device.createPipelineLayout({
          bindGroupLayouts: m.layouts[i].bindGroupLayouts.map(j => j == null ? null : ctx.bgl(j))
        });
      }
    };
    const background = mode() === 'background';
    let slice = performance.now();
    const expired = () => background && performance.now() - slice >= 6;
    async function yieldTask() {
      await new Promise(resolve => setTimeout(resolve, 0));
      slice = performance.now();
    }
    const jobs = [];
    let render = 0, compute = 0;
    const addRender = () => jobs.push(['createRenderPipelineAsync', m.render[render++]]);
    const addCompute = () => jobs.push(['createComputePipelineAsync', m.compute[compute++]]);
    // New captures preserve first requests across both pipeline types. For
    // older bakes, alternate the two lists so neither queue is starved.
    if (Array.isArray(m.order) && m.order.length === total) {
      for (const kind of m.order) {
        if (kind === 'r' && render < m.render.length) addRender();
        if (kind === 'c' && compute < m.compute.length) addCompute();
      }
    }
    while (jobs.length < total) {
      if (render < m.render.length) addRender();
      if (compute < m.compute.length) addCompute();
    }
    let next = 0, done = 0;
    async function worker() {
      while (next < jobs.length) {
        const [method, record] = jobs[next++];
        try {
          // A portable descriptor may request a feature absent on this GPU.
          // Keep validation failures isolated from the game's error handler.
          const scope = m.meta && m.meta.portable && device.pushErrorScope;
          if (scope) device.pushErrorScope('validation');
          let job;
          try { job = device[method](resolveRefs(record, ctx)); }
          finally { if (scope) device.popErrorScope().catch(() => {}); }
          await job;
        } catch (e) {
          console.log('[GRIT-WARMUP] ' + method + ' rejected: ' + e);
        }
        ++done;
        if (done % 50 === 0) setStatus('Compiling shaders (warm-up) ' + done + '/' + total + '...');
        if (expired()) await yieldTask();
      }
    }
    // Blocking mode retains full concurrency. Bound outstanding background
    // jobs so gameplay requests can get through the browser's compile queue.
    const workers = background ? Math.min(16, total) : total;
    await Promise.all(Array.from({ length: workers }, worker));
    window.__grit_warmup_ms = performance.now() - t0;
    console.log('[GRIT-WARMUP] DONE ' + total + ' pipelines in ' + (performance.now() - t0).toFixed(0) + 'ms; cache=' + cacheFor(device).ready.size);
    setStatus('Starting engine...');
  }

  function installAdapter() {
    if (typeof GPUAdapter === 'undefined' || !GPUAdapter.prototype) { setTimeout(installAdapter, 10); return; }
    if (GPUAdapter.prototype.__grit_wrapped) return;
    const orig = GPUAdapter.prototype.requestDevice;
    function request(adapter, args) {
      const m = mode();
      if (m === 'off') return orig.apply(adapter, args);
      const p = orig.apply(adapter, args);
      if (m === 'background' || m === 'record') {
        p.then(function(dev){ replay(dev).catch(function(e){ console.log('[GRIT-WARMUP] replay error: ' + e); }); });
        return p;
      }
      console.log('[GRIT-WARMUP] ' + m + ' mode: delaying engine start until warm-up completes');
      return p.then(function(dev){ return replay(dev).then(function(){ return dev; }, function(err){ console.log('[GRIT-WARMUP] replay failed: ' + err); return dev; }); });
    }
    GPUAdapter.prototype.requestDevice = function() {
      const adapter = this, args = arguments;
      if (!wgslReady) return request(adapter, args);
      return wgslReady.then(function(){ return request(adapter, args); });
    };
    GPUAdapter.prototype.__grit_wrapped = true;
    console.log('[GRIT-WARMUP] adapter patch installed (mode=' + mode() + ', manifest=' + MANIFEST_URL + ')');
  }
  if (wgslBake) {
    wgslReady = loadWgslBake();
  }
  if (mode() !== 'off') {
    installDevicePatches();
  } else if (wgslBake) {
    installAdapter();
  }
})();
