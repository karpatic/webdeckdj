import React from "react";

const DEFAULT_PRESET_NAME = 'Cope - The Neverending Explosion of Red Liquid Fire';
const PERFORMANCE_OPTIONS = [
  ['lightsPreview', 'Lights preview'],
  ['background', 'Background visualizer'],
  ['waveform', 'Realtime waveform'],
  ['spectrum', 'Transformed visualization'],
  ['automaticAnalysis', 'Automatic Degara beat analysis'],
  ['detailedTimeline', 'Detailed track timeline']
];

// These UMD libraries register globals. Share pending requests across rapid
// toggles and let the next enable retry just the missing scripts.
const pending = new Map();
function loadLibrary(name, pkg) {
  const library = () => window[name]?.default || window[name];
  if (library()) return Promise.resolve(library());
  if (pending.has(name)) return pending.get(name);
  const script = document.createElement('script');
  script.src = 'https://cdn.jsdelivr.net/npm/' + pkg + '/lib/' + name + '.min.js';
  const request = new Promise((resolve, reject) => {
    script.onload = script.onerror = () => {
      script.remove();
      pending.delete(name);
      if (library()) resolve(library());
      else reject(new Error(name + ' failed to load'));
    };
    document.head.appendChild(script);
  });
  pending.set(name, request);
  return request;
}

const ButterVisualizer = ({ settings, onSettingChange }) => {
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [currentPresetName, setCurrentPresetName] = React.useState('');
  const [visualizerError, setVisualizerError] = React.useState('');
  const controlsRef = React.useRef(null);
  const settingsButtonRef = React.useRef(null);
  const canvasRef = React.useRef(null);
  const session = React.useRef(null);
  const backgroundEnabled = settings.background;

  React.useEffect(() => {
    if (!backgroundEnabled) return;
    let stopped = false, cleanup;
    const start = async () => {
      if (!session.current) {
        setVisualizerError('');
        const presetsPackage = 'butterchurn-presets@2.4.7';
        const [engine, standard, extra] = await Promise.all([
          loadLibrary('butterchurn', 'butterchurn@2.6.7'),
          loadLibrary('butterchurnPresets', presetsPackage),
          loadLibrary('butterchurnPresetsExtra', presetsPackage).catch(() => null)
        ]);
        if (stopped) return;
        const presets = { ...standard.getPresets(), ...(extra?.getPresets ? extra.getPresets() : {}) };
        const names = Object.keys(presets);
        if (!names.length) throw new Error('No background presets available');
        const index = Math.max(0, names.indexOf(DEFAULT_PRESET_NAME));
        const canvas = canvasRef.current;
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        const visualizer = engine.createVisualizer(window.dj.audio.getAudioContext(), canvas, {
          width: canvas.width, height: canvas.height, pixelRatio: window.devicePixelRatio, textureRatio: 1
        });
        visualizer.loadPreset(presets[names[index]], 0);
        session.current = { visualizer, presets, names, index };
        setCurrentPresetName(names[index]);
      }

      // Keep the WebGL renderer and preset across toggles. Only the master
      // tap, animation loop and resize listener belong to this run.
      const { visualizer } = session.current;
      const master = window.dj.getOutputRouter().master;
      const resize = () => visualizer.setRendererSize(window.innerWidth, window.innerHeight);
      const draw = () => {
        visualizer.render();
        frame = requestAnimationFrame(draw);
      };
      resize();
      visualizer.connectAudio(master);
      let frame = requestAnimationFrame(draw);
      window.addEventListener('resize', resize);
      setVisualizerError('');
      cleanup = () => {
        cancelAnimationFrame(frame);
        window.removeEventListener('resize', resize);
        visualizer.disconnectAudio(master);
      };
    };
    start().catch(error => {
      if (stopped) return;
      console.error('Background visualizer setup failed:', error);
      setVisualizerError('Background visualizer unavailable. Toggle it off and on to retry. Deck controls still work.');
    });
    return () => {
      stopped = true;
      if (cleanup) cleanup();
    };
  }, [backgroundEnabled]);

  React.useEffect(() => {
    if (!settingsOpen) return;
    const closeOutside = (event) => {
      if (!controlsRef.current?.contains(event.target)) setSettingsOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [settingsOpen]);

  const handleSettingsKeyDown = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    setSettingsOpen(false);
    settingsButtonRef.current?.focus();
  };

  const changePreset = (direction) => {
    const active = session.current;
    if (!backgroundEnabled || !active) return;
    const { names, index, presets, visualizer } = active;
    active.index = (index + direction + names.length) % names.length;
    const name = names[active.index];
    visualizer.loadPreset(presets[name], 1.0);
    setCurrentPresetName(name);
  };
  const presetControlsDisabled = !backgroundEnabled || !currentPresetName || Boolean(visualizerError);

  return (
    <div>
      <canvas
        ref={canvasRef}
        className="visualizer-backdrop"
        aria-hidden="true"
        style={{
          display: !presetControlsDisabled ? "block" : "none",
          position: "fixed",
          top: 0,
          left: 0,
          width: "100vw",
          height: "100vh",
          zIndex: -1,
          opacity: 1,
          pointerEvents: "none"
        }}
      ></canvas>
      <div
        ref={controlsRef}
        className="visualizer-controls"
        onKeyDown={handleSettingsKeyDown}
        onBlur={(event) => {
          const nextFocus = event.relatedTarget;
          if (nextFocus && !event.currentTarget.contains(nextFocus)) setSettingsOpen(false);
        }}
      >
        <button
          ref={settingsButtonRef}
          id="dj-settings-button"
          type="button"
          className="btn btn-sm btn-outline-light dj-settings-button"
          aria-label="DJ performance settings"
          aria-expanded={settingsOpen}
          aria-controls="dj-settings-panel"
          title="Performance settings"
          onClick={() => setSettingsOpen((open) => !open)}
        >
          <span aria-hidden="true">⚙</span>
        </button>
        <div
          id="dj-settings-panel"
          className="dj-settings-panel"
          role="region"
          aria-labelledby="dj-settings-button"
          hidden={!settingsOpen}
        >
          <strong>Performance settings</strong>
          <p className="small mb-2">Applies to both decks. Turn off visuals to reduce load.</p>
          {PERFORMANCE_OPTIONS.map(option => <label className="dj-setting" key={option[0]}>
            <input
              id={`dj-setting-${option[0]}`}
              type="checkbox"
              checked={settings[option[0]]}
              onChange={(event) => onSettingChange(option[0], event.target.checked)}
            />
            <span>{option[1]}</span>
          </label>)}
          <p className="small mt-2 mb-2">Disabling analysis terminates active beat workers; completed maps remain cached for the loaded tracks.</p>
          <div className="d-flex gap-2">
            <button
              type="button"
              className="btn btn-sm btn-outline-light flex-grow-1"
              disabled={presetControlsDisabled}
              onClick={() => changePreset(-1)}
              title="Previous Visualization Preset"
            >Prev preset</button>
            <button
              type="button"
              className="btn btn-sm btn-outline-light flex-grow-1"
              disabled={presetControlsDisabled}
              onClick={() => changePreset(1)}
              title="Next Visualization Preset"
            >Next preset</button>
          </div>
          {currentPresetName && <small className="d-block mt-2">{currentPresetName}</small>}
          {backgroundEnabled && !currentPresetName && !visualizerError && <small role="status">Loading visuals…</small>}
          {backgroundEnabled && visualizerError && <p className="small mt-2 mb-0" role="status">{visualizerError}</p>}
        </div>
      </div>
    </div>
  );
};

export default ButterVisualizer;
