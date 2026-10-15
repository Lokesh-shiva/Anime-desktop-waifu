import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import paths from '../../src/avatar/vrm/vrm-paths.js';

const { resolveVrmModelPath, usingVrmRenderer, vrmOverridesPath, loadVrmOverrides, isAllowedVrmRead } = paths;

/** A tiny fake fs: `files` is a map of full path -> contents, `dirs` of dir -> filenames. */
function fakeFs({ files = {}, dirs = {} } = {}) {
    return {
        existsSync: (p) => p in files || p in dirs,
        readdirSync: (p) => {
            if (!(p in dirs)) throw new Error('ENOENT');
            return dirs[p];
        },
        readFileSync: (p) => {
            if (!(p in files)) throw new Error('ENOENT');
            return files[p];
        },
    };
}

const DIR = path.join('app', '3D_Models');
const inDir = (name) => path.join(DIR, name);

test('a saved model path that still exists wins', () => {
    const fs = fakeFs({ files: { 'C:\\m\\a.vrm': '' }, dirs: { [DIR]: ['z.vrm'] } });
    assert.equal(resolveVrmModelPath({ vrmModelPath: 'C:\\m\\a.vrm' }, DIR, fs), 'C:\\m\\a.vrm');
});

test('a saved path that no longer exists falls back to the first .vrm in the folder', () => {
    const fs = fakeFs({ dirs: { [DIR]: ['notes.txt', 'b.VRM', 'a.vrm'] } });
    assert.equal(resolveVrmModelPath({ vrmModelPath: 'C:\\gone.vrm' }, DIR, fs), inDir('a.vrm'));
});

test('no saved path and no models gives null', () => {
    assert.equal(resolveVrmModelPath({}, DIR, fakeFs({ dirs: { [DIR]: ['readme.md'] } })), null);
    assert.equal(resolveVrmModelPath({}, DIR, fakeFs()), null);
    assert.equal(resolveVrmModelPath(undefined, DIR, fakeFs()), null);
});

test('a throwing filesystem is treated as "no model", not a crash', () => {
    const exploding = { existsSync: () => { throw new Error('EACCES'); }, readdirSync: () => [] };
    assert.equal(resolveVrmModelPath({ vrmModelPath: 'x' }, DIR, exploding), null);
});

test('the 3D renderer is used only when selected AND a model exists', () => {
    const withModel = fakeFs({ dirs: { [DIR]: ['a.vrm'] } });
    const noModel = fakeFs();
    assert.equal(usingVrmRenderer({ avatarRenderer: 'vrm' }, DIR, withModel), true);
    assert.equal(usingVrmRenderer({ avatarRenderer: 'vrm' }, DIR, noModel), false, 'selected but nothing to load -> Live2D');
    assert.equal(usingVrmRenderer({ avatarRenderer: 'live2d' }, DIR, withModel), false);
    assert.equal(usingVrmRenderer({}, DIR, withModel), false, 'Live2D is the default');
    assert.equal(usingVrmRenderer(null, DIR, withModel), false);
});

test('overrides live next to the model with a .gestures.json name', () => {
    assert.equal(vrmOverridesPath('C:\\m\\Miko.vrm'), 'C:\\m\\Miko.gestures.json');
    assert.equal(vrmOverridesPath('/m/Miko.VRM'), '/m/Miko.gestures.json');
});

test('overrides load when present and are {} when missing or malformed', () => {
    const good = fakeFs({ files: { 'C:\\m\\Miko.gestures.json': '{"nod":{"disabled":true}}' } });
    assert.deepEqual(loadVrmOverrides('C:\\m\\Miko.vrm', good), { nod: { disabled: true } });
    assert.deepEqual(loadVrmOverrides('C:\\m\\Miko.vrm', fakeFs()), {});
    const bad = fakeFs({ files: { 'C:\\m\\Miko.gestures.json': '{not json' } });
    assert.deepEqual(loadVrmOverrides('C:\\m\\Miko.vrm', bad), {});
});

test('the avatar window may read only the configured model', () => {
    const allowed = path.resolve('models', 'a.vrm');
    assert.equal(isAllowedVrmRead(allowed, allowed), true);
    assert.equal(isAllowedVrmRead(path.join('models', '..', 'models', 'a.vrm'), allowed), true, 'same file, different spelling');
    assert.equal(isAllowedVrmRead(path.resolve('models', 'other.vrm'), allowed), false);
    assert.equal(isAllowedVrmRead(path.resolve('secrets.txt'), allowed), false);
    assert.equal(isAllowedVrmRead('', allowed), false);
    assert.equal(isAllowedVrmRead(undefined, allowed), false);
    assert.equal(isAllowedVrmRead(allowed, null), false);
});
