const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('avatarAPI', {
    // Signal listeners
    onStateChange: (callback) => {
        ipcRenderer.on('avatar:state', (_, data) => callback(data));
    },
    onToneHint: (callback) => {
        ipcRenderer.on('avatar:tone', (_, data) => callback(data));
    },
    onTypingRhythm: (callback) => {
        ipcRenderer.on('avatar:rhythm', (_, data) => callback(data));
    },
    onResponseTiming: (callback) => {
        ipcRenderer.on('avatar:response', (_, data) => callback(data));
    },
    onSentiment: (callback) => {
        ipcRenderer.on('avatar:sentiment', (_, data) => callback(data));
    },
    onComplexIntent: (callback) => {
        ipcRenderer.on('avatar:intent', (_, data) => callback(data));
    },
    onMouthAmplitude: (callback) => {
        ipcRenderer.on('avatar:mouth-amplitude', (_, data) => callback(data));
    },
    onExternalMouthControl: (callback) => {
        ipcRenderer.on('avatar:mouth-control', (_, data) => callback(data));
    },

    // Configuration
    getModelPath: () => ipcRenderer.invoke('get-avatar-model-path'),
    getAvailableModels: () => ipcRenderer.invoke('get-available-models'),
    changeModel: (path) => ipcRenderer.invoke('change-avatar-model', path),
    getModelExpressions: (path) => ipcRenderer.invoke('get-model-expressions', path),
    onLoadModel: (callback) => {
        ipcRenderer.on('avatar-load-model', (_, path) => callback(path));
    },
    moveWindow: (pos) => ipcRenderer.send('avatar-move-window', pos),
    sendCapabilities: (caps) => ipcRenderer.send('avatar-capabilities', caps),

    // Persist model zoom/scale across restarts
    saveTransform: (data) => ipcRenderer.invoke('save-avatar-transform', data),
    loadTransform: () => ipcRenderer.invoke('load-avatar-transform'),

    // 3D (VRM) avatar
    getVrmConfig: () => ipcRenderer.invoke('get-vrm-config'),
    readVrmFile: (path) => ipcRenderer.invoke('read-vrm-file', path),
    reportVrmFailure: (message) => ipcRenderer.send('avatar-vrm-failed', message),
    reportVrmReady: () => ipcRenderer.send('avatar-vrm-ready'),
});
