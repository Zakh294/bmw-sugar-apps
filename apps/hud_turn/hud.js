'use strict';
/**
 * hud.js - the picture on the HUD through cluster-render (robertnisipeanu/idrive-apps, the service HUD Widgets,
 * Maps on cluster and SpeedCam draw with): one image layer on target "hud", hidden while there is no turn.
 * The HUD target's size comes from the service's hello (800 x 480; 480 x 240 on F series cars); the picture is
 * placed in the middle, moved by hudX / hudY and scaled by size %. With the GPU (gpu.js) the arrow is a mesh layer
 * over the image, which then carries the rest (distance, road, ring, streets); if the service refuses the mesh,
 * the whole picture goes back to the image.
 * Plain Node 8.
 */
const { ClusterRender } = require('./cluster_render_client');
const { GpuArrow } = require('./gpu');
const scene = require('./scene');

const HUD = { w: 800, h: 480 };
const BASE = { y: 40 };

/** 'hud:480x240' from the hello's targets: { w, h }, or null. */
function hudSize(targets) {
    const m = /(?:^|,)hud:(\d+)x(\d+)/.exec(String(targets || ''));
    return m ? { w: +m[1], h: +m[2] } : null;
}

/**
 * What changed from picture a to b (RGBA, w x h): null when nothing, else rects, one for each band of 28 rows that
 * changed, bands one under another joined. The whole picture is 700 KB over the link the instruments share; a new
 * distance is some 20.
 */
function changed(a, b, w, h) {
    const A = new Uint32Array(a.buffer, a.byteOffset, w * h), B = new Uint32Array(b.buffer, b.byteOffset, w * h), out = [], BAND = 28;
    for (let y0 = 0; y0 < h; y0 += BAND) {
        const y1 = Math.min(h, y0 + BAND);
        let l = w, r = -1, t = -1, bot = -1;
        for (let y = y0; y < y1; y++) {
            const o = y * w;
            let x = 0;
            while (x < w && A[o + x] === B[o + x]) x++;
            if (x === w) continue;
            let e = w - 1;
            while (A[o + e] === B[o + e]) e--;
            if (x < l) l = x;
            if (e > r) r = e;
            if (t < 0) t = y;
            bot = y;
        }
        if (r < 0) continue;
        const p = out[out.length - 1];
        if (p && p.y + p.h === t && Math.abs(p.x - l) + Math.abs(p.x + p.w - 1 - r) < 80) {
            const x1 = Math.max(p.x + p.w, r + 1);
            p.x = Math.min(p.x, l); p.w = x1 - p.x; p.h = bot + 1 - p.y;
        } else out.push({ x: l, y: t, w: r + 1 - l, h: bot + 1 - t });
    }
    return out.length ? out : null;
}

/** The rects' pixels one after another, as the client takes them. */
function cut(b, w, rects) {
    const parts = [];
    rects.forEach((r) => { for (let y = r.y; y < r.y + r.h; y++) parts.push(b.slice((y * w + r.x) * 4, (y * w + r.x + r.w) * 4)); });
    return Buffer.concat(parts);
}

class Hud {
    /** opts(): { size (%), hudX, hudY (px, + up), socketPath } read on every show. */
    constructor(appId, log, opts) {
        this.log = log;
        this.opts = opts;
        this.cr = new ClusterRender(appId, (opts() || {}).socketPath);
        this.layer = null;
        this.at = null;
        this.state = '-';
        this.ready = false;
        this.last = null;
        this.sent = null;      // the picture the layer holds
        this.imageOn = false;
        this.size = { w: HUD.w, h: HUD.h };
        this.gpu = new GpuArrow(this.cr, log);
        this.cr.on('ready', () => {
            this.ready = true;
            const sz = hudSize(this.cr.targets);
            if (sz) this.size = sz;
            this.log.info('cluster-render ready, hud ' + this.size.w + 'x' + this.size.h);
            this.gpu.reset();
            if (this.last) this.show(this.last, this.lastArrow);
        });
        this.cr.on('disconnected', () => { this.ready = false; });
        this.cr.on('layer', (ref, state, reason) => { if (ref === this.layer) this.state = state + (reason ? ' (' + reason + ')' : ''); });
        this.cr.on('refused', (op, ref, reason) => this.log.warn('cluster-render refused ' + op + ': ' + reason));
    }

