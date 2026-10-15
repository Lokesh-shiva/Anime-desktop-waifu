#!/usr/bin/env node
/**
 * Dev-only static server for the VRM preview page.
 *
 *   npm run vrm:preview   ->   http://127.0.0.1:19790/
 *
 * Serves the project folder (so the page can import ES modules and
 * node_modules the same way the Electron window does) plus the .vrm files it
 * finds in a short whitelist of folders. Bound to 127.0.0.1 only.
 *
 * Extra model folders: set WAIFU_VRM_DIRS to a path-delimited list.
 */

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = Number(process.env.WAIFU_VRM_PREVIEW_PORT || 19790);
const ROOT = path.resolve(__dirname, '..');

const MODEL_DIRS = [
    path.join(os.homedir(), 'Documents'),
    path.join(ROOT, '3d_local', 'exports'),
    path.join(ROOT, '3D_Models'),
    ...(process.env.WAIFU_VRM_DIRS ? process.env.WAIFU_VRM_DIRS.split(path.delimiter) : []),
];

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.vrm': 'application/octet-stream',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.map': 'application/json',
};

function listModels() {
    const found = [];
    for (const dir of MODEL_DIRS) {
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
        for (const e of entries) {
            if (e.isFile() && e.name.toLowerCase().endsWith('.vrm')) {
                found.push({ name: e.name, dir, path: path.join(dir, e.name) });
            }
        }
    }
    return found.map((m, id) => ({ id, name: m.name, dir: m.dir, path: m.path }));
}

function send(res, status, body, type = 'text/plain; charset=utf-8') {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
}

const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/') {
        res.writeHead(302, { Location: '/src/avatar/vrm/vrm-preview.html' });
        return res.end();
    }

    if (pathname === '/api/models') {
        return send(res, 200, JSON.stringify(listModels().map(({ id, name, dir }) => ({ id, name, dir }))), TYPES['.json']);
    }

    const modelMatch = pathname.match(/^\/model\/(\d+)$/);
    if (modelMatch) {
        const model = listModels()[Number(modelMatch[1])];
        if (!model) return send(res, 404, 'unknown model');
        res.writeHead(200, { 'Content-Type': TYPES['.vrm'], 'Cache-Control': 'no-store' });
        return fs.createReadStream(model.path).pipe(res);
    }

    const overrideMatch = pathname.match(/^\/model-overrides\/(\d+)$/);
    if (overrideMatch) {
        const model = listModels()[Number(overrideMatch[1])];
        if (!model) return send(res, 404, 'unknown model');
        const file = model.path.replace(/\.vrm$/i, '.gestures.json');
        try {
            return send(res, 200, fs.readFileSync(file, 'utf8'), TYPES['.json']);
        } catch (e) {
            return send(res, 200, '{}', TYPES['.json']);
        }
    }

    // Static files, confined to the project folder.
    const file = path.resolve(ROOT, '.' + pathname);
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return send(res, 403, 'forbidden');
    if (/(^|[\\/])\.[^\\/]/.test(path.relative(ROOT, file))) return send(res, 403, 'forbidden');
    fs.stat(file, (err, stat) => {
        if (err || !stat.isFile()) return send(res, 404, 'not found');
        res.writeHead(200, {
            'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
            'Cache-Control': 'no-store',
        });
        fs.createReadStream(file).pipe(res);
    });
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`VRM preview: http://127.0.0.1:${PORT}/`);
    console.log('Model folders:', MODEL_DIRS.join(' | '));
});
