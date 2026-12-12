import React from "react";

const LightRange = ({ id, label, min, max, value, unit, onChange, disabled }) => (
  <label className="strip-range" htmlFor={id}>
    <span>{label}<b>{value}{unit}</b></span>
    <input id={id} type="range" min={min} max={max} step="1" value={value}
      aria-label={label} disabled={disabled} onChange={event => onChange(Number(event.target.value))} />
  </label>
);

const fieldLabels = { mix: 'Effect mix', brightness: 'Brightness', speed: 'Speed', intensity: 'Intensity', count: 'FX count' };
const labelFor = (mode, field) => {
  if (field === 'speed' && mode === 'sunrise') return 'Sun phase / duration';
  return fieldLabels[field];
};

const LightsPreview = ({ hasTrack, lightFader }) => {
  const canvasRef = React.useRef(null);
  const link = React.useRef(null);
  const editorHost = React.useRef(null);
  const editor = React.useRef(null);
  const actions = React.useRef(null);
  const meters = React.useRef(null);
  const livePosition = React.useRef(null);
  const revision = React.useRef(0);
  const preferMix = React.useRef(true);
  const suspended = React.useRef(null);
  // File and route changes originate outside React. Replace the entire
  // selection atomically so a new pattern never inherits the previous routes.
  const [selection, setSelection] = React.useState({ pattern: null, field: 'brightness' });
  const draft = selection.pattern;
  const draftMix = selection.mix;
  const draftName = selection.name;
  const [device, setDevice] = React.useState({ phase: 'idle' });
  const [preview, setPreview] = React.useState(null);
  const [reading, setReading] = React.useState({ amount: 8, active: false });
  const [band, setBand] = React.useState('bass');
  const [following, setFollowing] = React.useState(true);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const [editing, setEditing] = React.useState(false);
  const [linked, setLinked] = React.useState(false);
  const [nextCount, setNextCount] = React.useState(null);
  const [countEntry, setCountEntry] = React.useState(null);
  const [countError, setCountError] = React.useState('');
  const [depth, setDepth] = React.useState(90);
  const [sensitivity, setSensitivity] = React.useState(100);

  React.useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const fail = error => {
      if (signal.aborted) return;
      controller.abort();
      console.warn('Lights preview unavailable', error);
      setPreview(null);
      setDevice({ phase: 'idle' });
      setFailed(true);
    };
    const load = async () => {
      const lights = await window.loadLightsPreview();
      if (signal.aborted) return;
      const connection = lights.createStripLink(setDevice);
      link.current = connection;
      signal.addEventListener('abort', () => {
        connection.dispose();
        link.current = null;
      }, { once: true });
      window.addEventListener('pagehide', connection.disconnect, { signal });
      const master = window.dj.getOutputRouter().master;
      const strip = await lights.createPreview(canvasRef.current, master, signal, setReading, fail, connection.update);
      if (!signal.aborted) setPreview(strip);
    };
    load().catch(fail);
    return () => controller.abort();
  }, [attempt]);

  const profile = device.profile;
  const connected = Boolean(profile);
  const sending = device.phase === 'sending';
  const locked = device.phase === 'connecting' || device.phase === 'restoring';
  const pattern = connected ? profile.pattern : draft;
  const mode = pattern?.scene ? 'scene' : pattern?.lightMode || 'current';
  const mix = connected ? device.mix : draftMix;
  const blend = mix && mix.blend;
  const moves = blend && preview && preview.musicMovesBlend(mix);
  const balanceLabel = moves ? (linked ? 'DJ max B' : 'Max B') : linked ? 'DJ fader' : 'A/B blend';
  const options = preview ? preview.targets(mode) : ['brightness'];
  if (pattern) options.unshift('mix');
  const field = connected ? device.field : selection.field;
  const controlName = key => preview && key === 'intensity' ? preview.fieldName(mode, key) : labelFor(mode, key);
  const fieldLabel = controlName(field);
  const maxBrightness = profile?.base || 80;
  const maxCount = profile?.maxCount || 1000;
  const budget = connected ? Math.min(profile.maxCurrent, profile.currentCeiling) : 3000;
  const ledCount = connected ? device.appliedCount : nextCount || 15;
  const selectedCount = connected ? profile.count : nextCount;
  const countValue = countEntry === null ? selectedCount || '' : countEntry;
  const showCount = connected || editing;
  const remembered = connected && device.savedCount === profile.count;
  const definition = preview && preview.effects.find(effect => effect.name === mode);
  const customName = connected ? device.name : draftName;
  const name = customName || definition?.label || 'Layered scene';
  const replacementEffect = preview && preview.effects.find(effect => effect.name === device.replacement);
  const replacement = device.replacementName || replacementEffect?.label || (device.replacement === 'scene' ? 'a new scene' : '');
  const stripLabel = profile?.mode === 'scene' ? 'Layered scene' : definition?.label || profile?.mode;

  React.useEffect(() => {
    setCountEntry(null);
    setCountError('');
    if (connected) {
      setNextCount(null);
      setSelection({ pattern: null, field: 'brightness' });
    } else suspended.current = null;
  }, [connected]);

  const toggle = () => {
    if (failed) {
      setFailed(false);
      setFollowing(true);
      setAttempt(value => value + 1);
    } else setFollowing(value => !value);
  };
  const toggleConnection = () => {
    if (connected) {
      link.current.disconnect();
      return;
    }
    setFollowing(true);
    link.current.connect({ pattern: draft, field, ledCount: nextCount, mix: draftMix, name: draftName,
      readPosition: linked && lightFader ? () => lightFader.current.position : null });
  };
  // Commit a whole number, never a partial keystroke such as the 1 in 15.
  const commitCount = event => {
    if (countEntry === null || locked) return;
    setCountEntry(null);
    const raw = event.target.value;
    if (!raw && !connected && !event.target.validity.badInput) {
      setNextCount(null);
      return;
    }
    const count = Number(raw);
    if (!Number.isInteger(count) || count < 1 || count > maxCount) {
      setCountError(`Enter a whole number from 1 to ${maxCount}.`);
      return;
    }
    if (connected) link.current.setLedCount(count);
    else setNextCount(count);
  };
  const countKey = event => {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      event.target.blur();
    } else if (event.key === 'Escape') {
      setCountEntry(null);
      setCountError('');
    }
  };
  // Handle input immediately. A mixer render between the browser's input
  // and change events can reset a controlled select to its old value.
  const configure = (next, nextField, nextMix, nextName) => {
    if (connected) return link.current.configure(next, nextField, nextMix, nextName);
    setSelection({ pattern: next, field: nextField, name: nextName, mix: nextMix });
    return true;
  };
  const selectEffect = key => {
    if (connected && key === 'current') return;
    setLinked(false);
    suspended.current = null;
    const next = key === 'current' ? null : preview.effectPatch(key);
    if (next && preferMix.current) {
      const preset = preview.defaultMix(next);
      preset.depth = mix ? mix.depth : depth;
      preset.sensitivity = mix ? mix.sensitivity : sensitivity;
      configure(next, 'mix', preset, '');
    } else {
      const nextField = preview.targets(key).includes(field) ? field : 'brightness';
      configure(next, nextField, null, '');
    }
  };
  const editField = (key, value) => {
    const next = { ...pattern };
    next[key] = value;
    configure(preview.effectPatch(mode, next), field, mix, name);
  };
  const useMix = next => {
    preferMix.current = true;
    const source = next.blend && suspended.current ? suspended.current.pattern : pattern;
    suspended.current = null;
    configure(source, 'mix', next, name);
  };
  const setPosition = position => {
    if (blend && !locked && position !== blend.position) {
      useMix({ ...mix, blend: { ...blend, position } });
    }
  };
  const selectControl = key => {
    if (key === 'mix') {
      const previous = suspended.current;
      const next = previous ? previous.mix : preview.defaultMix(pattern);
      useMix({ ...next, depth, sensitivity });
    } else {
      setLinked(false);
      preferMix.current = false;
      if (mix) {
        suspended.current = { pattern, mix };
        setDepth(mix.depth);
        setSensitivity(mix.sensitivity);
      }
      configure(preview.dryPattern(pattern, mix), key, null, name);
    }
  };
  actions.current = {
    edit: useMix,
    position: setPosition,
    load: (item, replacing) => {
      // A file can reuse the current name. Mark the boundary before a
      // synchronous React update, but never record a rejected load.
      if (!replacing) revision.current++;
      if (!configure(item.pattern, 'mix', item.mix, item.name)) {
        if (!replacing) revision.current--;
        return;
      }
      if (!replacing) setLinked(false);
      preferMix.current = true;
      suspended.current = null;
    }
  };
  const paired = Boolean(blend);
  React.useLayoutEffect(() => {
    if (!paired) {
      if (linked && !replacement) setLinked(false);
      return;
    }
    if (!linked || locked || !lightFader) return;
    const bus = lightFader.current;
    bus.receive = value => actions.current.position(value);
    bus.receive(bus.position);
    return () => { bus.receive = null; };
  }, [lightFader, linked, locked, paired, replacement]);

  // Install controls and paint their first frame before accepting input.
  // In React 17 a pending passive meter update can otherwise reset a native
  // select to its old value between opening Audio FX and choosing a mode.
  React.useLayoutEffect(() => {
    if (!preview || !editing) return;
    editor.current = preview.createMusicEditor(editorHost.current, next => actions.current.edit(next),
      (item, replacing) => actions.current.load(item, replacing), setLinked);
    return () => { editor.current = null; };
  }, [preview, editing]);
  React.useLayoutEffect(() => {
    if (!preview) return;
    const recent = preview.recallList(name, pattern, mix, revision.current);
    const manual = {depth, sensitivity, routes: [{layer: 0, field, band, shape: 'level', amount: 100}]};
    const resume = suspended.current ? { ...suspended.current.mix, depth, sensitivity } : null;
    if (editor.current) editor.current.configure({pattern, mix, manual, name, locked, resume, recent, linked});
  }, [editing, preview, pattern, mix, name, depth, sensitivity, field, band, locked, linked]);

  React.useLayoutEffect(() => {
    const onFrame = (signals, frame, now) => {
      if (editor.current) {
        editor.current.meter(frame);
        if (blend) editor.current.cue(now, signals, maxBrightness, ledCount, budget);
      }
      if (livePosition.current && frame.controls) {
        const b = frame.controls.blend;
        const label = b === 0 ? '100% A' : b + '% B';
        if (livePosition.current.textContent !== label) livePosition.current.textContent = label;
      }
      if (meters.current) preview.paintBands(meters.current, signals);
    };
    if (preview) preview.configure({ band: following ? band : null, pattern, field, depth, sensitivity,
      maxBrightness, connected, ledCount, mix, onFrame, maxCurrent: budget });
  }, [preview, following, band, pattern, field, depth, sensitivity, maxBrightness, connected, ledCount, mix, editing, budget]);

  let hint = 'Starting preview…';
  if (failed) hint = 'Preview unavailable';
  else if (!following) hint = 'Stopped · preview paused';
  else if (preview) {
    if (reading.active) hint = 'Following the audience mix';
    else hint = hasTrack ? 'Waiting for the master mix' : 'Load A, then press Play A';
  }
  if (mix && !editing && preview && following) hint = name;
  let connectionLabel = connected ? 'Disconnect' : 'Connect Bluetooth';
  if (device.phase === 'connecting') connectionLabel = 'Connecting…';
  let details = device.message;
  if (connected && !details) {
    const max = field === 'brightness' ? maxBrightness : pattern && pattern[field];
    details = `Music Strip · ${device.appliedCount} LEDs · ${stripLabel}`;
    if (mix) details += mix.routes.length === 1 ? ' · 1 audio route' : ' · ' + mix.routes.length + ' audio routes';
    else details += ` · ${fieldLabel} up to ${max}%`;
    if (editing && pattern?.scene) details += profile.edits ? ' · Compact layer updates' : ' · Full scene updates';
    if (!pattern) details += ' · Sample colors in preview';
    if (profile.recovered) details += ' · Recovered after dropout';
    if (!profile.live) details += ' · Compatibility mode';
    if (profile.instant) details += ' · Instant transitions';
  }
  const showLink = showCount || details;
  let countHint = nextCount ? `Use ${nextCount} LEDs on the next strip you connect.` : 'Preview uses 15 LEDs. Auto uses the saved or reported strip length.';
  if (connected) {
    if (device.appliedCount !== profile.count) countHint = `Setting ${profile.count} LEDs…`;
    else countHint = remembered ? 'Saved for this strip in this browser.' : '';
  }
  if (countEntry !== null) countHint = 'Press Enter or tap away to set the LED count.';
  if (countError) countHint = countError;
  let tip = 'Connect Bluetooth to send this effect and follow the music.';
  if (connected) {
    tip = 'Changes go live immediately. Disconnect restores the starting level.';
    if (profile.mode === 'scene' && !pattern) tip = 'The strip reports a scene summary. Open its mix file to control the layers.';
  } else if (!draft) tip = 'Connect Bluetooth to make the current strip effect follow the music.';
  const shown = sending && !mix ? device.applied : reading.amount;
  const shownLabel = sending && !mix ? controlName(device.appliedField) : fieldLabel;
  const showCurrent = !connected || !pattern;
  const stripStatus = sending ? 'Live' : connected ? 'Restoring' : locked ? 'Connecting' : device.message ? 'Offline' : 'Preview only';
  const offline = !connected && !locked && Boolean(device.message);
  if (mode === 'static') tip = 'Solid Color follows brightness. Try Percentage Tri-Color with Fill for a level meter.';
  if (mode === 'shift') tip = 'Color Shift moves the previous pattern. Start with several colors to see the movement.';
  if (field === 'speed' && mode !== 'shift') tip = 'Speed changes the pace of the animation. Raise Max speed for faster motion on peaks.';
  if (field === 'intensity' && mode === 'sunrise') tip = 'Set Sun phase / duration to 0 for an immediate sunrise.';
  if (depth === 0 && !mix) tip = 'Raise Depth above 0% to let the music change the effect.';
  if (!mix && field !== 'brightness' && pattern[field] === 0) tip = `Raise Max ${fieldLabel.toLowerCase()} above 0% to see a response.`;
  if (mix) {
    tip = 'Depth blends the original effect with the music. Value shows the result of all routes combined.';
    if (pattern.scene) tip = 'Gain dims a layer. Opacity fades it into the layer below. Edit the stack in Lights.';
    if (blend) tip = 'Both sides hear the master. Fade all the way to A or B to load the other side. Link DJ fader follows the mixer and MIDI.';
    if (moves) tip = blend.position ?
      'The slider sets maximum B. The marker follows the music. To load A, set Depth to zero and move fully to B.' :
      'B is capped at zero. Move the fader toward B to let the music bring it in.';
    if (mode === 'shift') tip = 'Shift moves the previous frame. Start with a lit, multicolor pattern.';
    if (mode === 'sunrise') tip = 'Sunrise runs in real minutes. Set duration to 0 for an immediate glow.';
    if (mix.depth === 0) tip = 'You are seeing the original pattern. Raise Depth to make the lights respond.';
  }
  if (preview && mode === 'static') {
    const limit = preview.solidLimit(pattern, ledCount, budget);
    if (limit < maxBrightness) tip = 'The current limit flattens Solid Color near ' + Math.round(limit) + '%. Music uses the responsive range.';
    if (pattern.colorOne === 0) tip = 'Choose a visible color. Solid black stays off at every brightness.';
  }
  if (connected && !profile.live && mode === 'sweepdual') {
    tip = 'This firmware moves the sweep on every update. Music follows its steps. Raise Speed for quicker responses.';
  }
  const fxFields = definition ? definition.fields : [];
  const colors = fxFields.filter(key => key.startsWith('color'));
  const sliders = fxFields.filter(key => !key.startsWith('color') && key !== 'direction');

  return (
    <section id="lights-preview" aria-label="Lights preview" data-live={sending} data-offline={offline}>
      <div className="strip-heading">
        <strong>Lights <small>{stripStatus}</small></strong>
        <span className="strip-hint">{hint}
          {moves && !editing && following && <b ref={livePosition} className="strip-balance" aria-live="off"></b>}
        </span>
      </div>
      <canvas ref={canvasRef} height="42" aria-label={`One simulated strip with ${ledCount} LEDs`}></canvas>
      <div className="strip-control">
        <output aria-label={mix ? 'Music input level' : sending ? 'Confirmed strip ' + shownLabel : 'Preview ' + fieldLabel}
          title={shownLabel} aria-live="off">{preview ? shown + '%' : '—'}</output>
        {mix && <div className="strip-bands" ref={meters} aria-label="Master audio levels">
          <span>Bass</span><span>Mids</span><span>Highs</span>
        </div>}
        {mix && !editing && <LightRange id="lights-live-depth" label="Audio mix" min={0} max={100}
          value={mix.depth} unit="%" disabled={locked}
          onChange={value => useMix({ ...mix, depth: value })} />}
        {blend && !editing && <LightRange id="lights-live-blend" label={balanceLabel} min={0} max={100}
          value={blend.position} unit="%" disabled={locked || linked} onChange={setPosition} />}
        {!mix && <select aria-label="Listen to the master output" value={band}
          onInput={event => setBand(event.target.value)}>
          <option value="bass">Master · Bass</option>
          <option value="mids">Master · Mids</option>
          <option value="highs">Master · Highs</option>
          <option value="all">Master · All</option>
        </select>}
        {!connected && <button id="lights-follow" type="button" disabled={locked || !preview && !failed} onClick={toggle}>
          {failed ? 'Retry' : following ? 'Stop' : 'Follow'}
        </button>}
      </div>
      <div className="strip-actions">
        <button type="button" id="lights-fx-toggle" aria-controls="lights-fx" aria-expanded={editing}
          disabled={!preview} onClick={() => setEditing(open => !open)}>
          <svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 5h5m4 0h11M2 12h11m4 0h5M2 19h3m4 0h13M9 3v4m6 3v4M7 17v4" />
          </svg>Audio FX
        </button>
        <button type="button" id="lights-connect" disabled={!preview || locked} onClick={toggleConnection}>
          <svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 6l13 12-6 4V2l6 4L5 18" />
          </svg>{connectionLabel}
        </button>
      </div>
      {showLink && <div className="strip-link">
        {showCount && <label className="strip-length" htmlFor="lights-led-count">
          LED count
          <input id="lights-led-count" type="number" inputMode="numeric" enterKeyHint="done"
            min="1" max={maxCount} step="1" placeholder="Auto" value={countValue}
            disabled={locked} aria-label="LED count" aria-describedby="lights-count-hint"
            onFocus={event => event.target.select()} onKeyDown={countKey} onBlur={commitCount}
            onChange={event => { setCountEntry(event.target.value); setCountError(''); }} />
        </label>}
        <div className="strip-info">
          {details && <span id="lights-device" role="status">{details}</span>}
          {showCount && <span id="lights-count-hint" role="status" className={countError ? 'strip-error' : ''}>{countHint}</span>}
        </div>
        {editing && remembered && <button type="button" disabled={locked}
          title="Keep this length running and use the device’s own count on future connections"
          onClick={() => link.current.forgetCount()}>Forget count</button>}
      </div>}
      {replacement && sending && <div className="strip-scene">
        <span role="alert">Replace the layered scene with {replacement}? WebDeckDJ cannot restore its layers.</span>
        <button type="button" onClick={() => link.current.resolveScene(false)}>Keep scene</button>
        <button type="button" onClick={() => link.current.resolveScene(true, linked && lightFader ? lightFader.current.position : null)}>Replace scene</button>
      </div>}
      {editing && preview && <div id="lights-fx" role="region" aria-label="Lights audio effects">
        <div className="strip-config">
          <label className="strip-pick">Strip effect
            <select id="lights-effect" value={mode} disabled={locked}
              onInput={event => selectEffect(event.target.value)}>
              {pattern?.scene && <option value="scene">{name}</option>}
              {showCurrent && <option value="current">{profile ? 'Current · ' + stripLabel : 'Keep current effect'}</option>}
              {preview.effects.map(effect => <option key={effect.name} value={effect.name}>{effect.label}</option>)}
            </select>
          </label>
          <label className="strip-pick">
            <span className="strip-response">Music controls<b aria-hidden="true">{shownLabel === fieldLabel ? shown + '%' : '…'}</b></span>
            <select id="lights-target" aria-label="Music controls" value={field} disabled={locked}
              onInput={event => selectControl(event.target.value)}>
              {options.map(key => <option key={key} value={key}>{controlName(key)}</option>)}
            </select>
          </label>
          <LightRange id="lights-depth" label="Depth" min={0} max={100} value={mix ? mix.depth : depth}
            unit="%" disabled={locked} onChange={value => mix ? useMix({ ...mix, depth: value }) : setDepth(value)} />
          <LightRange id="lights-sensitivity" label="Sensitivity" min={25} max={200} value={mix ? mix.sensitivity : sensitivity}
            unit="%" disabled={locked} onChange={value => mix ? useMix({ ...mix, sensitivity: value }) : setSensitivity(value)} />
        </div>
        {definition && <div className="strip-settings">
          {colors.length > 0 && <div className="strip-colors"><span>Colors</span>
            <div>{colors.map((key, index) =>
              <input type="color" key={key} id={'lights-effect-' + key} disabled={locked}
                aria-label={`Color ${index + 1}`} value={'#' + pattern[key].toString(16).padStart(6, '0')}
                onChange={event => editField(key, parseInt(event.target.value.slice(1), 16))} />)}</div>
          </div>}
          {sliders.map(key => <LightRange key={key} id={'lights-effect-' + key}
            label={key === field ? 'Max ' + fieldLabel.toLowerCase() : controlName(key)} min={preview.limits(mode, key)[0]} max={preview.limits(mode, key)[1]}
            value={pattern[key]} unit={key === 'count' || mode === 'sunrise' && key === 'speed' ? '' : '%'}
            disabled={locked} onChange={value => editField(key, value)} />)}
          {fxFields.includes('direction') && <label className="strip-pick">Direction
            <select id="lights-effect-direction" disabled={locked} value={pattern.direction}
              onInput={event => editField('direction', Number(event.target.value))}>
              <option value="0">Forward</option>
              <option value="1">Reverse</option>
              {preview.limits(mode, 'direction')[1] === 2 && <option value="2">Bounce</option>}
            </select>
          </label>}
        </div>}
        <div ref={editorHost}></div>
        <div className="strip-note">
          <span>{tip}</span>
          {!connected && draft && <button type="button" disabled={locked} onClick={() => selectEffect('current')}>Discard</button>}
        </div>
      </div>}
    </section>
  );
};

export default LightsPreview;