    start() { this.cr.connect(); return this; }
    stop() { try { this.cr.close(); } catch (e) { /* exiting */ } }

    _rect() {
        const o = this.opts() || {}, iw = scene.SIZE[0], ih = scene.SIZE[1];
        const S = this.size, k = S.h / HUD.h;
        // the same share of the HUD whatever its size, never squeezed
        const f = Math.min(Math.max(0.4, Math.min(1.2, (o.size || 100) / 100)) * Math.min(1, S.w / HUD.w, k), S.w / iw, S.h / ih);
        const w = Math.round(iw * f), h = Math.round(ih * f);
        const x = Math.max(0, Math.min(S.w - w, Math.round((S.w - w) / 2 + (Number(o.hudX) || 0) * k)));
        const y = Math.max(0, Math.min(S.h - h, Math.round((BASE.y - (Number(o.hudY) || 0)) * k)));
        return { x, y, w, h, iw, ih };
    }

    /** Whether the arrow goes to the GPU: asked for and not refused. */
    useGpu(want) { return !!want && !this.gpu.failed; }

    /**
     * cv: a kit Canvas of scene.SIZE, or null to hide. arrow: { view, look } for the GPU arrow over it (cv then
     * drawn without the arrow), or null.
     */
    show(cv, arrow) {
        this.last = cv;
        this.lastArrow = arrow || null;
        if (!cv) { if (this.layer && this.imageOn) this.cr.set(this.layer, { visible: false }); this.imageOn = false; this.gpu.hide(); return; }
        const r = this._rect();
        if (arrow && !this.gpu.failed) { this.gpu.place(r); this.gpu.show(arrow.view, arrow.look); } else this.gpu.hide();
        if (!this.layer) {
            this.layer = this.cr.image({ target: 'hud', klass: 'alert', z: 30, x: r.x, y: r.y, w: r.w, h: r.h, iw: r.iw, ih: r.ih, visible: false,
                // another size than the picture's own: blended, not with pixels doubled or left out
                sampling: 'bilinear' });
            this.at = r;
        } else if (this.at.x !== r.x || this.at.y !== r.y || this.at.w !== r.w || this.at.h !== r.h) {
            this.cr.set(this.layer, { x: r.x, y: r.y, w: r.w, h: r.h });
            this.at = r;
        }
        // only what changed (the client keeps the whole picture and sends it again after a reconnect)
        const px = Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.byteLength);
        if (!this.sent) this.cr.pixels(this.layer, null, px);
        else if (this.sent !== cv) {
            const rects = changed(Buffer.from(this.sent.d.buffer, this.sent.d.byteOffset, this.sent.d.byteLength), px, r.iw, r.ih);
            if (rects) this.cr.pixels(this.layer, rects, cut(px, r.iw, rects));
        }
        this.sent = cv;
        if (!this.imageOn) { this.cr.set(this.layer, { visible: true }); this.imageOn = true; }
    }

    /** Only the GPU arrow moves (the image unchanged). */
    arrow(view, look) {
        if (this.layer && !this.gpu.failed && this.last) { this.lastArrow = { view, look }; this.gpu.show(view, look); }
    }

    /** Between the ticks: the chevrons run on. */
    run(phase, time) { if (this.layer && this.last && this.lastArrow) this.gpu.run(phase, time); }

    status() {
        return { connected: this.ready && this.cr.ready, layer: this.state, size: this.size.w + 'x' + this.size.h,
            gpu: this.gpu.failed ? 'відмова: ' + this.gpu.failed : this.gpu.visible ? 'так' : '-' };
    }
}

module.exports = { Hud, HUD, hudSize, changed, cut };
